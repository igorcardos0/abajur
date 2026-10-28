import { describe, expect, it } from 'vitest';
import {
  NO_PROJECT_KEY,
  NO_PROJECT_NAME,
  PROJECT_NAME_MAX_LENGTH,
  normalizePath,
  projectKey,
  projectName,
} from './project-key.ts';

describe('normalizePath (metricas.md convention 9)', () => {
  it('turns backslashes into slashes, lowercases and drops the trailing slash', () => {
    expect(normalizePath('C:\\Users\\Ana\\App\\')).toBe('c:/users/ana/app');
    expect(normalizePath('C:/Users/Ana/App')).toBe('c:/users/ana/app');
    expect(normalizePath('/Home/Ana/App///')).toBe('/home/ana/app');
  });

  it('keeps the UNC prefix', () => {
    expect(normalizePath('\\\\Srv\\Share\\X\\')).toBe('//srv/share/x');
  });

  it('does not resolve dots or collapse inner slashes (same as packages/core)', () => {
    expect(normalizePath('C:\\a\\..\\b')).toBe('c:/a/../b');
    expect(normalizePath('C:\\a\\\\b')).toBe('c:/a//b');
  });

  it('is idempotent', () => {
    for (const p of ['C:\\X\\Y\\', '/a/B/', '\\\\S\\T', 'rel\\Path']) {
      expect(normalizePath(normalizePath(p))).toBe(normalizePath(p));
    }
  });
});

describe('projectKey', () => {
  it('maps null, undefined, empty and blank to the empty key', () => {
    expect(projectKey(null)).toBe(NO_PROJECT_KEY);
    expect(projectKey(undefined)).toBe('');
    expect(projectKey('')).toBe('');
    expect(projectKey('   ')).toBe('');
  });

  it('groups spellings of the same folder', () => {
    const key = projectKey('C:\\Users\\Usuario\\Projetos\\Cafe-Aurora');
    expect(key).toBe('c:/users/usuario/projetos/cafe-aurora');
    expect(projectKey('c:/users/usuario/projetos/cafe-aurora/')).toBe(key);
    expect(projectKey('C:\\USERS\\usuario\\projetos\\Cafe-Aurora\\')).toBe(key);
  });

  it('handles UNC paths and drive letters', () => {
    expect(projectKey('\\\\NAS\\Dev\\App')).toBe('//nas/dev/app');
    expect(projectKey('D:\\')).toBe('d:');
  });

  it('keeps a bare root distinct from "no project"', () => {
    expect(projectKey('/')).toBe('/');
    expect(projectKey('\\')).toBe('/');
  });
});

describe('projectName', () => {
  it('uses the last segment with its original case', () => {
    expect(projectName('C:\\Users\\Usuario\\Projetos\\Cafe-Aurora')).toBe('Cafe-Aurora');
    expect(projectName('/home/ana/My App/')).toBe('My App');
    expect(projectName('\\\\NAS\\Dev\\App\\')).toBe('App');
  });

  it('uses the placeholder when there is no directory', () => {
    expect(projectName(null)).toBe(NO_PROJECT_NAME);
    expect(projectName('')).toBe('(sem projeto)');
    expect(projectName('  ')).toBe('(sem projeto)');
  });

  it('shows a bare root as is and a drive root as the drive', () => {
    expect(projectName('/')).toBe('/');
    expect(projectName('D:\\')).toBe('D:');
  });

  it('truncates by code points to the column limit', () => {
    const long = '\u{1D4B3}'.repeat(PROJECT_NAME_MAX_LENGTH + 10);
    expect(Array.from(projectName(`/x/${long}`))).toHaveLength(PROJECT_NAME_MAX_LENGTH);
  });
});
