// USO-05-CORR + USO-05-CORR-2 (2026-10-28, security reviews): a closed ALLOWLIST, default-deny. "Aprovar para esta
// sessão" is offered, always with the EXACT command (no prefix rules), ONLY for a reader on the program allowlist whose
// every argument is a positional or one of the program's allowed options. `git` is off the allowlist (its behavior
// depends on files the agent can write in the folder). Every other command gets only "aprovar só desta vez".
// Each breach vector named by the reviews must give `undefined`; the common read commands must give the exact rule.
import { describe, expect, it } from 'vitest';

import { buildCommandSessionRule, commandRuleCovers, splitWords } from './command-rules.ts';

const exact = (toolName: 'Bash' | 'PowerShell', command: string) => ({
  rule: { toolName, ruleContent: command },
  scope: 'command',
  target: command,
});

describe('allowlist: a reader with allowed options gets the exact command', () => {
  it.each([
    // ls: -l -a -A -h -R -1 -t -S -r -d, alone or combined.
    ['Bash', 'ls'],
    ['Bash', 'ls -la'],
    ['Bash', 'ls -lah src'],
    ['Bash', 'ls -l -a -h docs'],
    ['Bash', 'ls -R1 docs'],
    ['Bash', 'ls -ltr'],
    ['Bash', 'ls -S -r'],
    ['Bash', 'ls -Ad .config'],
    ['Bash', 'ls.exe -la'],
    // cat / head / tail / wc.
    ['Bash', 'cat "C:/Users/igord/abajur-qa-teste/ola.txt"'],
    ['Bash', 'cat -n notas.md'],
    ['Bash', 'head notas.md'],
    ['Bash', 'head -n 20 notas.md'],
    ['Bash', 'head -c 100 dados.bin'],
    ['Bash', 'head -20 notas.md'],
    ['Bash', 'tail -n 5 log.txt'],
    ['Bash', 'tail -n +5 log.txt'],
    ['Bash', 'tail -c 64 log.txt'],
    ['Bash', 'tail -50 log.txt'],
    ['Bash', 'wc ola.txt'],
    ['Bash', 'wc -l ola.txt'],
    ['Bash', 'wc -lw a.txt b.txt'],
    ['Bash', 'wc -c -m ola.txt'],
    // Positional only.
    ['Bash', 'stat ola.txt'],
    ['Bash', 'pwd'],
    ['Bash', 'echo oi'],
    // which / file / du / df / tree.
    ['Bash', 'which node'],
    ['Bash', 'which -a node'],
    ['Bash', 'file relatorio.bin'],
    ['Bash', 'file -b relatorio.bin'],
    ['Bash', 'file -iL atalho'],
    ['Bash', 'file --mime-type foto.png'],
    ['Bash', 'du -sh .'],
    ['Bash', 'du -h -d 1 .'],
    ['Bash', 'du --max-depth=1 src'],
    ['Bash', 'df -h'],
    ['Bash', 'df -hT .'],
    ['Bash', 'tree'],
    ['Bash', 'tree -L 2'],
    ['Bash', 'tree -a -L 2 src'],
    ['Bash', 'tree -ad'],
    // grep.
    ['Bash', 'grep -r TODO .'],
    ['Bash', 'grep -rn TODO src'],
    ['Bash', 'grep -i -c erro log.txt'],
    ['Bash', 'grep -lv x a.txt b.txt'],
    ['Bash', 'grep -F -w "a b" notas.md'],
    ['Bash', 'grep -E "a+b" notas.md'],
    ['Bash', 'grep -rn --include=app.ts TODO src'],
    ['Bash', 'grep -r --exclude-dir=node_modules --exclude=x.min.js TODO .'],
    // find: only the listed tests, with checked values.
    ['Bash', 'find . -type f'],
    ['Bash', 'find . -name foo.ts'],
    ['Bash', 'find . -iname readme.md'],
    ['Bash', 'find src -maxdepth 2 -type d'],
    ['Bash', 'find . -mindepth 1 -maxdepth 1'],
    ['Bash', 'find . -path src/app -type f'],
    ['Bash', 'find . -size +10k'],
    ['Bash', 'find . -size -1M'],
    ['Bash', 'find . -mtime -7'],
    ['Bash', 'find'],
    // rg.
    ['Bash', 'rg TODO'],
    ['Bash', 'rg -i TODO src'],
    ['Bash', 'rg -n -t ts TODO'],
    ['Bash', 'rg --type=ts -wS TODO'],
    ['Bash', 'rg -g app.ts TODO'],
    ['Bash', 'rg --files'],
    ['Bash', 'rg --hidden -l TODO'],
    // A reader reading a UNC/device path: the EXACT command only, never a prefix — a later call cannot reuse it.
    ['Bash', 'cat //server/share/secret.txt'],
    ['Bash', 'head //./pipe/segredo'],
    // PowerShell read cmdlets, their aliases (any case), allowed named parameters, provider paths pinned exactly.
    ['PowerShell', 'Get-Content .\\ola.txt'],
    ['PowerShell', 'Get-Content -Path .\\ola.txt -TotalCount 10'],
    ['PowerShell', 'Get-Content -Tail 5 log.txt'],
    ['PowerShell', 'Get-Content -Head 3 -Raw notas.md'],
    ['PowerShell', 'Get-Content -LiteralPath "C:\\x\\a b.txt" -ErrorAction SilentlyContinue'],
    ['PowerShell', 'Get-ChildItem C:\\Users\\igord\\abajur-qa-teste'],
    ['PowerShell', 'Get-ChildItem -Recurse -Force'],
    ['PowerShell', 'Get-ChildItem -Path src -Filter app.ts -Recurse'],
    ['PowerShell', 'Get-ChildItem -Depth 2 -Directory'],
    ['PowerShell', 'Get-ChildItem -File -Name'],
    ['PowerShell', 'Get-ChildItem -Recurse -ErrorAction SilentlyContinue'],
    ['PowerShell', 'get-childitem -recurse -errorAction stop'],
    ['PowerShell', 'Test-Path "C:\\Users\\igord\\ola.txt"'],
    ['PowerShell', 'Test-Path -LiteralPath .\\x -PathType Leaf'],
    ['PowerShell', 'Get-Location'],
    ['PowerShell', 'Get-Item .'],
    ['PowerShell', 'Get-Item -Force .\\x'],
    ['PowerShell', 'Select-String -Path README.md -Pattern TODO'],
    ['PowerShell', 'Select-String -Pattern TODO -Path a.txt -SimpleMatch -CaseSensitive'],
    ['PowerShell', 'Measure-Object'],
    ['PowerShell', 'gci .'],
    ['PowerShell', 'gci -Recurse'],
    ['PowerShell', 'dir -Force'],
    ['PowerShell', 'ls -Recurse'],
    ['PowerShell', 'cat .\\ola.txt'],
    ['PowerShell', 'type -Tail 3 log.txt'],
    ['PowerShell', 'Get-Content HKLM:\\SOFTWARE\\Microsoft'],
    ['PowerShell', 'Get-Content Env:\\USERPROFILE'],
  ] as const)('%s %s', (tool, command) => {
    const offer = buildCommandSessionRule(tool, command);
    expect(offer).toEqual(exact(tool, command));
    // The security point: the scope is the exact command and the rule content is not a `<prefix>:*`.
    expect(offer?.rule.ruleContent?.endsWith(':*')).toBe(false);
  });
});

