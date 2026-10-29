// "Aprovar para esta sessão" of a command (USO-05, 2026-10-28, with the security decision of the same night). Before,
// the rule was always the EXACT command, which never repeats (14 cards to create one file in the QA's real session).
//
// Now, for a simple command (one call, no shell metacharacter):
//   - a program of READ_ONLY_PROGRAMS called with NO option (no word after the program starts with `-`) gets the PREFIX
//     of the program: `Bash(wc:*)`, `PowerShell(Test-Path:*)`. Those programs only read and print: none has an option
//     that runs a program, opens a pager or writes a file (that is what put them on the list), so the prefix cannot be
//     turned into running or writing something by the arguments of a later call;
//   - any other simple command gets the EXACT command (as before): programs that run code of the project
//     (`npm run test`, `cargo test`, `go test`, `make`, `pytest`, `vitest`...), `git` (pager, `--output=`, external diff
//     and textconv drivers), an allowlisted program with an option (`ls -la`), a program called by a path;
//   - nothing at all for a compound command or one with a metacharacter (`;`, `&`, `|`, `<`, `>`, `$`, a backtick,
//     parentheses, braces, brackets, `*`, `?`, `!`, `#`, `^`, a line break, a control/bidi/zero-width character, an
//     unbalanced quote; in PowerShell also `@` and the typographic quotes and dashes it reads as quotes and dashes), and
//     for a program of DANGEROUS_PROGRAMS (removes, moves or overwrites files, downloads, runs code or another shell,
//     changes the system, raises privileges): only "aprovar só desta vez" and "negar".
// In doubt, the exact command. The CLI matches `<prefix>:*` as "the command is the prefix, or the prefix and a space
// and more", and a compound command never matches a prefix rule as a whole (each part is checked on its own); read in
// the bundled CLI 2.1.310 (`LM`/`ZKt` for Bash, `vt` for PowerShell, which also folds case and aliases).
import type { PermissionRuleValue } from '@anthropic-ai/claude-agent-sdk';

export type CommandRuleScope = 'command' | 'command_prefix';

export interface CommandSessionRule {
  readonly rule: PermissionRuleValue;
  readonly scope: CommandRuleScope;
  /** What the card shows: the prefix (`wc`) or the exact command. */
  readonly target: string;
}

export type ShellTool = 'Bash' | 'PowerShell';

const MAX_COMMAND_LENGTH = 4_096;

/** Characters that make a command more than one plain call, in both shells. */
const COMMON_FORBIDDEN = new Set([
  ';',
  '&',
  '|',
  '<',
  '>',
  '`',
  '$',
  '(',
  ')',
  '{',
  '}',
  '[',
  ']',
  '*',
  '?',
  '!',
  '#',
  '^',
]);
/** PowerShell only: splatting and here-strings, and the typographic quotes and dashes it treats as `'`, `"` and `-`. */
const POWERSHELL_FORBIDDEN = new Set(['@', '–', '—', '―', '‘', '’', '‚', '‛', '“', '”', '„']);

/** Control, separator, bidi and zero-width characters (they could hide what the command really does). */
function isInvisible(cp: number): boolean {
  return (
    cp < 0x20 ||
    (cp >= 0x7f && cp <= 0x9f) ||
    cp === 0x061c ||
    (cp >= 0x200b && cp <= 0x200f) ||
    cp === 0x2028 ||
    cp === 0x2029 ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x2069) ||
    cp === 0xfeff
  );
}

/** The program word: plain ASCII, no path, no option. */
const WORD = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

/**
 * Programs that only read and print, and have no option that runs a program, opens a pager or writes a file. Bash names
 * (Git Bash / WSL) and PowerShell cmdlets, lower case, without the `.exe` suffix; PowerShell aliases are folded first.
 * Left out on purpose: `sort` (`-o`), `uniq` and `xxd` (output file argument), `tree` (`-o`), `file` (`-C` writes),
 * `date` (`-s`), `rg` (`--pre` runs a program), `find`, `sed`, `awk`, pagers, every `git` subcommand, and `echo` /
 * `Write-Output` (the usual writer of a later `> arquivo`; the CLI still asks for its sensitive targets).
 */
