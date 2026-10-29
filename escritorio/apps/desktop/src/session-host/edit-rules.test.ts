// USO-05: "Aprovar para esta sessão" of Write/Edit = `Edit(<pasta da sessão>/**)`, only for a file strictly inside the
// session folder, never in a place the CLI keeps asking for, never for a folder of the configuration or of AppData.
import { describe, expect, it } from 'vitest';

import {
  buildEditSessionRule,
  EDIT_RULE_TOOL,
  editRuleCovers,
  HOST_GUARDED_FILES,
  isSensitiveRelative,
  SENSITIVE_DIRECTORIES,
  SENSITIVE_FILES,
} from './edit-rules.ts';

const ENV = {
  USERPROFILE: 'C:\\Users\\tester',
  APPDATA: 'C:\\Users\\tester\\AppData\\Roaming',
  LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local',
};
const PROJECT = 'C:\\Users\\tester\\abajur-qa-teste';
const CONTEXT = { env: ENV, projectDir: PROJECT };
const RULE = {
  rule: { toolName: 'Edit', ruleContent: '//c/Users/tester/abajur-qa-teste/**' },
  scope: 'edit_folder',
  target: PROJECT,
};

describe('buildEditSessionRule', () => {
  it.each([
    ['Write', { file_path: `${PROJECT}\\ola.txt`, content: 'Olá, Abajur' }],
    ['Edit', { file_path: `${PROJECT}\\src\\app.ts`, old_string: 'a', new_string: 'b' }],
    ['MultiEdit', { file_path: `${PROJECT}\\docs\\README.md`, edits: [] }],
    ['NotebookEdit', { notebook_path: `${PROJECT}\\analise.ipynb`, new_source: 'x' }],
    // Another case of the same folder (Windows): the rule names the folder as the session knows it.
    ['Write', { file_path: 'c:\\users\\tester\\ABAJUR-QA-TESTE\\b.txt', content: 'x' }],
    // Forward slashes.
    ['Write', { file_path: 'C:/Users/tester/abajur-qa-teste/c.txt', content: 'x' }],
  ] as const)('%s inside the folder -> one rule for the whole folder', (tool, input) => {
    expect(buildEditSessionRule(tool, input, CONTEXT)).toEqual(RULE);
  });

  it.each([
    ['outside the folder', `C:\\Users\\tester\\outro\\x.txt`],
    ['a sibling with the same prefix', `C:\\Users\\tester\\abajur-qa-teste2\\x.txt`],
    ['the folder itself', PROJECT],
    ['above, through ..', `${PROJECT}\\..\\x.txt`],
    ['relative', 'ola.txt'],
    ['UNC', '\\\\servidor\\c$\\x.txt'],
    ['alternate data stream', `${PROJECT}\\ola.txt:segredo`],
    ['8.3 name', `${PROJECT}\\PROGRA~1\\x.txt`],
    ['glob character', `${PROJECT}\\*.txt`],
    ['rule parenthesis', `${PROJECT}\\a(b).txt`],
    ['comma', `${PROJECT}\\a,b.txt`],
    ['.git', `${PROJECT}\\.git\\hooks\\pre-commit`],
    ['.claude settings', `${PROJECT}\\.claude\\settings.json`],
    ['.claude agents', `${PROJECT}\\.claude\\agents\\x.md`],
    ['.vscode', `${PROJECT}\\.vscode\\tasks.json`],
    ['.idea', `${PROJECT}\\.idea\\workspace.xml`],
    ['.husky', `${PROJECT}\\.husky\\pre-commit`],
    ['.config/git', `${PROJECT}\\.config\\git\\config`],
    ['.mcp.json', `${PROJECT}\\.mcp.json`],
    ['.npmrc', `${PROJECT}\\.npmrc`],
    ['.envrc', `${PROJECT}\\sub\\.envrc`],
    ['.gitconfig upper case', `${PROJECT}\\.GITCONFIG`],
    ['.bashrc', `${PROJECT}\\.bashrc`],
    ['.pre-commit-config.yaml', `${PROJECT}\\.pre-commit-config.yaml`],
    // SEC-071 (USO-05-CORR-2): the git files. `.gitattributes` is guarded by the host only (the CLI does not protect it);
    // `.git/**`, `.gitconfig` and `.gitmodules` are in the CLI lists.
    ['.gitattributes', `${PROJECT}\\.gitattributes`],
    ['.gitattributes in a subfolder', `${PROJECT}\\src\\.gitattributes`],
    ['.gitattributes upper case', `${PROJECT}\\.GitAttributes`],
    ['.gitmodules', `${PROJECT}\\.gitmodules`],
    ['.gitconfig', `${PROJECT}\\.gitconfig`],
    ['.git/config', `${PROJECT}\\.git\\config`],
    ['.git/info/attributes', `${PROJECT}\\.git\\info\\attributes`],
  ])('no rule: %s', (_name, file) => {
    expect(
      buildEditSessionRule('Write', { file_path: file, content: 'x' }, CONTEXT),
    ).toBeUndefined();
  });

  it('no rule for a tool that does not write, or without a path', () => {
    expect(
      buildEditSessionRule('Read', { file_path: `${PROJECT}\\x.txt` }, CONTEXT),
    ).toBeUndefined();
    expect(buildEditSessionRule('Bash', { command: 'x' }, CONTEXT)).toBeUndefined();
    expect(buildEditSessionRule('Write', { content: 'x' }, CONTEXT)).toBeUndefined();
    expect(buildEditSessionRule('Write', { file_path: 7, content: 'x' }, CONTEXT)).toBeUndefined();
  });

  it.each([
    ['the user profile', 'C:\\Users\\tester'],
    ['a folder above the profile', 'C:\\Users'],
    ['a drive root', 'C:\\'],
    ['the Claude configuration', 'C:\\Users\\tester\\.claude'],
    ['inside the Claude configuration', 'C:\\Users\\tester\\.claude\\projetos'],
    ['AppData', 'C:\\Users\\tester\\AppData'],
    ['inside LOCALAPPDATA', 'C:\\Users\\tester\\AppData\\Local\\Escritorio'],
    ['inside APPDATA', 'C:\\Users\\tester\\AppData\\Roaming\\x'],
    ['a folder inside .git', 'C:\\Users\\tester\\repo\\.git\\sub'],
    ['a folder with a parenthesis', 'C:\\Users\\tester\\Pasta (antiga)'],
  ])('no rule when the session folder is %s', (_name, folder) => {
    const file = `${folder.replace(/\\$/, '')}\\ola.txt`;
    expect(
      buildEditSessionRule(
        'Write',
        { file_path: file, content: 'x' },
        { env: ENV, projectDir: folder },
      ),
    ).toBeUndefined();
  });

  it('no rule when CLAUDE_CONFIG_DIR is inside the session folder, or without a user profile', () => {
    const env = { ...ENV, CLAUDE_CONFIG_DIR: `${PROJECT}\\config-claude` };
    expect(
      buildEditSessionRule(
        'Write',
        { file_path: `${PROJECT}\\x.txt`, content: 'x' },
        { env, projectDir: PROJECT },
      ),
    ).toBeUndefined();
    expect(
      buildEditSessionRule(
        'Write',
        { file_path: `${PROJECT}\\x.txt`, content: 'x' },
        { env: {}, projectDir: PROJECT },
      ),
    ).toBeUndefined();
  });

  it('a folder with spaces and accents works', () => {
    const folder = 'C:\\Users\\tester\\Projeto da Ana Ç';
    expect(
      buildEditSessionRule(
        'Write',
        { file_path: `${folder}\\Briefing da Ana.md`, content: 'x' },
        { env: ENV, projectDir: folder },
      ),
    ).toEqual({
      rule: { toolName: EDIT_RULE_TOOL, ruleContent: '//c/Users/tester/Projeto da Ana Ç/**' },
      scope: 'edit_folder',
      target: folder,
    });
  });
});

