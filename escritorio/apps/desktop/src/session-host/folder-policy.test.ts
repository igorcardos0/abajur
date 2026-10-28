import { describe, expect, it } from 'vitest';

import { assessSessionFolder, type FolderRejection } from './folder-policy.ts';

const ENV = {
  USERPROFILE: 'C:\\Users\\igord',
  WINDIR: 'C:\\Windows',
  SystemRoot: 'C:\\Windows',
  ProgramFiles: 'C:\\Program Files',
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  ProgramW6432: 'C:\\Program Files',
};

const REFUSED: [label: string, cwd: string, reason: FolderRejection][] = [
  ['relative path', 'projetos\\app', 'not_absolute'],
  ['dot-relative path', '.\\app', 'not_absolute'],
  ['parent-relative path', '..\\app', 'not_absolute'],
  ['drive-relative path', 'C:app', 'not_absolute'],
  ['rooted path without drive', '\\Users\\igord\\app', 'not_absolute'],
  ['bare name', 'app', 'not_absolute'],
  ['empty string', '', 'invalid'],
  ['drive root', 'C:\\', 'drive_root'],
  ['drive root with forward slash', 'C:/', 'drive_root'],
  ['other drive root', 'D:\\', 'drive_root'],
  ['drive root reached through ..', 'C:\\Users\\igord\\..\\..', 'drive_root'],
  ['UNC share', '\\\\servidor\\compartilhamento\\projeto', 'unc'],
  ['UNC with forward slashes', '//servidor/compartilhamento/projeto', 'unc'],
  ['long-path prefix', '\\\\?\\C:\\Users\\igord\\app', 'unc'],
  ['device namespace', '\\\\.\\C:\\app', 'unc'],
  ['the user profile', 'C:\\Users\\igord', 'user_profile'],
  ['the user profile with trailing slash', 'C:\\Users\\igord\\', 'user_profile'],
  ['the user profile in other case', 'c:\\users\\IGORD', 'user_profile'],
  ['the user profile with forward slashes', 'C:/Users/igord', 'user_profile'],
  ['the user profile reached through ..', 'C:\\Users\\igord\\Documents\\..', 'user_profile'],
  ['the user profile with trailing dot', 'C:\\Users\\igord.', 'user_profile'],
  ['the Windows folder', 'C:\\Windows', 'windows_dir'],
  ['inside the Windows folder', 'C:\\Windows\\System32', 'windows_dir'],
  ['the Windows folder in other case', 'c:\\WINDOWS\\temp', 'windows_dir'],
  ['a Windows folder on another drive', 'D:\\Windows\\x', 'windows_dir'],
  ['Program Files', 'C:\\Program Files', 'program_files'],
  ['inside Program Files', 'C:\\Program Files\\Git\\bin', 'program_files'],
  ['Program Files (x86)', 'C:\\Program Files (x86)\\App', 'program_files'],
  ['Program Files on another drive', 'D:\\Program Files\\App', 'program_files'],
  ['Program Files in other case', 'c:\\PROGRAM FILES\\x', 'program_files'],
  ['the Claude config folder', 'C:\\Users\\igord\\.claude', 'claude_config'],
  ['inside the Claude config folder', 'C:\\Users\\igord\\.claude\\projects\\x', 'claude_config'],
  ['the Claude config folder in other case', 'C:\\USERS\\igord\\.CLAUDE', 'claude_config'],
  ['an 8.3 alias of Program Files', 'C:\\PROGRA~1\\App', 'short_name'],
  ['an 8.3 alias in the profile', 'C:\\Users\\IGORD~1\\app', 'short_name'],
  ['a colon past the drive (alternate stream)', 'C:\\proj\\app:stream', 'invalid'],
  ['a wildcard', 'C:\\proj\\*', 'invalid'],
  ['a pipe', 'C:\\proj\\a|b', 'invalid'],
  ['a control character', 'C:\\proj\\a\u0001b', 'invalid'],
  ['an all-dots segment', 'C:\\proj\\...\\x', 'invalid'],
  ['an over-long path', `C:\\${'a'.repeat(5000)}`, 'invalid'],
];

