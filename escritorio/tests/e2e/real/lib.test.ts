// Unit tests of the pure parts of the real-validation scripts (run with `pnpm --filter @escritorio/e2e test:real`).
// They only touch temporary folders; nothing here reads the real ~/.claude.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { buildSteps, parsePlaywrightCounts, wrap } from './window-all.ts';
import {
  canonicalJson,
  collectOurs,
  diffPaths,
  matchOurHandler,
  resolveLocations,
  stripOurs,
  type JsonValue,
} from './lib.ts';

const ours = (exe: string, kind: string): JsonValue => ({
  type: 'command',
  command: `C:\\Apps\\Abajur\\resources\\hooks\\${exe}`,
  args: [kind, '--escritorio-hook=v1'],
  async: true,
});
const userHook: JsonValue = { type: 'command', command: 'C:\\tools\\mine.exe', args: ['x'] };

const before: JsonValue = { model: 'opus', hooks: { Stop: [{ hooks: [userHook] }] } };
const installed: JsonValue = {
  model: 'opus',
  hooks: {
    Stop: [{ hooks: [userHook] }, { hooks: [ours('escritorio-hook.exe', 'observe')] }],
    PreToolUse: [
      {
        matcher: '*',
        hooks: [ours('escritorio-hook-ctl.exe', 'ctl'), ours('escritorio-hook.exe', 'observe')],
      },
    ],
  },
};

void test('recognises only entries with the marker AND our executable', () => {
  assert.equal(matchOurHandler(ours('escritorio-hook.exe', 'observe')), 'observe');
  assert.equal(matchOurHandler(ours('escritorio-hook-ctl.exe', 'ctl')), 'ctl');
  assert.equal(
    matchOurHandler({ type: 'command', command: 'C:\\x\\escritorio-hook.exe', args: ['observe'] }),
    null,
  );
  assert.equal(
    matchOurHandler({
      type: 'command',
      command: 'C:\\x\\other.exe',
      args: ['--escritorio-hook=v1'],
    }),
    null,
  );
  assert.equal(collectOurs(installed).length, 3);
});

void test('stripOurs gives back the settings from before the install', () => {
  assert.equal(canonicalJson(stripOurs(installed)), canonicalJson(stripOurs(before)));
  assert.deepEqual(diffPaths(stripOurs(before), stripOurs(installed)), []);
});

void test('stripOurs ignores empty containers left by the uninstall, diffPaths names the path and never the value', () => {
  const left: JsonValue = { model: 'opus', hooks: {} };
  assert.equal(canonicalJson(stripOurs(left)), canonicalJson(stripOurs({ model: 'opus' })));
  const changed: JsonValue = { model: 'SECRET-VALUE', hooks: { Stop: [{ hooks: [userHook] }] } };
  const paths = diffPaths(stripOurs(before), stripOurs(changed));
  assert.deepEqual(paths, ['$.model']);
  assert.ok(!paths.join().includes('SECRET'));
});

void test('resolveLocations honours CLAUDE_CONFIG_DIR and overrides', () => {
  const where = resolveLocations({
    env: { CLAUDE_CONFIG_DIR: path.join('D:', 'cfg'), LOCALAPPDATA: path.join('D:', 'local') },
  });
  assert.equal(where.settingsPath, path.join('D:', 'cfg', 'settings.json'));
  assert.equal(where.dataDir, path.join('D:', 'local', 'Escritorio'));
});

void test('window plan: gates, lock around Electron, tripwire env', () => {
  const steps = buildSteps({ withVerify: false, skipBench: true });
  const ids = steps.map((step) => step.id);
  assert.deepEqual(ids.slice(0, 3), ['build-before', 'build', 'build-check']);
  assert.ok(ids.includes('perf-window') && ids.includes('recheck') && !ids.includes('verify'));
  assert.equal(
    steps.find((step) => step.id === 'build')?.env?.NEXT_PUBLIC_ESCRITORIO_TRIPWIRE,
    '1',
  );
  assert.ok(steps.find((step) => step.id === 'perf-window')?.command.endsWith('--skip rnf0507'));
  for (const step of steps.filter((item) => item.electron))
    assert.match(wrap(step), /electron-lock\.mjs run/u);
  assert.ok(
    buildSteps({ withVerify: true, skipBench: false }).some((step) => step.id === 'verify'),
  );
});

void test('window plan (security): the security specs run, the packaged step skips when there is no exe, scanners only on request', () => {
  const plain = buildSteps({ withVerify: false, skipBench: true });
  const ids = plain.map((step) => step.id);
  assert.ok(ids.includes('security') && ids.includes('sec-packaged'));
  assert.ok(!ids.includes('scanners'), 'scanners must be opt-in (--with-scanners)');
  assert.match(
    plain.find((s) => s.id === 'security')?.command ?? '',
    /playwright test specs\/security$/u,
  );
  const packaged = plain.find((s) => s.id === 'sec-packaged');
  assert.ok(packaged);
  assert.equal(packaged.electron, true);
  assert.match(packaged.command, /playwright\.packaged\.config\.ts/u);
  assert.equal(typeof packaged.requires, 'function');

  const withScanners = buildSteps({ withVerify: false, skipBench: true, withScanners: true });
  const scanners = withScanners.find((s) => s.id === 'scanners');
  assert.ok(scanners);
  assert.equal(scanners.electron, false);
  assert.ok(!scanners.command.includes('--allow-network'), 'never networked by default');
  const networked = buildSteps({
    withVerify: false,
    skipBench: true,
    withScanners: true,
    scannersNetwork: true,
  });
  assert.ok(networked.find((s) => s.id === 'scanners')?.command.endsWith('--allow-network'));
});

void test('parses the Playwright summary', () => {
  assert.deepEqual(
    parsePlaywrightCounts('  1 failed\n  2 flaky\n  40 passed (3.0m)\n  3 skipped'),
    { passed: 40, failed: 1, flaky: 2, skipped: 3 },
  );
  assert.equal(parsePlaywrightCounts('nothing'), null);
});
