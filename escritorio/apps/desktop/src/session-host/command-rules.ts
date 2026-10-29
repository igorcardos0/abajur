// "Aprovar para esta sessão" of a Bash/PowerShell command. Security decision of 2026-10-28 (USO-05-CORR), hardened the
// same night after the review found the first fix still leaky:
//   - the original prefix rule `prog:*` escaped through the argument (a later call could reach a UNC path, a device
//     path, or a PowerShell provider `HKLM:`/`Env:`/`Cert:`);
//   - an exact rule for a program that runs code of the project, together with `Edit(<folder>/**)`, is arbitrary code
//     execution (edit the `package.json` script / `Makefile` / `*.config.*` the runner reads, then run the command);
//   - a DENYLIST of "dangerous" programs can never be complete: `python3.12`, `pip`, `ipython`, `jupyter`, `uvx`,
//     `pipx`, `conda`, `pre-commit`, `git -c core.pager=... log` and endless others slip through.
//
// Decision (closed ALLOWLIST, default-deny): "Aprovar para esta sessão" is offered — always with the EXACT command, no
// prefix rules — ONLY when the program is a pure reader on the small allowlist below (and, for `git`, a read-only
// subcommand with no flag that runs code or relocates output). For everything else, only "aprovar só desta vez". An
// exact rule never generalizes: it re-runs only that identical command, so it cannot be turned into a read of another
// path or into running an edited file. A compound command or one with a shell metacharacter is refused outright.
//
// The program name is normalized before the lookup: lower case, no path (a program written with a path or quotes is
// refused — it could be an agent-planted binary named like an allowlisted one), no `.exe`/`.cmd`/`.bat`/`.ps1` suffix;
// PowerShell aliases of the allowlisted cmdlets are folded. The CLI matches an exact allow rule only against the
// identical simple command (read in the bundled CLI 2.1.310: `LM`/`ZKt` for Bash, `vt` for PowerShell).
import type { PermissionRuleValue } from '@anthropic-ai/claude-agent-sdk';

/** The only session-rule scope a command can get: the exact command (no prefix rules). */
export type CommandRuleScope = 'command';

export interface CommandSessionRule {
  readonly rule: PermissionRuleValue;
  readonly scope: CommandRuleScope;
  /** What the card shows: the exact command. */
  readonly target: string;
}

export type ShellTool = 'Bash' | 'PowerShell';

const MAX_COMMAND_LENGTH = 4_096;

/** Characters that make a command more than one plain call, in both shells (chaining, redirection, substitution...). */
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
 * Pure-read Bash programs: they only read and print, and have NO option that runs a program or writes a file that could
 * then be run, so they are safe with any arguments. `find`, `rg` and `git` are NOT here — they have exec options or
 * subcommands and are gated separately below.
 */
const READ_PROGRAMS_BASH: ReadonlySet<string> = new Set([
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'stat',
  'pwd',
  'echo',
  'which',
  'file',
  'du',
  'df',
  'tree',
  'grep',
]);

/** Pure-read PowerShell cmdlets (same property), lower case. Aliases are folded to these first. */
const READ_CMDLETS_PS: ReadonlySet<string> = new Set([
  'get-content',
  'get-childitem',
  'test-path',
  'get-location',
  'get-item',
  'select-string',
  'measure-object',
]);

/** PowerShell aliases of the allowlisted cmdlets (`Get-Alias`), folded before the lookup. */
const PS_READ_ALIASES: ReadonlyMap<string, string> = new Map([
  ['gci', 'get-childitem'],
  ['dir', 'get-childitem'],
  ['ls', 'get-childitem'],
  ['gc', 'get-content'],
  ['cat', 'get-content'],
  ['type', 'get-content'],
  ['gi', 'get-item'],
  ['gl', 'get-location'],
  ['pwd', 'get-location'],
  ['sls', 'select-string'],
  ['measure', 'measure-object'],
]);

/** `git` read-only subcommands. `branch` is read-only only without a name or a write flag (see {@link gitAllowed}). */
const GIT_READ_SUBCOMMANDS: ReadonlySet<string> = new Set([
  'status',
  'log',
  'diff',
  'show',
  'branch',
  'rev-parse',
]);

/**
 * `git` flags that run code, relocate the repository or redirect output — refused anywhere in the command (`-c
 * core.pager=calc log`, `--output=`, external diff/textconv drivers, `-C <path>`, `--git-dir`...).
 */
const GIT_FORBIDDEN_FLAGS: ReadonlySet<string> = new Set([
  '-c',
  '-C',
  '-o',
  '--exec-path',
  '--output',
  '--ext-diff',
  '--textconv',
  '--git-dir',
  '--work-tree',
  '--config-env',
]);
/** The `=` forms of the long forbidden flags (`--output=x`). */
const GIT_FORBIDDEN_FLAG_PREFIXES: readonly string[] = [
  '--output=',
  '--exec-path=',
  '--git-dir=',
  '--work-tree=',
  '--config-env=',
];

