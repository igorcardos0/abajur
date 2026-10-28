// Packaged TEST build (GT-18) and SEC-053, task O4-IN-02.1. `TEST_BUILD` is a build constant (false without a
// bundler), so the functions are tested through their `testBuild` parameter; test-build-marker.test.ts covers the
// default value by mocking build-mode.ts.
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  APP_USER_MODEL_ID,
  appUserModelIdFor,
  applyAppUserModelId,
  TEST_APP_USER_MODEL_ID,
} from './app-identity.ts';
import { DEV_BUILD, TEST_BUILD } from './build-mode.ts';
import {
  findForbiddenSwitches,
  refusedSwitches,
  TEST_BUILD_ALLOWED_SWITCHES,
} from './debug-switches.ts';
import { resolveHideWindow, resolveUserDataOverride } from './env.ts';

const PLAYWRIGHT_ARGV = ['Abajur Teste.exe', '--inspect=0', '--remote-debugging-port=0'];

describe('build constants without a bundler', () => {
  it('TEST_BUILD is false (a test relaxation never exists by accident), DEV_BUILD stays true', () => {
    expect(TEST_BUILD).toBe(false);
    expect(DEV_BUILD).toBe(true);
  });
});

describe('SEC-053: the --inspect* family', () => {
  it('refuses --inspect-brk-node and --inspect-wait in the packaged app', () => {
    expect(refusedSwitches(['app.exe', '--inspect-brk-node=9229'], true)).toEqual([
      'inspect-brk-node',
    ]);
    expect(refusedSwitches(['app.exe', '--inspect-wait=9229'], true)).toEqual(['inspect-wait']);
    expect(findForbiddenSwitches(['/Inspect-Brk-Node', '-inspect-wait'])).toEqual([
      'inspect-brk-node',
      'inspect-wait',
    ]);
  });

  it('refuses them also when only Chromium parsed them (hasSwitch)', () => {
    const parsed = new Set(['inspect-brk-node']);
    expect(refusedSwitches(['app.exe'], true, (name) => parsed.has(name))).toEqual([
      'inspect-brk-node',
    ]);
  });
});

describe('refusedSwitches in the packaged test build (GT-18)', () => {
  it('lets through exactly what _electron.launch adds', () => {
    expect([...TEST_BUILD_ALLOWED_SWITCHES].sort()).toEqual(['inspect', 'remote-debugging-port']);
    expect(refusedSwitches(PLAYWRIGHT_ARGV, true, undefined, true)).toEqual([]);
    expect(refusedSwitches(PLAYWRIGHT_ARGV, true, () => true, true)).not.toContain('inspect');
  });

  it('the release build still refuses them', () => {
    expect(refusedSwitches(PLAYWRIGHT_ARGV, true, undefined, false)).toEqual([
      'inspect',
      'remote-debugging-port',
    ]);
    // Default = TEST_BUILD = false without a bundler.
    expect(refusedSwitches(PLAYWRIGHT_ARGV, true)).toEqual(['inspect', 'remote-debugging-port']);
  });

  it.each([
    '--inspect-brk=9229',
    '--inspect-brk-node=9229',
    '--inspect-port=9229',
    '--inspect-wait',
    '--remote-debugging-pipe',
    '--remote-debugging-address=0.0.0.0',
    '--remote-allow-origins=*',
    '--no-sandbox',
    '--js-flags=--allow-natives-syntax',
    '--disable-web-security',
    '--debug=5858',
    '--load-extension=C:\\x',
  ])('the test build still refuses %s', (arg) => {
    const refused = refusedSwitches([...PLAYWRIGHT_ARGV, arg], true, undefined, true);
    expect(refused).toHaveLength(1);
    expect(refused[0]).not.toBe('inspect');
    expect(refused[0]).not.toBe('remote-debugging-port');
  });

  it('the unpackaged app refuses nothing, in any build', () => {
    expect(refusedSwitches(['app.exe', '--no-sandbox'], false, undefined, true)).toEqual([]);
    expect(refusedSwitches(['app.exe', '--no-sandbox'], false, undefined, false)).toEqual([]);
  });
});

describe('resolveHideWindow in the packaged test build', () => {
  it('honours ESCRITORIO_TEST_HIDE_WINDOW like an unpackaged app', () => {
    expect(resolveHideWindow({ ESCRITORIO_TEST_HIDE_WINDOW: '1' }, true, true)).toEqual({
      hide: true,
    });
    expect(resolveHideWindow({ ESCRITORIO_TEST_HIDE_WINDOW: '0' }, true, true)).toEqual({
      hide: false,
    });
    expect(() => resolveHideWindow({ ESCRITORIO_TEST_HIDE_WINDOW: 'yes' }, true, true)).toThrow(
      /not allowed/,
    );
  });

  it('the packaged release build still ignores it', () => {
    const result = resolveHideWindow({ ESCRITORIO_TEST_HIDE_WINDOW: '1' }, true, false);
    expect(result.hide).toBe(false);
    expect(result.warning).toMatch(/ignored in the packaged app/);
    expect(resolveHideWindow({ ESCRITORIO_TEST_HIDE_WINDOW: '1' }, true).hide).toBe(false);
  });
});

