// USO-05 with the security decision of 2026-10-28: the prefix rule only for read-only programs called with no option;
// the exact command for every other simple command; nothing for a compound command or a dangerous program. One
// negative test per vector the review named (argument injection into a prefix: `git` with pager/`--output=`/drivers,
// programs that run code of the project, test runners, `rg --pre`, `sort -o`...).
import { describe, expect, it } from 'vitest';

import {
  buildCommandSessionRule,
  commandRuleCovers,
  DANGEROUS_PROGRAMS,
  READ_ONLY_PROGRAMS,
  splitWords,
} from './command-rules.ts';

const prefix = (toolName: 'Bash' | 'PowerShell', word: string) => ({
  rule: { toolName, ruleContent: `${word}:*` },
  scope: 'command_prefix',
  target: word,
});
const exact = (toolName: 'Bash' | 'PowerShell', command: string) => ({
  rule: { toolName, ruleContent: command },
  scope: 'command',
  target: command,
});

describe('prefix: read-only program, no option', () => {
  it.each([
    ['Bash', 'wc ola.txt', 'wc'],
    ['Bash', 'od ola.txt', 'od'],
    ['Bash', 'cmp ola.txt ola2.txt', 'cmp'],
    ['Bash', 'cat "C:/Users/igord/abajur-qa-teste/ola.txt"', 'cat'],
    ['Bash', 'ls', 'ls'],
    ['Bash', 'head notas.md', 'head'],
    ['Bash', 'grep TODO src/app.ts', 'grep'],
    ['PowerShell', 'Test-Path "C:\\Users\\igord\\abajur-qa-teste\\ola.txt"', 'Test-Path'],
    ['PowerShell', 'Get-ChildItem C:\\Users\\igord\\abajur-qa-teste', 'Get-ChildItem'],
    ['PowerShell', 'Get-Content .\\ola.txt', 'Get-Content'],
    // An alias of an allowlisted cmdlet keeps its own spelling in the rule (the CLI folds aliases when it matches).
    ['PowerShell', 'gci .', 'gci'],
  ] as const)('%s %s -> %s:*', (tool, command, word) => {
    expect(buildCommandSessionRule(tool, command)).toEqual(prefix(tool, word));
  });
});

describe('exact command: any option, or a program that is not read-only', () => {
  it.each([
    // An option anywhere after an allowlisted program.
    ['Bash', 'ls -la'],
    ['Bash', 'wc --files0-from=lista.txt'],
    ['Bash', 'grep -r TODO .'],
    ['Bash', 'tail -n 5 log.txt'],
    ['PowerShell', 'Get-ChildItem -Force'],
    ['PowerShell', 'Get-Content ola.txt -Raw'],
    ['PowerShell', 'Select-String -Path *.md -Pattern x'.replace('*', 'a')],
    // git: pager, --output=, external diff/textconv drivers -> never a prefix, whatever the subcommand.
    ['Bash', 'git status'],
    ['Bash', 'git log'],
    ['Bash', 'git diff'],
    ['Bash', 'git show HEAD'],
    ['Bash', 'git grep TODO'],
    ['Bash', 'git log --output=C:/Users/igord/.bashrc'],
    ['Bash', 'git diff --ext-diff'],
    ['Bash', 'git grep --open-files-in-pager=calc.exe x'],
    ['Bash', 'git show --textconv HEAD:x'],
    ['Bash', 'git -c core.pager=calc.exe log'],
    // Programs that run code of the project (scripts, tests, builds): only the exact command.
    ['Bash', 'npm run test'],
    ['Bash', 'npm test'],
    ['Bash', 'pnpm test'],
    ['Bash', 'pnpm --filter @escritorio/desktop test'],
    ['Bash', 'yarn lint'],
    ['Bash', 'cargo run'],
    ['Bash', 'cargo test'],
    ['Bash', 'go run .'],
    ['Bash', 'go test ./...'.replace('...', 'pkg')],
    ['Bash', 'make'],
    ['Bash', 'make test'],
    ['Bash', 'pytest'],
    ['Bash', 'vitest run'],
    ['Bash', 'jest'],
    ['Bash', 'dotnet test'],
    ['Bash', 'tsc --noEmit'],
    // Read tools that are NOT on the list (an option runs a program or writes a file).
    ['Bash', 'rg TODO'],
    ['Bash', 'rg --pre calc.exe TODO'],
    ['Bash', 'sort nomes.txt'],
    ['Bash', 'sort -o saida.txt nomes.txt'],
    ['Bash', 'uniq a.txt b.txt'],
    ['Bash', 'xxd a.bin b.txt'],
    ['Bash', 'tree -o saida.txt'],
    ['Bash', 'file -C -m magic'],
    ['Bash', 'date'],
    // `echo` would be the writer of a later `> arquivo`: exact only.
    ['Bash', 'echo oi'],
    ['PowerShell', 'Write-Output oi'],
  ] as const)('%s %s', (tool, command) => {
    expect(buildCommandSessionRule(tool, command)).toEqual(exact(tool, command));
  });
});