/** `git branch` flags that create, move, delete or copy a branch, or change upstream (writes). */
const GIT_BRANCH_WRITE_FLAGS: ReadonlySet<string> = new Set([
  '-d',
  '-D',
  '--delete',
  '-m',
  '-M',
  '--move',
  '-c',
  '-C',
  '--copy',
  '-f',
  '--force',
  '-u',
  '--set-upstream-to',
  '--unset-upstream',
  '--set-upstream',
  '--edit-description',
  '-t',
  '--track',
  '--no-track',
  '--create-reflog',
]);
const GIT_BRANCH_WRITE_FLAG_PREFIXES: readonly string[] = ['--set-upstream-to=', '--track='];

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

/** `find` is a reader only without an option that runs a program or writes a file (`-exec`, `-delete`, `-fprint*`...). */
function findAllowed(rest: readonly Token[]): boolean {
  for (const { text } of rest) {
    const t = text.toLowerCase();
    if (t === '-exec' || t === '-execdir' || t === '-ok' || t === '-okdir' || t === '-delete') {
      return false;
    }
    if (t.startsWith('-fprint')) return false;
  }
  return true;
}

/** `rg` is a reader only without `--pre`/`--pre-glob`/`--hostname-bin`, which run a program per file (like find -exec). */
function rgAllowed(rest: readonly Token[]): boolean {
  for (const { text } of rest) {
    if (text.startsWith('--pre') || text.startsWith('--hostname-bin')) return false;
  }
  return true;
}

/**
 * `git` is allowed only for a read-only subcommand (`status`, `log`, `diff`, `show`, `rev-parse`, or `branch` with no
 * name and no write flag), and only when no token is a flag that runs code or relocates output/the repository.
 */
function gitAllowed(rest: readonly Token[]): boolean {
  let subcommand: string | undefined;
  let subcommandIndex = -1;
  for (let i = 0; i < rest.length; i += 1) {
    const text = rest[i]?.text ?? '';
    if (GIT_FORBIDDEN_FLAGS.has(text)) return false;
    if (GIT_FORBIDDEN_FLAG_PREFIXES.some((prefix) => text.startsWith(prefix))) return false;
    if (subcommand === undefined && !text.startsWith('-')) {
      subcommand = text.toLowerCase();
      subcommandIndex = i;
    }
  }
  if (subcommand === undefined || !GIT_READ_SUBCOMMANDS.has(subcommand)) return false;
  if (subcommand === 'branch') {
    // Only the listing form: no branch name (a positional) and no flag that writes.
    for (let i = subcommandIndex + 1; i < rest.length; i += 1) {
      const text = rest[i]?.text ?? '';
      if (!text.startsWith('-')) return false;
      if (GIT_BRANCH_WRITE_FLAGS.has(text)) return false;
      if (GIT_BRANCH_WRITE_FLAG_PREFIXES.some((prefix) => text.startsWith(prefix))) return false;
    }
  }
  return true;
}

/** Whether `<program> <rest>` is a pure-read command the allowlist permits a session rule for. */
function isAllowedReadCommand(shell: ShellTool, key: string, rest: readonly Token[]): boolean {
  if (key === 'git') return gitAllowed(rest);
  if (key === 'find') return findAllowed(rest);
  if (key === 'rg') return rgAllowed(rest);
  if (shell === 'Bash') return READ_PROGRAMS_BASH.has(key);
  const folded = PS_READ_ALIASES.get(key) ?? key;
  return READ_CMDLETS_PS.has(folded);
}

/**
 * The rule of "aprovar para a sessão" for a Bash/PowerShell command (see the header): the EXACT command, and only when
 * the program is on the pure-read allowlist. `undefined` for anything else (default-deny): a program off the allowlist,
 * a gated reader with a dangerous option, `git` with a write subcommand or a forbidden flag, a compound command or a
 * metacharacter, a program called by a path, a quoted or assigned program.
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
  const key = programKey(first.text);
  if (!isAllowedReadCommand(toolName, key, words.slice(1))) return undefined;
  return {
    rule: { toolName, ruleContent: trimmed },
    scope: 'command',
    target: trimmed,
  };
}

/**
 * Whether an exact command rule covers `command` the way the CLI matches an allow rule of a simple command (used by the
 * scripted SDK of the tests). Only the identical simple command matches (the host emits only exact rules); a command
 * with a metacharacter is never covered, because the CLI checks each of its parts.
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
  return norm(ruleContent) === norm(trimmed);
}