const ALLOWED: [label: string, cwd: string, expected: string][] = [
  ['a project folder', 'C:\\Users\\igord\\Projetos\\app', 'C:\\Users\\igord\\Projetos\\app'],
  ['a project folder with forward slashes', 'C:/Users/igord/Projetos/app', 'C:\\Users\\igord\\Projetos\\app'],
  ['a project folder with a trailing slash', 'C:\\dev\\app\\', 'C:\\dev\\app'],
  ['a first-level folder of a drive', 'D:\\projetos', 'D:\\projetos'],
  ['Desktop of the profile (the main only warns)', 'C:\\Users\\igord\\Desktop', 'C:\\Users\\igord\\Desktop'],
  ['a folder inside Documents', 'C:\\Users\\igord\\Documents\\app', 'C:\\Users\\igord\\Documents\\app'],
  ['a folder named like the profile in another place', 'C:\\dev\\igord', 'C:\\dev\\igord'],
  ['a folder that merely starts with Windows', 'C:\\dev\\Windows-tools', 'C:\\dev\\Windows-tools'],
  ['a folder that merely contains "claude"', 'C:\\Users\\igord\\claude-projects\\x', 'C:\\Users\\igord\\claude-projects\\x'],
  ['a project inside a .claude of a repository', 'C:\\dev\\repo\\.claude\\work', 'C:\\dev\\repo\\.claude\\work'],
  ['a path normalised through ..', 'C:\\dev\\a\\..\\b', 'C:\\dev\\b'],
  ['a folder with spaces and accents', 'C:\\Meus Projetos\\Ação', 'C:\\Meus Projetos\\Ação'],
  ['a long name that is not an 8.3 alias', 'C:\\dev\\Projeto~2', 'C:\\dev\\Projeto~2'],
];

describe('assessSessionFolder', () => {
  it.each(REFUSED)('refuses %s', (_label, cwd, reason) => {
    expect(assessSessionFolder(cwd, ENV)).toEqual({ ok: false, reason });
  });

  it.each(ALLOWED)('accepts %s', (_label, cwd, expected) => {
    expect(assessSessionFolder(cwd, ENV)).toEqual({ ok: true, cwd: expected });
  });

  it('refuses CLAUDE_CONFIG_DIR and anything inside it', () => {
    const env = { ...ENV, CLAUDE_CONFIG_DIR: 'D:\\config\\claude' };
    expect(assessSessionFolder('D:\\config\\claude', env)).toEqual({ ok: false, reason: 'claude_config' });
    expect(assessSessionFolder('d:\\CONFIG\\Claude\\projects', env)).toEqual({
      ok: false,
      reason: 'claude_config',
    });
    expect(assessSessionFolder('D:\\config\\other', env).ok).toBe(true);
    // The default ~/.claude stays off limits too.
    expect(assessSessionFolder('C:\\Users\\igord\\.claude', env).ok).toBe(false);
  });

  it('ignores a CLAUDE_CONFIG_DIR that is not an absolute drive path', () => {
    const env = { ...ENV, CLAUDE_CONFIG_DIR: 'relativo\\claude' };
    expect(assessSessionFolder('C:\\dev\\relativo\\claude', env).ok).toBe(true);
  });

  it('reads the environment without regard to the case of the names', () => {
    const env = { userprofile: 'C:\\Users\\igord', windir: 'C:\\Windows' };
    expect(assessSessionFolder('C:\\Users\\igord', env)).toEqual({ ok: false, reason: 'user_profile' });
    expect(assessSessionFolder('C:\\Windows\\x', env)).toEqual({ ok: false, reason: 'windows_dir' });
  });

  it('still refuses the structural cases when the environment is empty', () => {
    expect(assessSessionFolder('C:\\', {})).toEqual({ ok: false, reason: 'drive_root' });
    expect(assessSessionFolder('C:\\Windows\\x', {})).toEqual({ ok: false, reason: 'windows_dir' });
    expect(assessSessionFolder('C:\\Program Files\\x', {})).toEqual({
      ok: false,
      reason: 'program_files',
    });
    expect(assessSessionFolder('C:\\Users\\igord', {}).ok).toBe(true);
  });

  it('honours a Windows or Program Files folder moved to another drive by the environment', () => {
    const env = { WINDIR: 'D:\\WinNT', ProgramFiles: 'E:\\Apps' };
    expect(assessSessionFolder('D:\\WinNT\\system', env)).toEqual({ ok: false, reason: 'windows_dir' });
    expect(assessSessionFolder('E:\\Apps\\tool', env)).toEqual({ ok: false, reason: 'program_files' });
  });

  it('never throws for odd input', () => {
    for (const cwd of ['\u0000', '   ', 'C:', 'C:\\ ', ':\\x', 'é:\\x', '\\', '//', 'C:\\\\\\a']) {
      expect(() => assessSessionFolder(cwd, ENV)).not.toThrow();
    }
  });
});
