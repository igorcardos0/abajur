import { describe, expect, it } from 'vitest';

import { HooksInstallError } from './errors.ts';
import { assertAbsolutePath, isAbsolutePath, joinPath, resolveSettingsPath } from './paths.ts';

describe('resolveSettingsPath (SR-022, HI-13)', () => {
  it('uses CLAUDE_CONFIG_DIR when it is set', () => {
    expect(resolveSettingsPath({ env: { CLAUDE_CONFIG_DIR: 'D:\\Config Claude' } })).toBe(
      'D:\\Config Claude\\settings.json',
    );
  });

  it('CLAUDE_CONFIG_DIR wins over the user profile', () => {
    const env = { CLAUDE_CONFIG_DIR: 'D:\\cfg', USERPROFILE: 'C:\\Users\\Ana' };
    expect(resolveSettingsPath({ env })).toBe('D:\\cfg\\settings.json');
  });

  it('falls back to the user profile folder', () => {
    expect(resolveSettingsPath({ env: { USERPROFILE: 'C:\\Users\\Ana Souza' } })).toBe(
      'C:\\Users\\Ana Souza\\.claude\\settings.json',
    );
  });

  it('ignores an empty or blank CLAUDE_CONFIG_DIR', () => {
    expect(
      resolveSettingsPath({ env: { CLAUDE_CONFIG_DIR: '   ', USERPROFILE: 'C:\\Users\\Ana' } }),
    ).toBe('C:\\Users\\Ana\\.claude\\settings.json');
    expect(
      resolveSettingsPath({ env: { CLAUDE_CONFIG_DIR: '', USERPROFILE: 'C:\\Users\\Ana' } }),
    ).toBe('C:\\Users\\Ana\\.claude\\settings.json');
  });

  it('reads variable names case-insensitively, as Windows does', () => {
    expect(resolveSettingsPath({ env: { claude_config_dir: 'E:\\x' } })).toBe(
      'E:\\x\\settings.json',
    );
    expect(resolveSettingsPath({ env: { UserProfile: 'C:\\Users\\Bia' } })).toBe(
      'C:\\Users\\Bia\\.claude\\settings.json',
    );
  });

  it('uses HOMEDRIVE + HOMEPATH when USERPROFILE is missing', () => {
    expect(resolveSettingsPath({ env: { HOMEDRIVE: 'C:', HOMEPATH: '\\Users\\Caio' } })).toBe(
      'C:\\Users\\Caio\\.claude\\settings.json',
    );
  });

  it('refuses a relative CLAUDE_CONFIG_DIR and an environment with no home', () => {
    expect(() => resolveSettingsPath({ env: { CLAUDE_CONFIG_DIR: 'relative\\dir' } })).toThrow(
      HooksInstallError,
    );
    expect(() => resolveSettingsPath({ env: {} })).toThrow(/cannot resolve/);
    try {
      resolveSettingsPath({ env: {} });
    } catch (error) {
      expect((error as HooksInstallError).code).toBe('HOME_NOT_RESOLVED');
    }
  });

  it('does not read process.env (pure)', () => {
    const before = process.env.CLAUDE_CONFIG_DIR;
    expect(resolveSettingsPath({ env: { USERPROFILE: 'C:\\Users\\Z' } })).toBe(
      'C:\\Users\\Z\\.claude\\settings.json',
    );
    expect(process.env.CLAUDE_CONFIG_DIR).toBe(before);
  });
});

describe('path helpers', () => {
  it('tells absolute paths apart', () => {
    expect(isAbsolutePath('C:\\a')).toBe(true);
    expect(isAbsolutePath('C:/a')).toBe(true);
    expect(isAbsolutePath('\\\\server\\share\\a')).toBe(true);
    expect(isAbsolutePath('/tmp/a')).toBe(true);
    expect(isAbsolutePath('a\\b')).toBe(false);
    expect(isAbsolutePath('C:a')).toBe(false);
    expect(isAbsolutePath('\\rooted')).toBe(false);
    expect(isAbsolutePath('C:\\a\u0000b')).toBe(false);
  });

  it('joins with the separator of the folder it was given', () => {
    expect(joinPath('C:\\a b\\c', 'x.exe')).toBe('C:\\a b\\c\\x.exe');
    expect(joinPath('C:\\a b\\c\\', 'x.exe')).toBe('C:\\a b\\c\\x.exe');
    expect(joinPath('/opt/a', 'x.exe')).toBe('/opt/a/x.exe');
  });

  it('assertAbsolutePath refuses characters Windows forbids', () => {
    expect(() => {
      assertAbsolutePath('p', 'C:\\ok & fine\\caf\u00e9');
    }).not.toThrow();
    for (const bad of [
      'C:\\a"b',
      'C:\\a<b',
      'C:\\a|b',
      'C:\\a?b',
      'C:\\a*b',
      'C:\\a\nb',
      'rel',
      '',
      5,
    ]) {
      expect(() => {
        assertAbsolutePath('p', bad);
      }).toThrow(HooksInstallError);
    }
  });
});
