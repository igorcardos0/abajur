import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  BUNDLE_POLICIES,
  checkBundle,
  checkBundles,
  checkReleaseHygiene,
  findModuleReferences,
  type BundlePolicy,
} from '../../scripts/lib/bundle-checks.ts';
import tsdownConfigs from '../../tsdown.config.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..', '..');

const PRELOAD = BUNDLE_POLICIES.find((policy) => policy.entry === 'preload/index.cjs');
const WORKER = BUNDLE_POLICIES.find((policy) => policy.entry === 'main/ingest-worker.mjs');

function policyOrThrow(policy: BundlePolicy | undefined): BundlePolicy {
  if (policy === undefined) throw new Error('policy not found');
  return policy;
}

describe('findModuleReferences', () => {
  it('finds static imports, re-exports, side-effect imports, import() and require()', () => {
    const source = [
      'import { a } from "./chunks/x.mjs";',
      'import fs, { existsSync } from "node:fs";',
      'import "node:module";',
      'export { b } from "./chunks/y.mjs";',
      'const m = await import("electron");',
      'let electron = require("electron");',
    ].join('\n');
    expect(findModuleReferences(source)).toEqual([
      { specifier: './chunks/x.mjs', kind: 'static', line: 1 },
      { specifier: 'node:fs', kind: 'static', line: 2 },
      { specifier: 'node:module', kind: 'static', line: 3 },
      { specifier: './chunks/y.mjs', kind: 'static', line: 4 },
      { specifier: 'electron', kind: 'dynamic', line: 5 },
      { specifier: 'electron', kind: 'require', line: 6 },
    ]);
  });

  it('reads a multi-line import list', () => {
    const source = 'import {\n  a,\n  b,\n} from "node:path";\n';
    expect(findModuleReferences(source)).toEqual([
      { specifier: 'node:path', kind: 'static', line: 1 },
    ]);
  });

  it('reports calls with a non-literal argument', () => {
    const refs = findModuleReferences('const x = require(name);\nconst y = await import(path);\n');
    expect(refs).toEqual([
      { specifier: null, kind: 'require', line: 1 },
      { specifier: null, kind: 'dynamic', line: 2 },
    ]);
  });

  it('ignores examples in comments and member calls with the same name', () => {
    const source = [
      '/**',
      " * import { union } from 'drizzle-orm/sqlite-core'",
      ' */',
      "// const x = require('left-pad');",
      'createRequire(import.meta.url).resolve("x");',
      'obj.require("y");',
    ].join('\n');
    expect(findModuleReferences(source)).toEqual([]);
  });

  it('sees __require (the bundler shim) as a require', () => {
    expect(findModuleReferences('var a = __require("left-pad");')).toEqual([
      { specifier: 'left-pad', kind: 'require', line: 1 },
    ]);
  });
});

