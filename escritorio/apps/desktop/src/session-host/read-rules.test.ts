import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  buildReadSessionRule,
  buildTeamReadRules,
  normalizeRulePath,
  probePathKind,
  readRuleContentOf,
  readRuleCovers,
  resolveClaudeConfigDir,
  toRulePath,
  type PathKind,
} from './read-rules.ts';

// Fake environment only: nothing here reads or writes the real %USERPROFILE%\.claude.
const ENV = {
  USERPROFILE: 'C:\\Users\\tester',
  APPDATA: 'C:\\Users\\tester\\AppData\\Roaming',
  LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local',
};

const kinds = (map: Record<string, PathKind>) => (file: string) => map[file] ?? 'missing';

describe('normalizeRulePath', () => {
  it.each([
    ['C:\\Users\\tester\\x\\a.md', 'C:\\Users\\tester\\x\\a.md'],
    ['C:/Users/tester/x/a.md', 'C:\\Users\\tester\\x\\a.md'],
    ['C:\\Users\\tester\\x\\..\\y\\.\\b.md', 'C:\\Users\\tester\\y\\b.md'],
    ['C:\\Users\\tester\\x\\', 'C:\\Users\\tester\\x'],
    ['c:\\users\\Tester\\Área de Trabalho\\a b.md', 'c:\\users\\Tester\\Área de Trabalho\\a b.md'],
    ['D:\\', 'D:\\'],
  ])('%s -> %s', (raw, expected) => {
    expect(normalizeRulePath(raw)).toBe(expected);
  });

  it.each([
    ['relative', 'x\\a.md'],
    ['drive-relative', 'C:a.md'],
    ['rooted without drive', '\\x\\a.md'],
    ['UNC', '\\\\server\\share\\a.md'],
    ['UNC with slashes', '//server/share/a.md'],
    ['long-path prefix', '\\\\?\\C:\\x\\a.md'],
    ['device', '\\\\.\\C:\\x'],
    ['alternate data stream', 'C:\\x\\a.md:secret'],
    ['glob star', 'C:\\x\\*.md'],
    ['glob question mark', 'C:\\x\\a?.md'],
    ['brackets', 'C:\\x\\[a].md'],
    ['braces', 'C:\\x\\{a,b}.md'],
    ['parentheses', 'C:\\Program Files (x86)\\a.txt'],
    ['comma', 'C:\\x\\a,b.md'],
    ['exclamation', 'C:\\x\\!a.md'],
    ['hash', 'C:\\x\\#a.md'],
    ['8.3 name', 'C:\\PROGRA~1\\a.txt'],
    ['trailing dot', 'C:\\x\\a.'],
    ['trailing space', 'C:\\x\\a '],
    ['leading space', 'C:\\x\\ a'],
    ['control character', 'C:\\x\\a\u0001b'],
    ['empty', ''],
    ['not a string', 42],
    ['too long', `C:\\${'a'.repeat(4_100)}`],
    ['segment too long', `C:\\${'a'.repeat(256)}`],
  ])('refuses %s', (_label, raw) => {
    expect(normalizeRulePath(raw)).toBeUndefined();
  });
});

describe('toRulePath', () => {
  it('writes the POSIX form with a lower-case drive letter and keeps the case of the rest', () => {
    expect(toRulePath('C:\\Users\\Tester\\.claude\\time-dev')).toBe(
      '//c/Users/Tester/.claude/time-dev',
    );
    expect(toRulePath('d:\\Proj\\A.md')).toBe('//d/Proj/A.md');
  });
});

