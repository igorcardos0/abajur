// Tests of scripts/build-stamp.mjs (QA-302). Run with `pnpm test:scripts`. The repository is a throw-away git repo.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import { begin, check, end, evaluate, isBuildInput, KEY_OUTPUTS } from './build-stamp.mjs';

/** @type {string[]} */
const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * @param {string} root
 * @param {string} rel
 * @param {string} content
 */
function put(root, rel, content) {
  const abs = path.join(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
}

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'build-stamp-'));
  tempDirs.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, windowsHide: true });
  put(root, 'package.json', '{}');
  put(root, 'apps/web/src/page.tsx', 'export default 1;');
  put(root, 'apps/desktop/src/main.ts', 'export {};');
  for (const rel of KEY_OUTPUTS) put(root, rel, `built ${rel}`);
  return root;
}

describe('isBuildInput', () => {
  test('sources count, tests, docs and outputs do not', () => {
    assert.equal(isBuildInput('apps/web/src/page.tsx'), true);
    assert.equal(isBuildInput('pnpm-lock.yaml'), true);
    assert.equal(isBuildInput('packages/core/src/a.ts'), true);
    assert.equal(isBuildInput('packages/core/src/a.test.ts'), false);
    assert.equal(isBuildInput('apps/web/README.md'), false);
    assert.equal(isBuildInput('apps/web/out/index.html'), false);
    assert.equal(isBuildInput('apps/desktop/dist/main/index.mjs'), false);
    assert.equal(isBuildInput('tests/e2e/specs/a.spec.ts'), false);
    assert.equal(isBuildInput('docs/qa/x.md'), false);
  });
});

describe('check', () => {
  test('a fresh stamp matches; editing a source (even uncommitted) makes it STALE', () => {
    const root = fixture();
    begin(root);
    end(root);
    assert.equal(check(root).status, 'OK');
    put(root, 'apps/web/src/page.tsx', 'export default 2;');
    const result = check(root);
    assert.equal(result.status, 'STALE');
    assert.match(result.problems[0] ?? '', /sources changed/);
  });

  test('a new untracked source also invalidates; an edited test or doc does not', () => {
    const root = fixture();
    end(root);
    put(root, 'apps/web/src/page.test.ts', 'x');
    put(root, 'docs/a.md', 'x');
    assert.equal(check(root).status, 'OK');
    put(root, 'apps/desktop/src/new.ts', 'export {};');
    assert.equal(check(root).status, 'STALE');
  });

  test('an output swapped by someone else is DIFFERENT_BUILD', () => {
    const root = fixture();
    end(root);
    put(root, 'apps/desktop/dist/main/index.mjs', 'another build');
    const result = check(root);
    assert.equal(result.status, 'DIFFERENT_BUILD');
    assert.ok(
      result.problems.some((problem) => problem.includes('apps/desktop/dist/main/index.mjs')),
    );
  });

  test('a missing output is reported before anything else', () => {
    const root = fixture();
    end(root);
    rmSync(path.join(root, 'apps/web/out'), { recursive: true });
    assert.equal(check(root).status, 'MISSING_OUTPUT');
  });

  test('without a stamp: NO_STAMP, or the mtime fallback when allowed', () => {
    const root = fixture();
    assert.equal(check(root).status, 'NO_STAMP');
    assert.equal(check(root, { allowUnstamped: true }).status, 'UNSTAMPED_MTIME_OK');
    // a source newer than every output
    const future = new Date(Date.now() + 60_000);
    utimesSync(path.join(root, 'apps/web/src/page.tsx'), future, future);
    assert.equal(check(root, { allowUnstamped: true }).status, 'STALE');
  });
});

describe('evaluate', () => {
  test('a different sources hash is STALE even when the outputs match the stamp', () => {
    const outputs = Object.fromEntries(
      KEY_OUTPUTS.map((rel) => [rel, { sha256: 'a', mtimeMs: 1 }]),
    );
    const verdict = evaluate({
      sources: { hash: 'new', newestInputMs: 0, newestInput: '' },
      outputs,
      stamp: { sourcesHash: 'old', outputs },
      allowUnstamped: false,
    });
    assert.equal(verdict.status, 'STALE');
  });
});