describe('the CLI lists', () => {
  it('mirror the safety check of the bundled CLI 2.1.310', () => {
    expect(SENSITIVE_DIRECTORIES).toEqual([
      '.git',
      '.vscode',
      '.idea',
      '.claude',
      '.husky',
      '.cargo',
      '.devcontainer',
      '.yarn',
      '.mvn',
    ]);
    expect(SENSITIVE_FILES).toContain('.mcp.json');
    expect(SENSITIVE_FILES).toContain('.gitconfig');
    expect(SENSITIVE_FILES).toHaveLength(37);
    expect(isSensitiveRelative(['src', 'a.ts'])).toBe(false);
    expect(isSensitiveRelative(['.config', 'git', 'x'])).toBe(true);
    // The host-only guard (SEC-071) is NOT a CLI list: `.gitattributes` is not in the CLI's safety check.
    expect(HOST_GUARDED_FILES).toEqual(['.gitattributes']);
    expect(SENSITIVE_FILES).not.toContain('.gitattributes');
    expect(isSensitiveRelative(['.gitattributes'])).toBe(false);
  });
});

describe('editRuleCovers (the scripted SDK)', () => {
  const content = '//c/Users/tester/abajur-qa-teste/**';
  it('covers what is below the folder with the same case, never the sensitive places', () => {
    expect(editRuleCovers(content, `${PROJECT}\\ola2.txt`)).toBe(true);
    expect(editRuleCovers(content, `${PROJECT}\\src\\a.ts`)).toBe(true);
    expect(editRuleCovers(content, 'C:\\Users\\tester\\outro\\x.txt')).toBe(false);
    expect(editRuleCovers(content, `${PROJECT}\\.git\\config`)).toBe(false);
    expect(editRuleCovers(content, `${PROJECT}\\.mcp.json`)).toBe(false);
    expect(editRuleCovers(content, 'c:\\users\\tester\\abajur-qa-teste\\x.txt')).toBe(false);
    expect(editRuleCovers('//c/Users/tester/abajur-qa-teste/x.txt', `${PROJECT}\\x.txt`)).toBe(
      false,
    );
  });

  it('models the real CLI for the host-only guard: once granted, the folder rule covers .gitattributes', () => {
    // The host never OFFERS the rule from a `.gitattributes` write (SEC-071), but the CLI does not protect the name, so
    // a rule granted from another file covers it (CLI 2.1.310). The model must not hide that (see the report).
    expect(editRuleCovers(content, `${PROJECT}\\.gitattributes`)).toBe(true);
    expect(editRuleCovers(content, `${PROJECT}\\.gitmodules`)).toBe(false);
    expect(editRuleCovers(content, `${PROJECT}\\.gitconfig`)).toBe(false);
  });
});