describe('resolveClaudeConfigDir', () => {
  it('uses %USERPROFILE%\\.claude by default', () => {
    expect(resolveClaudeConfigDir(ENV)).toBe('C:\\Users\\tester\\.claude');
  });

  it('uses CLAUDE_CONFIG_DIR when set (any case of the variable name)', () => {
    expect(resolveClaudeConfigDir({ ...ENV, CLAUDE_CONFIG_DIR: 'D:\\cfg\\claude\\' })).toBe(
      'D:\\cfg\\claude',
    );
    expect(resolveClaudeConfigDir({ ...ENV, claude_config_dir: 'D:\\cfg\\claude' })).toBe(
      'D:\\cfg\\claude',
    );
  });

  it('an empty CLAUDE_CONFIG_DIR counts as unset (like the CLI)', () => {
    expect(resolveClaudeConfigDir({ ...ENV, CLAUDE_CONFIG_DIR: '' })).toBe(
      'C:\\Users\\tester\\.claude',
    );
  });

  it.each([
    ['relative CLAUDE_CONFIG_DIR', { ...ENV, CLAUDE_CONFIG_DIR: 'cfg' }],
    ['UNC CLAUDE_CONFIG_DIR', { ...ENV, CLAUDE_CONFIG_DIR: '\\\\srv\\cfg' }],
    ['drive root CLAUDE_CONFIG_DIR', { ...ENV, CLAUDE_CONFIG_DIR: 'D:\\' }],
    ['no profile', {}],
    ['profile with parentheses', { USERPROFILE: 'C:\\Users\\Ana (Trabalho)' }],
    ['profile at a drive root', { USERPROFILE: 'C:\\' }],
  ])('gives none with %s', (_label, env) => {
    expect(resolveClaudeConfigDir(env)).toBeUndefined();
  });
});

describe('buildTeamReadRules (team folders, read only)', () => {
  it('reads time-dev and skills of %USERPROFILE%\\.claude, and nothing else', () => {
    const rules = buildTeamReadRules(ENV);
    expect(rules).toEqual([
      'Read(//c/Users/tester/.claude/time-dev/**)',
      'Read(//c/Users/tester/.claude/skills/**)',
    ]);
    for (const rule of rules) {
      // Only reads, never a bare tool name (which would skip canUseTool for the whole tool).
      expect(rule).toMatch(/^Read\(\/\/c\/Users\/tester\/\.claude\/(time-dev|skills)\/\*\*\)$/);
    }
  });

  it('covers the team files and never settings.json, the credentials, transcripts or agents', () => {
    const contents = buildTeamReadRules(ENV).map((r) => readRuleContentOf(r) ?? '');
    const covered = (file: string) => contents.some((c) => readRuleCovers(c, file));
    expect(covered('C:\\Users\\tester\\.claude\\time-dev\\PROTOCOLO.md')).toBe(true);
    expect(covered('C:/Users/tester/.claude/skills/techlead/questionario.md')).toBe(true);
    for (const file of [
      'C:\\Users\\tester\\.claude\\settings.json',
      'C:\\Users\\tester\\.claude\\.credentials.json',
      'C:\\Users\\tester\\.claude\\projects\\x\\sessao.jsonl',
      'C:\\Users\\tester\\.claude\\agents\\time-dev\\techlead.md',
      'C:\\Users\\tester\\.claude\\time-dev-falso\\x.md',
      'C:\\Users\\tester\\.claude\\time-dev\\..\\settings.json',
      'C:\\Users\\tester\\.claude.json',
    ]) {
      expect(covered(file), file).toBe(false);
    }
  });

  it('follows CLAUDE_CONFIG_DIR', () => {
    expect(buildTeamReadRules({ ...ENV, CLAUDE_CONFIG_DIR: 'D:\\cfg\\.claude' })).toEqual([
      'Read(//d/cfg/.claude/time-dev/**)',
      'Read(//d/cfg/.claude/skills/**)',
    ]);
  });

  it('adds no rule when the folder cannot be named literally', () => {
    expect(buildTeamReadRules({})).toEqual([]);
    expect(buildTeamReadRules({ USERPROFILE: 'C:\\Users\\Ana, Bia' })).toEqual([]);
    expect(buildTeamReadRules({ USERPROFILE: 'C:\\Users\\Ana (Trabalho)' })).toEqual([]);
  });

  it('keeps a profile with spaces and accents (the CLI keeps spaces inside the parentheses)', () => {
    expect(buildTeamReadRules({ USERPROFILE: 'C:\\Users\\João Silva' })).toEqual([
      'Read(//c/Users/João Silva/.claude/time-dev/**)',
      'Read(//c/Users/João Silva/.claude/skills/**)',
    ]);
  });
});