describe('no rule at all', () => {
  it.each([
    // Compound commands and shell metacharacters.
    ['Bash', 'wc ola.txt && rm -rf ~'],
    ['Bash', 'wc ola.txt; rm -rf ~'],
    ['Bash', 'cat a | sh'],
    ['Bash', 'cat a > b'],
    ['Bash', 'cat a >> ~/.bashrc'],
    ['Bash', 'cat < /etc/passwd'],
    ['Bash', 'wc $(rm -rf ~)'],
    ['Bash', 'wc `rm -rf ~`'],
    ['Bash', 'wc ${HOME}'],
    ['Bash', 'ls *.md'],
    ['Bash', 'ls a?'],
    ['Bash', 'ls [ab]'],
    ['Bash', 'ls {a,b}'],
    ['Bash', 'ls !x'],
    ['Bash', 'wc ola.txt # comentário'],
    ['Bash', 'wc ola.txt &'],
    ['Bash', 'wc ola.txt\nrm -rf ~'],
    ['Bash', 'wc ola.txt\r\nrm -rf ~'],
    ['Bash', 'cat "aberto'],
    ['Bash', "cat 'aberto"],
    ['Bash', 'cat termina\\'],
    ['PowerShell', 'Get-Content a | Set-Content b'],
    ['PowerShell', 'Get-ChildItem; Remove-Item x'],
    ['PowerShell', 'Get-ChildItem @args'],
    ['PowerShell', 'Get-Content $env:USERPROFILE\\x'],
    ['PowerShell', 'Get-ChildItem \u2013Recurse'],
    ['PowerShell', 'Get-Content \u201Ca;b\u201D'],
    ['PowerShell', '& calc.exe'],
    ['PowerShell', '. .\\script.ps1'],
    // Invisible and bidi characters.
    ['Bash', 'wc ola\u202E.txt'],
    ['Bash', 'wc ola\u200B.txt'],
    ['Bash', 'wc ola\u2028.txt'],
    // Dangerous programs, also as PowerShell aliases and with an .exe suffix.
    ['Bash', 'rm -rf dist'],
    ['Bash', 'rm arquivo.txt'],
    ['Bash', 'del x'],
    ['Bash', 'format C:'],
    ['Bash', 'curl https://exemplo.com'],
    ['Bash', 'curl.exe https://exemplo.com'],
    ['Bash', 'wget https://exemplo.com'],
    ['Bash', 'powershell -enc ZQBjAGgAbwA='],
    ['Bash', 'pwsh -c x'],
    ['Bash', 'bash -c x'],
    ['Bash', 'cmd /c x'],
    ['Bash', 'node -e x'],
    ['Bash', 'python script.py'],
    ['Bash', 'npx qualquer-coisa'],
    ['Bash', 'sed -i s/a/b/ x'],
    ['Bash', 'awk x'],
    ['Bash', 'find . -delete'],
    ['Bash', 'xargs rm'],
    ['Bash', 'env X=1 ls'],
    ['Bash', 'sudo ls'],
    ['Bash', 'cp a b'],
    ['Bash', 'mv a b'],
    ['Bash', 'tee saida.txt'],
    ['Bash', 'tar xf a.tar'],
    ['Bash', 'ssh host'],
    ['Bash', 'docker run imagem'],
    ['Bash', 'kubectl apply x'],
    ['PowerShell', 'iex x'],
    ['PowerShell', 'Invoke-Expression x'],
    ['PowerShell', 'Start-Process calc.exe'],
    ['PowerShell', 'saps calc.exe'],
    ['PowerShell', 'Remove-Item x'],
    ['PowerShell', 'ri x'],
    ['PowerShell', 'rm x'],
    ['PowerShell', 'Set-Content x y'],
    ['PowerShell', 'Invoke-WebRequest https://exemplo.com'],
    ['PowerShell', 'iwr https://exemplo.com'],
    ['PowerShell', 'New-Object x'],
    ['PowerShell', 'Add-Type x'],
    // A program called by a path, a quoted program, an assignment.
    ['Bash', './gradlew test'],
    ['Bash', 'C:/tools/x.exe'],
    ['Bash', '"wc" ola.txt'],
    ['Bash', 'A=1 wc ola.txt'],
    // Empty / not a string / too long.
    ['Bash', '   '],
    ['Bash', 'x'.repeat(4_097)],
  ] as const)('%s %j', (tool, command) => {
    expect(buildCommandSessionRule(tool, command)).toBeUndefined();
  });

  it('not a string', () => {
    expect(buildCommandSessionRule('Bash', 1)).toBeUndefined();
    expect(buildCommandSessionRule('Bash', undefined)).toBeUndefined();
  });
});