describe('checkBundle (policies against a temporary dist)', () => {
  let dist: string;

  beforeEach(async () => {
    dist = await mkdtemp(path.join(tmpdir(), 'esc-bundles-'));
    await mkdir(path.join(dist, 'preload'), { recursive: true });
    await mkdir(path.join(dist, 'main', 'chunks'), { recursive: true });
  });
  afterEach(async () => {
    await rm(dist, { recursive: true, force: true });
  });

  it('preload: accepts require("electron") only', async () => {
    await writeFile(
      path.join(dist, 'preload', 'index.cjs'),
      'let electron = require("electron");\n',
    );
    const report = checkBundle(dist, policyOrThrow(PRELOAD));
    expect(report).toMatchObject({ ok: true, specifiers: ['electron'], problems: [] });
  });

  it('preload: refuses the require of an internal package (the O2-BE-03c bug)', async () => {
    await writeFile(
      path.join(dist, 'preload', 'index.cjs'),
      'let electron = require("electron");\nlet c = require("@escritorio/contracts");\n',
    );
    const report = checkBundle(dist, policyOrThrow(PRELOAD));
    expect(report.ok).toBe(false);
    expect(report.problems.join('\n')).toContain('"@escritorio/contracts" is not allowed');
  });

  it('preload: refuses an ES import, a node: module and a non-literal require', async () => {
    await writeFile(
      path.join(dist, 'preload', 'index.cjs'),
      'import x from "electron";\nconst fs = require("node:fs");\nrequire(name);\n',
    );
    const report = checkBundle(dist, policyOrThrow(PRELOAD));
    expect(report.ok).toBe(false);
    expect(report.problems).toHaveLength(3);
  });

  it('worker: accepts node:*, better-sqlite3 and the local chunks (followed transitively)', async () => {
    await writeFile(
      path.join(dist, 'main', 'ingest-worker.mjs'),
      'import { a } from "./chunks/one.mjs";\nimport { MessagePort } from "node:worker_threads";\n',
    );
    await writeFile(
      path.join(dist, 'main', 'chunks', 'one.mjs'),
      'import Client from "better-sqlite3";\nimport { b } from "./two.mjs";\n',
    );
    await writeFile(
      path.join(dist, 'main', 'chunks', 'two.mjs'),
      'import path from "node:path";\n',
    );
    const report = checkBundle(dist, policyOrThrow(WORKER));
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.specifiers).toContain('better-sqlite3');
  });

  it('worker: a bare package that was not bundled (drizzle-orm, zod) fails, even inside a chunk', async () => {
    await writeFile(
      path.join(dist, 'main', 'ingest-worker.mjs'),
      'import { a } from "./chunks/one.mjs";\n',
    );
    await writeFile(
      path.join(dist, 'main', 'chunks', 'one.mjs'),
      'import { sql } from "drizzle-orm";\nimport { z } from "zod";\n',
    );
    const report = checkBundle(dist, policyOrThrow(WORKER));
    expect(report.ok).toBe(false);
    expect(report.problems.join('\n')).toContain('"drizzle-orm" is not allowed');
    expect(report.problems.join('\n')).toContain('"zod" is not allowed');
  });

  it('worker: a relative import outside dist/main/chunks or to a missing chunk fails', async () => {
    await writeFile(
      path.join(dist, 'main', 'ingest-worker.mjs'),
      'import "../session-host/index.mjs";\nimport "./chunks/missing.mjs";\n',
    );
    const report = checkBundle(dist, policyOrThrow(WORKER));
    expect(report.ok).toBe(false);
    expect(report.problems.join('\n')).toContain('leaves the chunks folder');
    expect(report.problems.join('\n')).toContain('does not exist');
  });

  it('a missing bundle fails (the ingest worker used to be skipped in silence)', () => {
    const report = checkBundle(dist, policyOrThrow(WORKER));
    expect(report.ok).toBe(false);
    expect(report.problems).toEqual(['missing bundle dist/main/ingest-worker.mjs']);
  });

  it('checkBundles runs every policy and reports each missing bundle', () => {
    const reports = checkBundles(dist);
    expect(reports).toHaveLength(BUNDLE_POLICIES.length);
    expect(reports.every((report) => !report.ok)).toBe(true);
  });
});

describe('checkReleaseHygiene (SEC-030 / SR-136)', () => {
  let dist: string;
  beforeEach(async () => {
    dist = await mkdtemp(path.join(tmpdir(), 'esc-hygiene-'));
    await mkdir(path.join(dist, 'main'), { recursive: true });
  });
  afterEach(async () => {
    await rm(dist, { recursive: true, force: true });
  });

  it('accepts a bundle with no map and no development support', async () => {
    await writeFile(path.join(dist, 'main', 'index.mjs'), 'export const csp = "script-src self";');
    expect(checkReleaseHygiene(dist)).toEqual({ ok: true, problems: [] });
  });

  it.each([
    ['a source map file', 'index.mjs.map', '{}', '.map'],
    [
      'a sourceMappingURL reference',
      'index.mjs',
      '//# sourceMappingURL=index.mjs.map',
      'sourceMappingURL=',
    ],
    ['the development CSP', 'index.mjs', `const csp = "script-src 'unsafe-eval'";`, 'unsafe-eval'],
    [
      'the dev renderer origin',
      'index.mjs',
      'const o = "http://127.0.0.1:3417";',
      '127.0.0.1:3417',
    ],
  ])('refuses %s', async (_label, file, content, expected) => {
    await writeFile(path.join(dist, 'main', file), content);
    const report = checkReleaseHygiene(dist);
    expect(report.ok).toBe(false);
    expect(report.problems.join(' ')).toContain(expected);
  });

  it('refuses a folder that does not exist', () => {
    expect(checkReleaseHygiene(path.join(dist, 'nope')).ok).toBe(false);
  });
});

describe('tsdown.config.ts', () => {
  const configs = tsdownConfigs as readonly {
    name?: string;
    entry?: Record<string, string>;
    deps?: { alwaysBundle?: readonly (string | RegExp)[] };
  }[];

  it('has the ingest worker as a fixed entry whose file exists (no silent fallback to inline)', () => {
    const main = configs.find((config) => config.name === 'main');
    expect(main?.entry?.['ingest-worker']).toBe('src/main/ingest/worker/entry.ts');
    for (const config of configs) {
      for (const entry of Object.values(config.entry ?? {})) {
        expect(existsSync(path.join(DESKTOP_DIR, entry)), `${config.name ?? '?'}: ${entry}`).toBe(
          true,
        );
      }
    }
  });

  it('inlines @escritorio/* in the preload', () => {
    const preload = configs.find((config) => config.name === 'preload');
    const rules = preload?.deps?.alwaysBundle ?? [];
    expect(rules.some((rule) => rule instanceof RegExp && rule.test('@escritorio/contracts'))).toBe(
      true,
    );
  });
});