describe('buildReadSessionRule ("aprovar para a sessão" of a read)', () => {
  const FILE = 'C:\\Users\\tester\\Projetos\\outro\\README.md';
  const DIR = 'C:\\Users\\tester\\Projetos\\outro';
  const context = { env: ENV, pathKind: kinds({ [FILE]: 'file', [DIR]: 'directory' }) };

  it('Read of a file: the exact file, reading only', () => {
    expect(buildReadSessionRule('Read', { file_path: FILE }, context)).toEqual({
      rule: { toolName: 'Read', ruleContent: '//c/Users/tester/Projetos/outro/README.md' },
      scope: 'read_file',
      target: FILE,
    });
  });

  it('normalises the path it was given (slashes, dot segments)', () => {
    expect(
      buildReadSessionRule(
        'Read',
        { file_path: 'C:/Users/tester/Projetos/x/../outro/README.md' },
        context,
      )?.rule,
    ).toEqual({ toolName: 'Read', ruleContent: '//c/Users/tester/Projetos/outro/README.md' });
  });

  it('Glob and Grep on a folder: that folder; Grep on a file: the file', () => {
    expect(buildReadSessionRule('Glob', { pattern: '**/*.md', path: DIR }, context)).toEqual({
      rule: { toolName: 'Read', ruleContent: '//c/Users/tester/Projetos/outro/**' },
      scope: 'read_folder',
      target: DIR,
    });
    expect(buildReadSessionRule('Grep', { pattern: 'x', path: `${DIR}\\` }, context)?.scope).toBe(
      'read_folder',
    );
    expect(buildReadSessionRule('Grep', { pattern: 'x', path: FILE }, context)).toEqual({
      rule: { toolName: 'Read', ruleContent: '//c/Users/tester/Projetos/outro/README.md' },
      scope: 'read_file',
      target: FILE,
    });
  });

  it.each([
    ['Read of a folder (a "file" rule would cover all of it)', 'Read', { file_path: DIR }],
    ['Glob on a file', 'Glob', { pattern: '*', path: FILE }],
    ['Glob without path (the session folder)', 'Glob', { pattern: '**/*.md' }],
    ['Grep without path', 'Grep', { pattern: 'x' }],
    ['a missing file', 'Read', { file_path: 'C:\\Users\\tester\\Projetos\\nada.md' }],
    ['a relative path', 'Read', { file_path: 'README.md' }],
    ['a UNC path', 'Read', { file_path: '\\\\server\\share\\README.md' }],
    ['a path with a glob', 'Read', { file_path: 'C:\\Users\\tester\\*.md' }],
    ['a write', 'Write', { file_path: FILE, content: 'x' }],
    ['an edit', 'Edit', { file_path: FILE, old_string: 'a', new_string: 'b' }],
    ['a path that is not a string', 'Read', { file_path: 1 }],
  ])('none for %s', (_label, tool, input) => {
    expect(buildReadSessionRule(tool, input, context)).toBeUndefined();
  });

  it('none for a link, a device or a probe that throws', () => {
    for (const kind of ['other', 'missing'] as const) {
      expect(
        buildReadSessionRule('Read', { file_path: FILE }, { env: ENV, pathKind: () => kind }),
      ).toBeUndefined();
    }
    const throwing = () => {
      throw new Error('EACCES');
    };
    expect(
      buildReadSessionRule('Read', { file_path: FILE }, { env: ENV, pathKind: throwing }),
    ).toBeUndefined();
  });

  it.each([
    ['settings.json', 'Read', 'C:\\Users\\tester\\.claude\\settings.json', 'file'],
    ['the credentials', 'Read', 'C:\\Users\\tester\\.claude\\.credentials.json', 'file'],
    ['a transcript', 'Read', 'C:\\Users\\tester\\.claude\\projects\\p\\s.jsonl', 'file'],
    ['agents', 'Read', 'C:\\Users\\tester\\.claude\\agents\\time-dev\\techlead.md', 'file'],
    ['the config folder', 'Glob', 'C:\\Users\\tester\\.claude', 'directory'],
    ['the config folder in other case', 'Glob', 'c:\\USERS\\tester\\.CLAUDE', 'directory'],
    ['~/.claude.json', 'Read', 'C:\\Users\\tester\\.claude.json', 'file'],
    ['the app data (ctl.key)', 'Read', 'C:\\Users\\tester\\AppData\\Local\\Escritorio\\ctl.key', 'file'],
    ['a roaming profile file', 'Read', 'C:\\Users\\tester\\AppData\\Roaming\\x\\token.json', 'file'],
    ['the AppData folder', 'Glob', 'C:\\Users\\tester\\AppData', 'directory'],
    ['the user profile', 'Glob', 'C:\\Users\\tester', 'directory'],
    ['a folder above the profile', 'Grep', 'C:\\Users', 'directory'],
    ['a drive root', 'Glob', 'C:\\', 'directory'],
  ])('none for %s', (_label, tool, target, kind) => {
    const field = tool === 'Read' ? 'file_path' : 'path';
    expect(
      buildReadSessionRule(tool, { [field]: target }, { env: ENV, pathKind: () => kind as PathKind }),
    ).toBeUndefined();
  });

  it('none for the configuration of CLAUDE_CONFIG_DIR and for AppData moved elsewhere', () => {
    const env = { ...ENV, CLAUDE_CONFIG_DIR: 'D:\\cfg\\.claude', LOCALAPPDATA: 'E:\\local' };
    const file = () => 'file' as const;
    for (const target of ['D:\\cfg\\.claude\\settings.json', 'E:\\local\\Escritorio\\ctl.key']) {
      expect(
        buildReadSessionRule('Read', { file_path: target }, { env, pathKind: file }),
        target,
      ).toBeUndefined();
    }
    expect(
      buildReadSessionRule('Glob', { path: 'D:\\cfg' }, { env, pathKind: () => 'directory' }),
    ).toBeUndefined();
  });

  it('a file of the team folders may get a rule (it is readable anyway)', () => {
    const target = 'C:\\Users\\tester\\.claude\\time-dev\\PROTOCOLO.md';
    expect(
      buildReadSessionRule('Read', { file_path: target }, { env: ENV, pathKind: () => 'file' })
        ?.scope,
    ).toBe('read_file');
  });

  it('offers nothing without the user profile (cannot judge the place)', () => {
    expect(
      buildReadSessionRule('Read', { file_path: FILE }, { env: {}, pathKind: () => 'file' }),
    ).toBeUndefined();
  });
});