describe('the lists', () => {
  it('no program is both read-only and dangerous', () => {
    for (const program of READ_ONLY_PROGRAMS)
      expect(DANGEROUS_PROGRAMS.has(program), program).toBe(false);
  });

  it('the read-only list has no program with an exec, pager or output-file option', () => {
    for (const program of [
      'git',
      'rg',
      'sort',
      'uniq',
      'xxd',
      'tree',
      'file',
      'date',
      'find',
      'sed',
      'awk',
      'less',
      'more',
      'echo',
      'write-output',
      'npm',
      'pnpm',
      'yarn',
      'cargo',
      'go',
      'make',
      'pytest',
      'vitest',
    ]) {
      expect(READ_ONLY_PROGRAMS.has(program), program).toBe(false);
    }
  });
});

describe('splitWords', () => {
  it('keeps quoted spaces in one word and marks it as not plain', () => {
    expect(splitWords('cat "a b" c', 'Bash')).toEqual([
      { text: 'cat', plain: true },
      { text: 'a b', plain: false },
      { text: 'c', plain: true },
    ]);
    expect(splitWords("cat 'a b'", 'PowerShell')).toEqual([
      { text: 'cat', plain: true },
      { text: 'a b', plain: false },
    ]);
  });

  it('a Bash backslash escapes; in PowerShell it is part of the path', () => {
    expect(splitWords('cat a\\ b', 'Bash')).toEqual([
      { text: 'cat', plain: true },
      { text: 'a b', plain: false },
    ]);
    expect(splitWords('Get-Content C:\\x\\y.txt', 'PowerShell')).toEqual([
      { text: 'Get-Content', plain: true },
      { text: 'C:\\x\\y.txt', plain: true },
    ]);
  });
});

describe('commandRuleCovers (the scripted SDK)', () => {
  it('a prefix covers the program alone or followed by a space; an exact rule only itself', () => {
    expect(commandRuleCovers('Bash', 'wc:*', 'wc ola2.txt')).toBe(true);
    expect(commandRuleCovers('Bash', 'wc:*', 'wc')).toBe(true);
    expect(commandRuleCovers('Bash', 'wc:*', 'wcx ola.txt')).toBe(false);
    expect(commandRuleCovers('Bash', 'wc:*', 'wc ola.txt && rm -rf ~')).toBe(false);
    expect(commandRuleCovers('Bash', 'npm test', 'npm test')).toBe(true);
    expect(commandRuleCovers('Bash', 'npm test', 'npm test --watch')).toBe(false);
    // PowerShell folds case.
    expect(commandRuleCovers('PowerShell', 'Test-Path:*', 'test-path x')).toBe(true);
  });
});