describe('resolveUserDataOverride in the packaged test build (GT-01: only under the temp folder)', () => {
  const TMP = 'C:\\Users\\me\\AppData\\Local\\Temp';
  const env = (value: string): Record<string, string> => ({ ESCRITORIO_USER_DATA_DIR: value });

  it('accepts a folder inside the temporary directory, compared without case', () => {
    expect(resolveUserDataOverride(env(`${TMP}\\esc-e2e-1\\userData`), true, true, TMP)).toEqual({
      path: `${TMP}\\esc-e2e-1\\userData`,
    });
    expect(
      resolveUserDataOverride(env('c:/users/ME/appdata/local/temp/x//y'), true, true, `${TMP}\\`),
    ).toEqual({ path: path.win32.normalize('c:/users/ME/appdata/local/temp/x//y') });
  });

  it.each([
    ['the temporary directory itself', TMP],
    ['the temporary directory with a trailing slash', `${TMP}\\`],
    ['a sibling that shares the prefix', `${TMP}2\\userData`],
    ['the real profile', 'C:\\Users\\me\\AppData\\Roaming\\Escritorio'],
    ['another drive', 'D:\\Temp\\userData'],
  ])('refuses %s (the app exits instead of using the real profile)', (_label, value) => {
    expect(() => resolveUserDataOverride(env(value), true, true, TMP)).toThrow(
      /only accepts a folder inside the system temporary directory/,
    );
  });

  it('keeps the general rules (UNC, relative, "..") before the temp rule', () => {
    expect(() => resolveUserDataOverride(env('\\\\server\\share\\x'), true, true, TMP)).toThrow(
      /UNC/,
    );
    expect(() => resolveUserDataOverride(env('relative\\x'), true, true, TMP)).toThrow(
      /absolute path/,
    );
    expect(() => resolveUserDataOverride(env(`${TMP}\\..\\Roaming`), true, true, TMP)).toThrow(
      /"\.\."/,
    );
  });

  it('a temporary directory that is not an absolute local path never matches', () => {
    expect(() => resolveUserDataOverride(env('C:\\x\\y'), true, true, 'C:\\')).toThrow();
    expect(() => resolveUserDataOverride(env('C:\\x\\y'), true, true, 'relative')).toThrow();
  });

  it('the packaged release build ignores it; the unpackaged app keeps the old rule (any local folder)', () => {
    expect(resolveUserDataOverride(env(`${TMP}\\x`), true, false, TMP).warning).toMatch(/ignored/);
    expect(resolveUserDataOverride(env(`${TMP}\\x`), true).warning).toMatch(/ignored/);
    expect(resolveUserDataOverride(env('D:\\work\\profile'), false, true, TMP)).toEqual({
      path: 'D:\\work\\profile',
    });
  });
});

describe('AppUserModelID of each flavour', () => {
  it('the test build has its own id, the release build keeps the stable one', () => {
    expect(appUserModelIdFor(false)).toBe(APP_USER_MODEL_ID);
    expect(appUserModelIdFor(true)).toBe(TEST_APP_USER_MODEL_ID);
    expect(TEST_APP_USER_MODEL_ID).toBe('app.escritorio.desktop.test');
    expect(TEST_APP_USER_MODEL_ID).toMatch(/^[A-Za-z0-9]+(\.[A-Za-z0-9]+)+$/);
  });

  it('applyAppUserModelId registers the id of the flavour and logs nothing outside the test build', () => {
    const ids: string[] = [];
    const lines: string[] = [];
    const target = { setAppUserModelId: (id: string) => ids.push(id) };
    expect(applyAppUserModelId(target, 'win32', true, (line) => lines.push(line))).toBe(true);
    expect(applyAppUserModelId(target, 'win32', false, (line) => lines.push(line))).toBe(true);
    expect(ids).toEqual([TEST_APP_USER_MODEL_ID, APP_USER_MODEL_ID]);
    // The start-up line depends on the build constant itself (false here), not on the parameter.
    expect(lines).toEqual([]);
    expect(applyAppUserModelId(target, 'linux', true, (line) => lines.push(line))).toBe(false);
  });
});
