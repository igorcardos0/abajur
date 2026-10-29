// The rule of "Aprovar para esta sessão" in words (hosted-perms, 2026-10-28): what the card says the rule lets the agents
// do. The exact rule is the main's (its Windows dialog shows it); these words only have to be right and readable.
import { describe, expect, it } from 'vitest';

import { t } from '@/lib/i18n';

import type { PendingInteraction } from './interaction-model';
import {
  displayPath,
  folderOf,
  readableRule,
  sessionRuleOf,
  type OfferedSessionRule,
} from './session-rule';

type Case = readonly [OfferedSessionRule, string];

describe('readableRule: contract v1.4, the words come from `scope` and `target`', () => {
  const CASES: readonly Case[] = [
    [
      {
        toolName: 'Read',
        ruleContent: '//c/Users/voce/.claude/time-dev/**',
        scope: 'read_folder',
        target: 'C:\\Users\\voce\\.claude\\time-dev',
      },
      'ler arquivos em C:\\Users\\voce\\.claude\\time-dev e nas subpastas (só leitura)',
    ],
    [
      {
        toolName: 'Read',
        ruleContent: '//c/Users/voce/notas/plano.md',
        scope: 'read_file',
        target: 'C:\\Users\\voce\\notas\\plano.md',
      },
      'ler o arquivo C:\\Users\\voce\\notas\\plano.md (só leitura)',
    ],
    [
      { toolName: 'Bash', ruleContent: 'npm run build', scope: 'command', target: 'npm run build' },
      'rodar o comando npm run build',
    ],
    [
      {
        toolName: 'WebFetch',
        ruleContent: 'domain:example.com',
        scope: 'domain',
        target: 'example.com',
      },
      'abrir páginas de example.com',
    ],
    // `target` left out by the host: the same words from `ruleContent`
    [
      { toolName: 'Read', ruleContent: '//c/Users/voce/notas/plano.md', scope: 'read_file' },
      'ler o arquivo C:\\Users\\voce\\notas\\plano.md (só leitura)',
    ],
    [
      { toolName: 'Read', ruleContent: '//d/obras/**', scope: 'read_folder' },
      'ler arquivos em D:\\obras e nas subpastas (só leitura)',
    ],
    [
      { toolName: 'PowerShell', ruleContent: 'Get-Date', scope: 'command' },
      'rodar o comando Get-Date',
    ],
    [
      { toolName: 'WebFetch', ruleContent: 'domain:docs.dev', scope: 'domain' },
      'abrir páginas de docs.dev',
    ],
    // a scope this app does not know yet (a later producer): worked out from the tool and the content, as in v1.3
    [
      {
        toolName: 'Edit',
        ruleContent: 'src/app/**',
        scope: 'edit_folder',
        target: 'src/app',
      } as unknown as OfferedSessionRule,
      'editar arquivos em src/app e nas subpastas',
    ],
    // markup in the target is text, never formatting (pedido hosted-session-approve)
    [
      {
        toolName: 'Read',
        ruleContent: '//c/x/**',
        scope: 'read_folder',
        target: 'C:\\x\\<b>negrito</b> **forte** `code`',
      },
      'ler arquivos em C:\\x\\<b>negrito</b> **forte** `code` e nas subpastas (só leitura)',
    ],
    // a masked secret in the target stays masked
    [
      {
        toolName: 'Bash',
        scope: 'command',
        target: 'curl -H [REDACTED:api_key] x.dev',
        ruleContent: 'curl',
      },
      'rodar o comando curl -H [REDACTED:api_key] x.dev',
    ],
  ];
  it.each(CASES)('%j -> %s', (rule, words) => {
    expect(readableRule(rule)).toBe(words);
  });
});