export const READ_ONLY_PROGRAMS: ReadonlySet<string> = new Set([
  // Bash
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'od',
  'cmp',
  'diff',
  'grep',
  'stat',
  'pwd',
  'basename',
  'dirname',
  'realpath',
  'which',
  'cut',
  'tr',
  'nl',
  'sha256sum',
  'sha1sum',
  'md5sum',
  'du',
  'df',
  'whoami',
  // PowerShell (after the alias fold)
  'get-childitem',
  'get-content',
  'test-path',
  'get-item',
  'resolve-path',
  'split-path',
  'join-path',
  'get-location',
  'measure-object',
  'select-string',
  'get-filehash',
  'format-hex',
  'compare-object',
]);

/** PowerShell aliases of the allowlisted cmdlets (`Get-Alias`). In Bash these names are the Bash programs. */
const POWERSHELL_READ_ALIASES: ReadonlyMap<string, string> = new Map([
  ['ls', 'get-childitem'],
  ['dir', 'get-childitem'],
  ['gci', 'get-childitem'],
  ['cat', 'get-content'],
  ['type', 'get-content'],
  ['gc', 'get-content'],
  ['gi', 'get-item'],
  ['rvpa', 'resolve-path'],
  ['pwd', 'get-location'],
  ['gl', 'get-location'],
  ['measure', 'measure-object'],
  ['sls', 'select-string'],
  ['fhx', 'format-hex'],
  ['compare', 'compare-object'],
  ['diff', 'compare-object'],
]);

/**
 * Programs that never get a session rule, not even the exact command: they remove, move or overwrite files, download,
 * open a network channel, run code or another shell or program, change the system or the permissions, or raise
 * privileges. Lower case, without the `.exe`/`.cmd`/`.bat`/`.com`/`.ps1` suffix; PowerShell aliases are folded first.
 */
export const DANGEROUS_PROGRAMS: ReadonlySet<string> = new Set([
  // remove / move / overwrite / permissions
  'rm',
  'rmdir',
  'unlink',
  'shred',
  'del',
  'erase',
  'rd',
  'deltree',
  'format',
  'mkfs',
  'fdisk',
  'diskpart',
  'dd',
  'mv',
  'move',
  'cp',
  'copy',
  'xcopy',
  'robocopy',
  'ln',
  'mklink',
  'install',
  'tee',
  'truncate',
  'ren',
  'rename',
  'chmod',
  'chown',
  'chgrp',
  'chattr',
  'attrib',
  'icacls',
  'cacls',
  'takeown',
  'cipher',
  'fsutil',
  'vssadmin',
  'remove-item',
  'move-item',
  'copy-item',
  'rename-item',
  'new-item',
  'set-content',
  'add-content',
  'clear-content',
  'out-file',
  'tee-object',
  'export-csv',
  'export-clixml',
  'set-acl',
  'set-itemproperty',
  'new-itemproperty',
  'remove-itemproperty',
  'clear-item',
  'format-volume',
  'clear-disk',
  'initialize-disk',
  'remove-partition',
  // archives (extract over anything, or run a program: tar --to-command, zip -TT)
  'tar',
  'zip',
  'unzip',
  '7z',
  '7za',
  'expand-archive',
  'compress-archive',
  // network
  'curl',
  'wget',
  'invoke-webrequest',
  'invoke-restmethod',
  'start-bitstransfer',
  'bitsadmin',
  'certutil',
  'nc',
  'ncat',
  'netcat',
  'socat',
  'telnet',
  'ssh',
  'scp',
  'sftp',
  'ftp',
  'tftp',
  'rsync',
  'net',
  'netsh',
  // shells, interpreters and launchers (any code)
  'bash',
  'sh',
  'zsh',
  'dash',
  'ksh',
  'fish',
  'csh',
  'tcsh',
  'cmd',
  'powershell',
  'pwsh',
  'powershell_ise',
  'wsl',
  'python',
  'python3',
  'py',
  'pythonw',
  'node',
  'nodejs',
  'deno',
  'bun',
  'bunx',
  'npx',
  'pnpx',
  'ruby',
  'irb',
  'perl',
  'php',
  'lua',
  'luajit',
  'java',
  'jshell',
  'rscript',
  'julia',
  'osascript',
  'wscript',
  'cscript',
  'mshta',
  'rundll32',
  'regsvr32',
  'msiexec',
  'installutil',
  'regasm',
  'regsvcs',
  'msbuild',
  'forfiles',
  'pcalua',
  'eval',
  'exec',
  'source',
  'builtin',
  'command',
  'alias',
  'trap',
  'enable',
  'env',
  'xargs',
  'nohup',
  'timeout',
  'time',
  'nice',
  'watch',
  'strace',
  'ltrace',
  'gdb',
  'chroot',
  'sudo',
  'su',
  'doas',
  'runas',
  'gsudo',
  'start',
  'call',
  'explorer',
  'open',
  'xdg-open',
  'invoke-expression',
  'invoke-command',
  'invoke-item',
  'start-process',
  'start-job',
  'start-threadjob',
  'invoke-wmimethod',
  'invoke-cimmethod',
  'new-object',
  'add-type',
  'import-module',
  'install-module',
  'install-package',
  'foreach-object',
  'where-object',
  'set-alias',
  'new-alias',
  'set-variable',
  'remove-variable',
  'enter-pssession',
  'new-pssession',
  'enable-psremoting',
  // text tools that run commands or write (sed `e`/`-i`, awk `system()`, find `-exec`/`-delete`) and pagers/editors
  'sed',
  'awk',
  'gawk',
  'mawk',
  'nawk',
  'find',
  'vim',
  'vi',
  'nvim',
  'emacs',
  'less',
  'more',
  'man',
  // system, services, processes, scheduled tasks, registry
  'reg',
  'regedit',
  'schtasks',
  'at',
  'crontab',
  'sc',
  'systemctl',
  'service',
  'bcdedit',
  'wmic',
  'wevtutil',
  'kill',
  'killall',
  'pkill',
  'taskkill',
  'stop-process',
  'shutdown',
  'reboot',
  'halt',
  'poweroff',
  'stop-computer',
  'restart-computer',
  'set-executionpolicy',
  'register-scheduledtask',
  'new-service',
  'set-service',
  'start-service',
  'stop-service',
  'restart-service',
  // infrastructure and clouds (side effects outside this computer)
  'docker',
  'podman',
  'kubectl',
  'helm',
  'terraform',
  'tofu',
  'az',
  'aws',
  'gcloud',
  'gh',
  'heroku',
  'vercel',
  'netlify',
  'firebase',
  'flyctl',
  'fly',
]);

