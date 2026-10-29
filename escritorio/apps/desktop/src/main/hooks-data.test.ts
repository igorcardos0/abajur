import { describe, expect, it } from 'vitest';

import { HooksDataPathError, resolveHooksDataPaths } from './hooks-data.ts';

describe('resolveHooksDataPaths (USO-01)', () => {
  it('hooksDir = <USERPROFILE>\\.abajur and packagesDir = <LOCALAPPDATA>\\Packages, normalized', () => {
    expect(
      resolveHooksDataPaths({
        USERPROFILE: 'C:\\Users\\tester',
        LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local',
      }),
    ).toEqual({
      hooksDir: 'C:\\Users\\tester\\.abajur',
      packagesDir: 'C:\\Users\\tester\\AppData\\Local\\Packages',
    });
    expect(
      resolveHooksDataPaths({ USERPROFILE: 'C:/Users/tester/', LOCALAPPDATA: 'D:\\Local\\.\\' }),
    ).toEqual({ hooksDir: 'C:\\Users\\tester\\.abajur', packagesDir: 'D:\\Local\\Packages' });
  });

  it('falls back to HOMEDRIVE + HOMEPATH like the settings path does', () => {
    expect(
      resolveHooksDataPaths({ HOMEDRIVE: 'E:', HOMEPATH: '\\perfil', LOCALAPPDATA: undefined }),
    ).toEqual({ hooksDir: 'E:\\perfil\\.abajur', packagesDir: undefined });
  });

  it('packagesDir is undefined when LOCALAPPDATA is missing, relative, UNC or has ..', () => {
    for (const LOCALAPPDATA of [
      undefined,
      '',
      'AppData\\Local',
      '\\\\server\\share\\Local',
      'C:\\Users\\x\\..\\y',
    ]) {
      expect(
        resolveHooksDataPaths({ USERPROFILE: 'C:\\Users\\tester', LOCALAPPDATA }).packagesDir,
      ).toBeUndefined();
    }
  });

  it('throws hooks_dir_invalid (no path in the message) when the profile is missing, relative, UNC or has ..', () => {
    for (const env of [
      {},
      { USERPROFILE: '' },
      { USERPROFILE: 'relative\\home' },
      { USERPROFILE: '\\\\server\\share\\home' },
      { USERPROFILE: 'C:\\Users\\..\\..\\Windows' },
      { USERPROFILE: '\\\\?\\C:\\Users\\tester' },
    ]) {
      let error: unknown = null;
      try {
        resolveHooksDataPaths(env);
      } catch (e) {
        error = e;
      }
      expect(error, JSON.stringify(env)).toBeInstanceOf(HooksDataPathError);
      expect(error).toMatchObject({ code: 'hooks_dir_invalid' });
      for (const value of Object.values(env)) {
        if (value !== '') expect((error as Error).message).not.toContain(value);
      }
    }
  });

  it('reads only the environment it is given', () => {
    const env = { USERPROFILE: 'C:\\perfil-de-teste' };
    expect(resolveHooksDataPaths(env).hooksDir).toBe('C:\\perfil-de-teste\\.abajur');
  });
});