describe('USO-05-CORR-2 item 1: git is off the allowlist, every git command gets no session rule', () => {
  it.each([
    // The read subcommands that used to get a rule: repository discovery, `.git/config` (core.pager, core.fsmonitor,
    // diff.external) and `.gitattributes` (textconv) are files the agent can plant, so even these can run code.
    ['Bash', 'git status'],
    ['Bash', 'git status -s'],
    ['Bash', 'git log'],
    ['Bash', 'git log --oneline'],
    ['Bash', 'git diff'],
    ['Bash', 'git diff HEAD~1 HEAD'],
    ['Bash', 'git show HEAD'],
    ['Bash', 'git rev-parse --show-toplevel'],
    ['Bash', 'git branch'],
    ['Bash', 'git branch -a'],
    ['Bash', 'git --no-pager log'],
    ['Bash', 'git.exe status'],
    ['Bash', 'GIT status'],
    // The flag vectors of the first review (now moot, still refused).
    ['Bash', 'git -c core.pager=calc.exe log'],
    ['Bash', 'git -C /tmp status'],
    ['Bash', 'git log --output=saida.txt'],
    ['Bash', 'git diff --ext-diff'],
    ['Bash', 'git show --textconv HEAD:x'],
    ['Bash', 'git --git-dir=/other/.git log'],
    ['Bash', 'git --exec-path=/tmp log'],
    // Writes.
    ['Bash', 'git commit -m x'],
    ['Bash', 'git push'],
    ['Bash', 'git checkout main'],
    ['Bash', 'git branch -d old'],
    // PowerShell too.
    ['PowerShell', 'git status'],
    ['PowerShell', 'git log --oneline'],
  ] as const)('%s %s -> no rule', (tool, command) => {
    expect(buildCommandSessionRule(tool, command)).toBeUndefined();
  });
});