describe('readableRule: v1.3 (no `scope`), worked out from the tool and the rule content', () => {
  it.each([
    // the example of the user: a read of the team folder
    [
      { toolName: 'Read', ruleContent: '~/.claude/time-dev/**' },
      'ler arquivos em ~/.claude/time-dev e nas subpastas (só leitura)',
    ],
    // the Windows form of the CLI (`//c/...`), as the host writes read rules
    [
      { toolName: 'Read', ruleContent: '//c/Users/voce/.claude/time-dev/**' },
      'ler arquivos em C:\\Users\\voce\\.claude\\time-dev e nas subpastas (só leitura)',
    ],
    [
      { toolName: 'Read', ruleContent: '//c/Users/voce/notas/plano.md' },
      'ler C:\\Users\\voce\\notas\\plano.md (só leitura)',
    ],
    [{ toolName: 'Read' }, 'ler qualquer arquivo (só leitura)'],
    [{ toolName: 'Glob', ruleContent: 'src/**' }, 'procurar arquivos em src e nas subpastas'],
    [{ toolName: 'Grep' }, 'procurar em qualquer pasta'],
    [{ toolName: 'Edit', ruleContent: 'src/app/**' }, 'editar arquivos em src/app e nas subpastas'],
    [{ toolName: 'Edit', ruleContent: 'src/app/page.tsx' }, 'editar src/app/page.tsx'],
    [{ toolName: 'Edit' }, 'editar qualquer arquivo'],
    [
      { toolName: 'Write', ruleContent: 'docs/**' },
      'criar ou substituir arquivos em docs e nas subpastas',
    ],
    // `x/*` is only the files right inside `x`: shown as written, never as the whole folder
    [{ toolName: 'Write', ruleContent: 'docs/*' }, 'criar ou substituir docs/*'],
    [{ toolName: 'Write' }, 'criar ou substituir qualquer arquivo'],
    // commands: the exact one the host builds, and the prefix forms of Claude Code
    [{ toolName: 'Bash', ruleContent: 'npm run build' }, 'rodar o comando npm run build'],
    [{ toolName: 'Bash', ruleContent: 'pnpm add:*' }, 'rodar comandos que começam com pnpm add'],
    [
      { toolName: 'PowerShell', ruleContent: 'Get-ChildItem *' },
      'rodar comandos que começam com Get-ChildItem',
    ],
    [{ toolName: 'Bash' }, 'rodar qualquer comando'],
    [{ toolName: 'Bash', ruleContent: 'git * --force' }, 'usar Bash(git * --force)'],
    [{ toolName: 'WebFetch', ruleContent: 'domain:example.com' }, 'abrir páginas de example.com'],
    [{ toolName: 'WebFetch' }, 'abrir qualquer página'],
    [{ toolName: 'WebSearch' }, 'pesquisar na web'],
    [{ toolName: 'mcp__github__create_issue' }, 'usar create_issue do conector github'],
    [{ toolName: 'mcp__my_server__list' }, 'usar list do conector my_server'],
    [{ toolName: 'mcp__github' }, 'usar o conector github'],
    [
      { toolName: 'NotebookRead', ruleContent: 'nb/**' },
      'ler arquivos em nb e nas subpastas (só leitura)',
    ],
    [{ toolName: 'TodoWrite' }, 'usar o TodoWrite'],
    [{ toolName: 'Task', ruleContent: 'lead-qa' }, 'usar Task(lead-qa)'],
  ])('%j -> %s', (rule, words) => {
    expect(readableRule(rule)).toBe(words);
  });

  it('the agent-controlled pieces are made safe: one line, escapes visible, bounded', () => {
    const words = readableRule({ toolName: 'Bash', ruleContent: 'echo ok\u202Egnp.exe\nrm -rf x' });
    expect(words).not.toContain('\n');
    expect(words).not.toContain('\u202E');
    expect(words).toContain('⟨U+202E⟩');
    const long = readableRule({ toolName: 'Read', ruleContent: `${'pasta/'.repeat(60)}**` });
    const tail = ' e nas subpastas (só leitura)';
    expect(long.length).toBeLessThanOrEqual('ler arquivos em '.length + 100 + tail.length);
    // Cut in the middle: the start and the END of the path (where the name is) stay.
    expect(long).toContain('…');
    expect(long.endsWith(`pasta/${tail}`) || long.endsWith(`pasta${tail}`)).toBe(true);
    const name = readableRule({
      toolName: 'Read',
      ruleContent: `//c/${'pasta/'.repeat(40)}relatorio-final.md`,
    });
    expect(name).toContain('relatorio-final.md');
    expect(name).toContain('…');
  });

  it('fits the sentence of the card and the line of the answered card', () => {
    const regra = readableRule({ toolName: 'Read', ruleContent: '~/.claude/time-dev/**' });
    expect(t('console.permission.session-rule', { regra })).toBe(
      'Aprovar para esta sessão permite ler arquivos em ~/.claude/time-dev e nas subpastas (só leitura) sem perguntar de novo, até a sessão terminar.',
    );
  });
});

describe('folderOf and displayPath', () => {
  it.each([
    ['a/b/**', 'a/b'],
    ['a/b/**/*', 'a/b'],
    ['a/b/*', null],
    ['a/b/', 'a/b'],
    ['C:\\a\\b\\**', 'C:\\a\\b'],
    ['a/b', null],
    ['a/*/b/**', null],
    ['**/*.env', null],
  ])('folderOf(%s) = %s', (pattern, folder) => {
    expect(folderOf(pattern)).toBe(folder);
  });

  it.each([
    ['//c/Users/voce/x', 'C:\\Users\\voce\\x'],
    ['//d', 'D:\\'],
    ['//server/share/x', '//server/share/x'],
    ['~/.claude', '~/.claude'],
    ['src/app', 'src/app'],
  ])('displayPath(%s) = %s', (rulePath, shown) => {
    expect(displayPath(rulePath)).toBe(shown);
  });
});

describe('sessionRuleOf', () => {
  const base = {
    requestId: '0199f3a0-0000-7000-8000-000000000001',
    toolUseId: 'toolu_01rule',
    sessionId: '0199f3a0-0000-7000-8000-0000000000aa',
    agentId: null,
    kind: 'permission',
    toolName: 'Read',
    input: { file_path: 'C:\\Users\\voce\\notas\\plano.md' },
    inputSha256: 'a'.repeat(64),
    createdAt: '2026-10-28T19:00:00.000Z',
    expiresAt: '2026-10-28T19:30:00.000Z',
  } satisfies PendingInteraction;

  it('no rule from the host: null (the card offers only "Aprovar só desta vez" and "Negar")', () => {
    expect(sessionRuleOf(base)).toBeNull();
  });

  it('a rule: the words for the card and the exact rule of the dialog', () => {
    expect(
      sessionRuleOf({
        ...base,
        sessionRule: { toolName: 'Read', ruleContent: '//c/Users/voce/notas/**' },
      }),
    ).toEqual({
      readable: 'ler arquivos em C:\\Users\\voce\\notas e nas subpastas (só leitura)',
      exact: 'Read(//c/Users/voce/notas/**)',
    });
  });

  it('a v1.4 rule: the words of its scope and target', () => {
    const sessionRule: OfferedSessionRule = {
      toolName: 'Read',
      ruleContent: '//c/Users/voce/notas/plano.md',
      scope: 'read_file',
      target: 'C:\\Users\\voce\\notas\\plano.md',
    };
    expect(sessionRuleOf({ ...base, sessionRule })).toEqual({
      readable: 'ler o arquivo C:\\Users\\voce\\notas\\plano.md (só leitura)',
      exact: 'Read(//c/Users/voce/notas/plano.md)',
    });
  });
});