/** PowerShell aliases of the dangerous cmdlets (`Get-Alias`), folded before the check. */
const POWERSHELL_DANGEROUS_ALIASES: ReadonlyMap<string, string> = new Map([
  ['ri', 'remove-item'],
  ['mi', 'move-item'],
  ['cpi', 'copy-item'],
  ['rni', 'rename-item'],
  ['ni', 'new-item'],
  ['ac', 'add-content'],
  ['clc', 'clear-content'],
  ['cli', 'clear-item'],
  ['sp', 'set-itemproperty'],
  ['rp', 'remove-itemproperty'],
  ['iwr', 'invoke-webrequest'],
  ['irm', 'invoke-restmethod'],
  ['iex', 'invoke-expression'],
  ['icm', 'invoke-command'],
  ['ii', 'invoke-item'],
  ['saps', 'start-process'],
  ['sajb', 'start-job'],
  ['spps', 'stop-process'],
  ['ipmo', 'import-module'],
  ['foreach', 'foreach-object'],
  ['where', 'where-object'],
  ['sal', 'set-alias'],
  ['nal', 'new-alias'],
  ['sv', 'set-variable'],
  ['set', 'set-variable'],
  ['rv', 'remove-variable'],
  ['etsn', 'enter-pssession'],
  ['nsn', 'new-pssession'],
  ['epcsv', 'export-csv'],
]);

/** Lower-case program name without the Windows executable suffix. */
function programKey(word: string): string {
  return word.toLowerCase().replace(/\.(?:exe|cmd|bat|com|ps1)$/, '');
}

function hasForbidden(command: string, shell: ShellTool): boolean {
  for (const ch of command) {
    if (ch === '\t' || ch === ' ') continue;
    const cp = ch.codePointAt(0) ?? 0;
    if (isInvisible(cp)) return true;
    if (COMMON_FORBIDDEN.has(ch)) return true;
    if (shell === 'PowerShell' && POWERSHELL_FORBIDDEN.has(ch)) return true;
  }
  return false;
}

interface Token {
  readonly text: string;
  /** The word was written with no quote and no escape at all. */
  readonly plain: boolean;
}

/**
 * Splits a command that has no forbidden character into words: spaces and tabs separate them outside quotes; `'...'`
 * is literal; `"..."` ends at the next `"` (a Bash `\"` inside does not end it); a Bash `\` outside quotes escapes the
 * next character. `undefined` when a quote is not closed or a Bash escape ends the command.
 */