describe('USO-05-CORR-2 item 2 (SEC-068, SEC-070): options that write or run a program get no session rule', () => {
  it.each([
    // tree -o writes the listing to a file.
    ['Bash', 'tree -o x'],
    ['Bash', 'tree -o saida.txt -L 2'],
    ['Bash', 'tree -L 2 -o saida.txt'],
    // file -C compiles (writes `<name>.mgc`), -m loads another magic file, -z runs decompressors.
    ['Bash', 'file -C'],
    ['Bash', 'file -C -m x'],
    ['Bash', 'file -m x'],
    ['Bash', 'file -m x y'],
    ['Bash', 'file -z dados.gz'],
    ['Bash', 'file --compile'],
    // find: writing actions (-fls, -fprint, -fprint0, -fprintf), running ones, -delete.
    ['Bash', 'find -fls x'],
    ['Bash', 'find . -fls x'],
    ['Bash', 'find . -fprint0 x'],
    ['Bash', 'find . -fprint x'],
    ['Bash', 'find . -fprintf x y'],
    ['Bash', 'find . -delete'],
    ['Bash', 'find . -execdir rm .'],
    ['Bash', 'find . -exec rm'],
    ['Bash', 'find . -ok rm'],
    ['Bash', 'find . -okdir rm'],
    ['Bash', 'find . -type f -fls C:/fora/x'],
    // rg: preprocessors, hostname program, decompressors.
    ['Bash', 'rg --pre calc.exe TODO file'],
    ['Bash', 'rg --pre=calc TODO'],
    ['Bash', 'rg --pre-glob=x TODO'],
    ['Bash', 'rg --hostname-bin /x TODO'],
    ['Bash', 'rg -z TODO'],
    ['Bash', 'rg --search-zip TODO'],
    ['Bash', 'rg -iz TODO'],
    // tail -f never ends (follows the file).
    ['Bash', 'tail -f log.txt'],
  ] as const)('%s %s -> no rule', (tool, command) => {
    expect(buildCommandSessionRule(tool, command)).toBeUndefined();
  });
});

