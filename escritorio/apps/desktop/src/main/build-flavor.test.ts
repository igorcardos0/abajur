// Build flavour proof of check-bundles, build-info.json and the output folder of the build (task O4-IN-02.1).
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  BUILD_CONSTANT_IDENTIFIERS,
  checkBuildFlavor,
  flavorFromEnv,
  formatBuildInfo,
  parseBuildInfo,
  TEST_BUILD_MARKER,
} from '../../scripts/lib/bundle-checks.ts';
import { DIST_DIR_VARIABLE, resolveDistDir } from '../../scripts/lib/dist-dir.ts';
import tsdownConfigs from '../../tsdown.config.ts';

let dist: string;
beforeEach(async () => {
  dist = await mkdtemp(path.join(tmpdir(), 'esc-flavor-'));
  await mkdir(path.join(dist, 'main', 'chunks'), { recursive: true });
});
afterEach(async () => {
  await rm(dist, { recursive: true, force: true });
});

describe('checkBuildFlavor', () => {
  it('release: accepts a dist without test code', async () => {
    await writeFile(path.join(dist, 'main', 'index.mjs'), 'console.warn("[main] start");');
    expect(checkBuildFlavor(dist, 'release')).toEqual({ ok: true, problems: [] });
  });

  it('release: refuses the test start-up line anywhere (a chunk too)', async () => {
    await writeFile(path.join(dist, 'main', 'index.mjs'), 'export {};');
    await writeFile(path.join(dist, 'main', 'chunks', 'a.mjs'), `log("${TEST_BUILD_MARKER}");`);
    const report = checkBuildFlavor(dist, 'release');
    expect(report.ok).toBe(false);
    expect(report.problems.join('\n')).toContain('test-only code in a release build');
  });

  it.each(BUILD_CONSTANT_IDENTIFIERS)(
    'refuses a bundle that kept %s (define not applied)',
    async (id) => {
      await writeFile(path.join(dist, 'main', 'index.mjs'), `if (${id}) x();`);
      expect(checkBuildFlavor(dist, 'release').ok).toBe(false);
      await writeFile(path.join(dist, 'main', 'chunks', 'm.mjs'), `log("${TEST_BUILD_MARKER}");`);
      expect(checkBuildFlavor(dist, 'test').ok).toBe(false);
    },
  );

  it('test: requires the start-up line', async () => {
    await writeFile(path.join(dist, 'main', 'index.mjs'), 'export {};');
    const missing = checkBuildFlavor(dist, 'test');
    expect(missing.ok).toBe(false);
    expect(missing.problems.join('\n')).toContain('ESCRITORIO_TEST_BUILD=1');
    await writeFile(
      path.join(dist, 'main', 'index.mjs'),
      `console.warn("${TEST_BUILD_MARKER} (x)");`,
    );
    expect(checkBuildFlavor(dist, 'test')).toEqual({ ok: true, problems: [] });
  });

  it('ignores files that are not JavaScript, and fails on a missing folder', async () => {
    await writeFile(path.join(dist, 'notes.json'), `"${TEST_BUILD_MARKER}"`);
    expect(checkBuildFlavor(dist, 'release').ok).toBe(true);
    expect(checkBuildFlavor(path.join(dist, 'nope'), 'release').ok).toBe(false);
  });
});

describe('build-info.json', () => {
  it('round-trips and is strict', () => {
    expect(parseBuildInfo(formatBuildInfo({ flavor: 'test', dev: false }))).toEqual({
      flavor: 'test',
      dev: false,
    });
    expect(() => parseBuildInfo('{"flavor":"release"}')).toThrow(/exactly/);
    expect(() => parseBuildInfo('{"flavor":"beta","dev":false}')).toThrow(/flavor/);
    expect(() => parseBuildInfo('{"flavor":"release","dev":"no"}')).toThrow(/dev/);
    expect(() => parseBuildInfo('{"flavor":"release","dev":false,"x":1}')).toThrow(/exactly/);
    expect(() => parseBuildInfo('[]')).toThrow(/object/);
  });

  it('the flavour comes from ESCRITORIO_TEST_BUILD=1 only', () => {
    expect(flavorFromEnv({ ESCRITORIO_TEST_BUILD: '1' })).toBe('test');
    for (const value of [undefined, '', '0', 'true', 'yes']) {
      expect(flavorFromEnv({ ESCRITORIO_TEST_BUILD: value })).toBe('release');
    }
  });
});

describe('output folder of the build (ESCRITORIO_DESKTOP_DIST_DIR)', () => {
  const desktop = path.resolve('/repo/apps/desktop');

  it('defaults to dist/', () => {
    expect(resolveDistDir({}, desktop)).toBe(path.join(desktop, 'dist'));
    expect(resolveDistDir({ [DIST_DIR_VARIABLE]: '  ' }, desktop)).toBe(path.join(desktop, 'dist'));
    expect(resolveDistDir({ [DIST_DIR_VARIABLE]: 'dist' }, desktop)).toBe(
      path.join(desktop, 'dist'),
    );
  });

  it('accepts a folder inside release/ (relative or absolute)', () => {
    expect(resolveDistDir({ [DIST_DIR_VARIABLE]: 'release/build/test-dist' }, desktop)).toBe(
      path.join(desktop, 'release', 'build', 'test-dist'),
    );
    const absolute = path.join(desktop, 'release', 'x');
    expect(resolveDistDir({ [DIST_DIR_VARIABLE]: absolute }, desktop)).toBe(absolute);
  });

  it.each([
    'release',
    'src',
    'node_modules',
    '.',
    '..',
    '../web/out',
    'release/../src',
    '/elsewhere',
  ])('refuses %s (tsdown cleans the folder)', (value) => {
    expect(() => resolveDistDir({ [DIST_DIR_VARIABLE]: value }, desktop)).toThrow(
      /must be "dist" or a folder inside apps\/desktop\/release/,
    );
  });

  it('tsdown.config.ts defines __ESCRITORIO_TEST_BUILD__ (false here) next to __ESCRITORIO_DEV_BUILD__', () => {
    const configs = tsdownConfigs as readonly { name?: string; define?: Record<string, string> }[];
    expect(configs).toHaveLength(3);
    for (const config of configs) {
      expect(config.define?.__ESCRITORIO_TEST_BUILD__, config.name).toBe('false');
      expect(config.define?.__ESCRITORIO_DEV_BUILD__, config.name).toBe('false');
    }
  });
});
