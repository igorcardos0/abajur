// USO-05-CORR (2026-10-28, security review): a closed ALLOWLIST, default-deny. "Aprovar para esta sessão" is offered,
// always with the EXACT command (no prefix rules), ONLY for a pure-read program on the allowlist (and `git` only for a
// read-only subcommand without a flag that runs code). Every other command gets only "aprovar só desta vez".
// The review's named breaches (python3.12, pip, ipython, jupyter, uvx, pipx, conda, pre-commit, `git -c core.pager=…`)
// must each give `undefined`; the allowed commands must give the exact rule.
import { describe, expect, it } from 'vitest';

import { buildCommandSessionRule, commandRuleCovers, splitWords } from './command-rules.ts';

const exact = (toolName: 'Bash' | 'PowerShell', command: string) => ({
  rule: { toolName, ruleContent: command },
  scope: 'command',
  target: command,
});

describe('allowlist: a pure-read program gets the exact command', () => {
  it.each([
    // Bash pure readers, with and without options (none can execute a file or write a re-runnable one).
    ['Bash', 'ls'],
    ['Bash', 'ls -la'],
    ['Bash', 'cat "C:/Users/igord/abajur-qa-teste/ola.txt"'],
    ['Bash', 'head notas.md'],
    ['Bash', 'tail -n 5 log.txt'],
    ['Bash', 'wc ola.txt'],
    ['Bash', 'wc --files0-from=lista.txt'],
    ['Bash', 'stat ola.txt'],
    ['Bash', 'pwd'],
    ['Bash', 'echo oi'],
    ['Bash', 'which node'],
    ['Bash', 'file relatorio.bin'],
    ['Bash', 'du -sh .'],
    ['Bash', 'df -h'],
    ['Bash', 'tree -L 2'],
    ['Bash', 'grep -r TODO .'],
    // Bash readers reading a UNC/device path: the EXACT command only, never a prefix — a later call cannot reuse it.
    ['Bash', 'cat //server/share/secret.txt'],
    ['Bash', 'head //./pipe/segredo'],
    // find and rg, without their exec options.
    ['Bash', 'find . -type f'],
    ['Bash', 'find . -name foo.ts'],
    ['Bash', 'rg TODO'],
    ['Bash', 'rg -i TODO src'],
    // git read-only subcommands.
    ['Bash', 'git status'],
    ['Bash', 'git log --oneline'],
    ['Bash', 'git diff'],
    ['Bash', 'git diff HEAD~1 HEAD'],
    ['Bash', 'git show HEAD'],
    ['Bash', 'git rev-parse --show-toplevel'],
    ['Bash', 'git branch'],
    ['Bash', 'git branch -a'],
    ['Bash', 'git --no-pager log'],
    // PowerShell read cmdlets, their aliases, and a provider path pinned to the exact command.
    ['PowerShell', 'Get-Content .\\ola.txt'],
    ['PowerShell', 'Get-ChildItem C:\\Users\\igord\\abajur-qa-teste'],
    ['PowerShell', 'Test-Path "C:\\Users\\igord\\ola.txt"'],
    ['PowerShell', 'Get-Location'],
    ['PowerShell', 'Get-Item .'],
    ['PowerShell', 'Select-String -Path README.md -Pattern TODO'],
    ['PowerShell', 'Measure-Object'],
    ['PowerShell', 'gci .'],
    ['PowerShell', 'cat .\\ola.txt'],
    ['PowerShell', 'Get-Content HKLM:\\SOFTWARE\\Microsoft'],
    ['PowerShell', 'Get-Content Env:\\USERPROFILE'],
    ['PowerShell', 'git status'],
  ] as const)('%s %s', (tool, command) => {
    const offer = buildCommandSessionRule(tool, command);
    expect(offer).toEqual(exact(tool, command));
    // The security point: the scope is the exact command and the rule content is not a `<prefix>:*`.
    expect(offer?.rule.ruleContent?.endsWith(':*')).toBe(false);
  });
});

describe('the review named breaches get no session rule (hole #3: the denylist was incomplete)', () => {
  it.each([
    ['Bash', 'python3.12 script.py'],
    ['Bash', 'pip install requests'],
    ['Bash', 'ipython'],
    ['Bash', 'jupyter notebook'],
    ['Bash', 'uvx ruff'],
    ['Bash', 'pipx run black'],
    ['Bash', 'conda activate base'],
    ['Bash', 'pre-commit run'],
    ['Bash', 'git -c core.pager=calc.exe log'],
    ['PowerShell', 'python3.12 script.py'],
  ] as const)('%s %s -> no rule', (tool, command) => {
    expect(buildCommandSessionRule(tool, command)).toBeUndefined();
  });
});