describe('USO-05-CORR-2 item 2: an option off the program list gets no session rule (one per program)', () => {
  it.each([
    ['Bash', 'ls -Q'],
    ['Bash', 'ls --color=always'],
    ['Bash', 'cat -A x'],
    ['Bash', 'head -q a b'],
    ['Bash', 'tail -s 1 log.txt'],
    ['Bash', 'wc --files0-from=lista.txt'],
    ['Bash', 'stat -L x'],
    ['Bash', 'pwd -P'],
    ['Bash', 'echo -e x'],
    ['Bash', 'which --read-alias node'],
    ['Bash', 'file -k x'],
    ['Bash', 'du --files0-from=lista.txt'],
    ['Bash', 'df --output'],
    ['Bash', 'tree --fromfile x'],
    ['Bash', 'grep -P x a.txt'],
    ['Bash', 'grep -f padroes.txt a.txt'],
    ['Bash', 'find . -newer x'],
    ['Bash', 'rg -u TODO'],
    ['PowerShell', 'Get-Content -Wait log.txt'],
    ['PowerShell', 'Get-Content -Force x'],
    ['PowerShell', 'Get-Content -Stream s x'],
    ['PowerShell', 'Get-ChildItem -Include x'],
    ['PowerShell', 'Get-ChildItem -OutVariable v'],
    ['PowerShell', 'Test-Path -IsValid x'],
    ['PowerShell', 'Get-Location -Stack'],
    ['PowerShell', 'Get-Item -Stream s x'],
    ['PowerShell', 'Select-String -Context 2 -Pattern x a.txt'],
    ['PowerShell', 'Measure-Object -Line'],
  ] as const)('%s %s -> no rule', (tool, command) => {
    expect(buildCommandSessionRule(tool, command)).toBeUndefined();
  });

  it.each([
    // Values: not a count, a negative count, a suffix, a value missing, a value that is an option.
    ['Bash', 'head -n x a.txt'],
    ['Bash', 'head -n -5 a.txt'],
    ['Bash', 'head -n'],
    ['Bash', 'tail -n 1K log.txt'],
    ['Bash', 'tree -L x'],
    ['Bash', 'tree -L'],
    ['Bash', 'du -d -1 .'],
    ['Bash', 'du --max-depth=x .'],
    ['Bash', 'find . -type x'],
    ['Bash', 'find . -maxdepth -1'],
    ['Bash', 'find . -name -delete'],
    ['Bash', 'find . -name'],
    ['Bash', 'find . -size 10T'],
    ['Bash', 'grep --include=-x TODO .'],
    ['Bash', 'rg -t -z TODO'],
    ['Bash', 'rg --type=-z TODO'],
    ['PowerShell', 'Get-ChildItem -Depth x'],
    ['PowerShell', 'Get-Content -TotalCount -1 x'],
    ['PowerShell', 'Get-ChildItem -ErrorAction Inquire'],
    ['PowerShell', 'Test-Path -PathType Outro x'],
    ['PowerShell', 'Get-Content -Path -Raw'],
    ['PowerShell', 'Get-Content -Path'],
    // Forms that are refused so the value is never ambiguous: attached, combined with a valued flag, long with space.
    ['Bash', 'head -n5 a.txt'],
    ['Bash', 'head -qn 5 a.txt'],
    ['Bash', 'tree -aL 2'],
    ['Bash', 'grep --include app.ts TODO .'],
    ['Bash', 'du --max-depth 1 .'],
    ['Bash', 'file --mime-type=x a'],
    // PowerShell: abbreviations, aliases and the `-Name:value` form of a parameter are not the listed names.
    ['PowerShell', 'Get-ChildItem -Rec'],
    ['PowerShell', 'Get-ChildItem -s'],
    ['PowerShell', 'Get-ChildItem -Path:C:\\x'],
    ['PowerShell', 'Get-Content -ea SilentlyContinue x'],
    // A positional that starts with `-` is read as an option, quoted, escaped or not; so are `-` and `--`.
    ['Bash', 'cat -'],
    ['Bash', 'cat -- -x'],
    ['Bash', 'ls "-o"'],
    ['Bash', "ls '-o'"],
    ['Bash', 'ls \\-o'],
    ['Bash', 'rm -rf -- -x'],
    ['PowerShell', 'Get-Content --% x'],
  ] as const)('%s %s -> no rule', (tool, command) => {
    expect(buildCommandSessionRule(tool, command)).toBeUndefined();
  });
});

describe('the review named breaches get no session rule (USO-05-CORR hole #3: the denylist was incomplete)', () => {
  it.each([
    ['Bash', 'python3.12 script.py'],
    ['Bash', 'pip install requests'],
    ['Bash', 'ipython'],
    ['Bash', 'jupyter notebook'],
    ['Bash', 'uvx ruff'],
    ['Bash', 'pipx run black'],
    ['Bash', 'conda activate base'],
    ['Bash', 'pre-commit run'],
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
    ['PowerShell', 'echo oi'],
    // PowerShell runs only the read cmdlets: native programs get no rule there (they are native, not cmdlets).
    ['PowerShell', 'rg TODO'],
    ['PowerShell', 'find . -type f'],
    ['PowerShell', 'grep x a.txt'],
    ['PowerShell', 'wc a.txt'],
    ['PowerShell', 'ls.exe'],
    // A script named like a reader is not the reader: only the `.exe` of a Bash reader is accepted.
    ['Bash', 'cat.bat ola.txt'],
    ['Bash', 'cat.cmd ola.txt'],
    ['Bash', 'cat.ps1 ola.txt'],
    ['Bash', 'tree.com'],
    ['PowerShell', 'Get-Content.ps1 x'],
    ['PowerShell', 'gc.ps1 x'],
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
    ['Bash', 'find . -name "*.ts"'],
    ['Bash', 'find . ! -name x'],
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
    expect(commandRuleCovers('Bash', 'ls -la', 'ls -la')).toBe(true);
    expect(commandRuleCovers('Bash', 'ls -la', 'ls -la -R')).toBe(false);
    // Extra spaces are normalized; a compound command is never covered.
    expect(commandRuleCovers('Bash', 'ls  -la', 'ls -la')).toBe(true);
    expect(commandRuleCovers('Bash', 'cat ola.txt', 'cat ola.txt && rm -rf ~')).toBe(false);
    // PowerShell folds case.
    expect(commandRuleCovers('PowerShell', 'Test-Path x', 'test-path x')).toBe(true);
  });
});