describe('readRuleCovers', () => {
  it('matches the path and what is below it, with the case kept except the drive letter', () => {
    expect(readRuleCovers('//c/a/b/**', 'C:\\a\\b')).toBe(true);
    expect(readRuleCovers('//c/a/b/**', 'c:\\a\\b\\c\\d.md')).toBe(true);
    expect(readRuleCovers('//c/a/b', 'C:\\a\\b\\c.md')).toBe(true);
    expect(readRuleCovers('//c/a/b', 'C:\\a\\bc')).toBe(false);
    expect(readRuleCovers('//c/a/b', 'C:\\A\\b')).toBe(false);
    expect(readRuleCovers('//c/a/b', 'D:\\a\\b')).toBe(false);
    expect(readRuleCovers('//c/a/b', 'C:\\a\\b\\..\\x')).toBe(false);
    expect(readRuleCovers('//c/a/b', 'b')).toBe(false);
  });

  it('reads the content of an allowedTools entry', () => {
    expect(readRuleContentOf('Read(//c/a/**)')).toBe('//c/a/**');
    expect(readRuleContentOf('Read')).toBeUndefined();
    expect(readRuleContentOf('Bash(ls)')).toBeUndefined();
  });
});

describe('probePathKind (on a temporary folder)', () => {
  let root = '';
  beforeAll(() => {
    // The long spelling (TEMP may hold an 8.3 alias, which the probe would rightly call "other").
    root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'read-rules-')));
    mkdirSync(path.join(root, 'pasta'));
    writeFileSync(path.join(root, 'pasta', 'a.md'), 'a');
    symlinkSync(path.join(root, 'pasta'), path.join(root, 'juncao'), 'junction');
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('tells a file, a folder and a missing path apart', () => {
    expect(probePathKind(path.join(root, 'pasta', 'a.md'))).toBe('file');
    expect(probePathKind(path.join(root, 'pasta'))).toBe('directory');
    expect(probePathKind(path.join(root, 'nada.md'))).toBe('missing');
  });

  it('a junction, or a file reached through one, is "other" (the CLI checks the resolved spelling)', () => {
    expect(probePathKind(path.join(root, 'juncao'))).toBe('other');
    expect(probePathKind(path.join(root, 'juncao', 'a.md'))).toBe('other');
  });
});