export function splitWords(command: string, shell: ShellTool): Token[] | undefined {
  const tokens: Token[] = [];
  let text = '';
  let plain = true;
  let inWord = false;
  let i = 0;
  const end = (): void => {
    if (inWord) tokens.push({ text, plain });
    text = '';
    plain = true;
    inWord = false;
  };
  while (i < command.length) {
    const ch = command.charAt(i);
    if (ch === ' ' || ch === '\t') {
      end();
      i += 1;
      continue;
    }
    inWord = true;
    if (ch === "'") {
      const close = command.indexOf("'", i + 1);
      if (close === -1) return undefined;
      text += command.slice(i + 1, close);
      plain = false;
      i = close + 1;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let inner = '';
      for (;;) {
        if (j >= command.length) return undefined;
        const c = command.charAt(j);
        if (shell === 'Bash' && c === '\\' && command.charAt(j + 1) === '"') {
          inner += '"';
          j += 2;
          continue;
        }
        if (c === '"') break;
        inner += c;
        j += 1;
      }
      text += inner;
      plain = false;
      i = j + 1;
      continue;
    }
    if (shell === 'Bash' && ch === '\\') {
      if (i + 1 >= command.length) return undefined;
      text += command.charAt(i + 1);
      plain = false;
      i += 2;
      continue;
    }
    text += ch;
    i += 1;
  }
  end();
  return tokens;
}

/** The program folded for the lists: PowerShell aliases resolved to their cmdlet. */
function canonicalProgram(
  shell: ShellTool,
  word: string,
): { readonly key: string; readonly folded: string } {
  const key = programKey(word);
  if (shell !== 'PowerShell') return { key, folded: key };
  return {
    key,
    folded: POWERSHELL_READ_ALIASES.get(key) ?? POWERSHELL_DANGEROUS_ALIASES.get(key) ?? key,
  };
}

/**
 * The rule of "aprovar para a sessão" for a Bash/PowerShell command (see the header), or `undefined` when none is
 * offered.
 */
export function buildCommandSessionRule(
  toolName: ShellTool,
  command: unknown,
): CommandSessionRule | undefined {
  if (typeof command !== 'string') return undefined;
  const trimmed = command.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_COMMAND_LENGTH) return undefined;
  if (hasForbidden(trimmed, toolName)) return undefined;
  const words = splitWords(trimmed, toolName);
  const first = words?.[0];
  if (words === undefined || first === undefined) return undefined;
  // The program must be a plain word: a quoted or escaped name, a path or an assignment (`A=1 x`) is not judged.
  if (!first.plain || !WORD.test(first.text)) return undefined;
  const { key, folded } = canonicalProgram(toolName, first.text);
  if (DANGEROUS_PROGRAMS.has(folded) || DANGEROUS_PROGRAMS.has(key)) return undefined;
  const exact: CommandSessionRule = {
    rule: { toolName, ruleContent: trimmed },
    scope: 'command',
    target: trimmed,
  };
  if (!READ_ONLY_PROGRAMS.has(folded)) return exact;
  // An option anywhere after the program (`ls -la`, `Get-ChildItem -Force`, `wc --files0-from=x`): exact command.
  if (words.slice(1).some((word) => word.text.startsWith('-'))) return exact;
  return {
    rule: { toolName, ruleContent: `${first.text}:*` },
    scope: 'command_prefix',
    target: first.text,
  };
}

/**
 * Whether a command rule (`<prefix>:*` or an exact command) covers `command` the way the CLI matches an allow rule of a
 * simple command (used by the scripted SDK of the tests). A command with a metacharacter is never covered here: the
 * CLI checks each of its parts.
 */
export function commandRuleCovers(
  toolName: ShellTool,
  ruleContent: string,
  command: unknown,
): boolean {
  if (typeof command !== 'string') return false;
  const trimmed = command.trim();
  if (hasForbidden(trimmed, toolName)) return false;
  const norm = (s: string): string => {
    const spaced = s.replace(/[ \t]+/g, ' ').trim();
    return toolName === 'PowerShell' ? spaced.toLowerCase() : spaced;
  };
  const prefix = /^(.+):\*$/.exec(ruleContent)?.[1];
  if (prefix === undefined) return norm(ruleContent) === norm(trimmed);
  const p = norm(prefix);
  const c = norm(trimmed);
  return c === p || c.startsWith(`${p} `);
}