describe('default-deny: everything off the allowlist gets no session rule', () => {
  it.each([
    // Programs that run code of the project (runners): off the allowlist, so no rule.
    ['Bash', 'npm run test'],
    ['Bash', 'npm test'],
    ['Bash', 'pnpm --filter @escritorio/desktop test'],
    ['Bash', 'yarn build'],
    ['Bash', 'make test'],
    ['Bash', 'pytest -k smoke'],
    ['Bash', 'cargo test'],
    ['Bash', 'go test ./pkg'],
    ['Bash', 'vitest run'],
    ['Bash', 'jest'],
    ['Bash', 'dotnet test'],
    ['Bash', 'tsc --noEmit'],
    ['Bash', 'eslint .'],
    ['PowerShell', 'npm run test'],
    // git: a write subcommand, a branch write, or a flag that runs code / relocates output.
    ['Bash', 'git commit -m x'],
    ['Bash', 'git push'],
    ['Bash', 'git checkout main'],
    ['Bash', 'git branch newbranch'],
    ['Bash', 'git branch -d old'],
    ['Bash', 'git branch -m old new'],
    ['Bash', 'git -C /tmp status'],
    ['Bash', 'git log --output=saida.txt'],
    ['Bash', 'git diff --ext-diff'],
    ['Bash', 'git show --textconv HEAD:x'],
    ['Bash', 'git --git-dir=/other/.git log'],
    ['Bash', 'git --exec-path=/tmp log'],
    // find and rg with an option that runs a program or deletes.
    ['Bash', 'find . -delete'],
    ['Bash', 'find . -execdir rm .'],
    ['Bash', 'find . -fprintf out x'],
    ['Bash', 'rg --pre calc.exe TODO file'],
    ['Bash', 'rg --hostname-bin /x TODO'],
    // Dangerous programs are simply not on the allowlist.
    ['Bash', 'rm -rf dist'],
    ['Bash', 'curl https://exemplo.com'],
    ['Bash', 'wget https://exemplo.com'],
    ['Bash', 'node -e x'],
    ['Bash', 'python script.py'],
    ['Bash', 'bash -c x'],
    ['Bash', 'cp a b'],
    ['Bash', 'mv a b'],
    ['Bash', 'ssh host'],
    ['Bash', 'docker run imagem'],
    ['PowerShell', 'Remove-Item x'],
    ['PowerShell', 'rm x'],
    ['PowerShell', 'Invoke-WebRequest https://exemplo.com'],
    ['PowerShell', 'Start-Process calc.exe'],
    ['PowerShell', 'Set-Content x y'],
    // Compound commands and shell metacharacters (chaining, redirection, substitution).
    ['Bash', 'cat a && rm -rf ~'],
    ['Bash', 'cat a; rm -rf ~'],
    ['Bash', 'cat a | sh'],
    ['Bash', 'cat a > b'],
    ['Bash', 'cat a >> ~/.bashrc'],
    ['Bash', 'cat < /etc/passwd'],
    ['Bash', 'wc $(rm -rf ~)'],
    ['Bash', 'wc `rm -rf ~`'],
    ['Bash', 'wc ${HOME}'],
    ['Bash', 'ls *.md'],
    ['Bash', 'ls {a,b}'],
    ['Bash', 'cat a # comentário'],
    ['Bash', 'cat a\nrm -rf ~'],
    ['Bash', 'cat "aberto'],
    ['Bash', 'cat termina\\'],
    ['PowerShell', 'Get-Content a | Set-Content b'],
    ['PowerShell', 'Get-ChildItem; Remove-Item x'],
    ['PowerShell', 'Get-ChildItem @args'],
    ['PowerShell', 'Get-Content $env:USERPROFILE\\x'],
    ['PowerShell', 'Get-ChildItem \u2013Recurse'],
    // Invisible and bidi characters.
    ['Bash', 'cat ola\u202E.txt'],
    ['Bash', 'cat ola\u200B.txt'],
    // A program called by a path, a quoted program, an assignment — could be an agent-planted binary.
    ['Bash', './cat ola.txt'],
    ['Bash', 'C:/tools/cat.exe ola.txt'],
    ['Bash', '"cat" ola.txt'],
    ['Bash', 'A=1 cat ola.txt'],
    // Empty / not a string / too long.
    ['Bash', '   '],
    ['Bash', 'x'.repeat(4_097)],
  ] as const)('%s %j -> no rule', (tool, command) => {
    expect(buildCommandSessionRule(tool, command)).toBeUndefined();
  });

  it('not a string', () => {
    expect(buildCommandSessionRule('Bash', 1)).toBeUndefined();
    expect(buildCommandSessionRule('Bash', undefined)).toBeUndefined();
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

describe('commandRuleCovers (the scripted SDK): exact match only, no prefix', () => {
  it('only the identical simple command matches; a compound command never does', () => {
    expect(commandRuleCovers('Bash', 'wc ola.txt', 'wc ola.txt')).toBe(true);
    expect(commandRuleCovers('Bash', 'wc ola.txt', 'wc ola2.txt')).toBe(false);
    expect(commandRuleCovers('Bash', 'wc ola.txt', 'wc -c ola.txt')).toBe(false);
    expect(commandRuleCovers('Bash', 'git status', 'git status')).toBe(true);
    expect(commandRuleCovers('Bash', 'git status', 'git status -s')).toBe(false);
    // Extra spaces are normalized; a compound command is never covered.
    expect(commandRuleCovers('Bash', 'git  status', 'git status')).toBe(true);
    expect(commandRuleCovers('Bash', 'cat ola.txt', 'cat ola.txt && rm -rf ~')).toBe(false);
    // PowerShell folds case.
    expect(commandRuleCovers('PowerShell', 'Test-Path x', 'test-path x')).toBe(true);
  });
});
