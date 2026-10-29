// "Aprovar para esta sessão" of a Bash/PowerShell command. Security decisions of 2026-10-28:
//   USO-05-CORR — the original prefix rule `prog:*` escaped through the argument (a later call could reach a UNC path, a
//     device path, or a PowerShell provider `HKLM:`/`Env:`/`Cert:`); an exact rule for a program that runs code of the
//     project, together with `Edit(<folder>/**)`, is arbitrary code execution (edit the `package.json` script /
//     `Makefile` / `*.config.*` the runner reads, then run the command); and a DENYLIST of programs is never complete
//     (`python3.12`, `pip`, `ipython`, `jupyter`, `uvx`, `pipx`, `conda`, `pre-commit`...). Hence: exact command only,
//     closed program allowlist, default-deny.
//   USO-05-CORR-2 — two more holes of the same kind:
//     - `git` is OFF the allowlist, whatever the subcommand: what git runs depends on files the agent can write inside
//       the folder with `Edit(<folder>/**)` (repository discovery finds a planted bare repository or `gitdir:` file whose
//       `config` sets `core.pager`/`core.fsmonitor`/`diff.external`, `.gitattributes` names textconv/filter drivers), so
//       an approved `git status`/`log`/`diff` could become code execution. The same criterion was applied to every other
//       program: none of the remaining ones reads a configuration file from the project (`rg` reads one only when
//       `RIPGREP_CONFIG_PATH` is set, and the SDK environment is an allowlist without it, env.ts; `grep`, `find`, `ls`,
//       `cat`... read none; `file` reads magic files from the profile, which a session folder never contains);
//     - the options were checked by a DENYLIST, and `tree -o <file>`, `file -C`/`-m`, `find -fls`/`-fprint0` passed.
//       Now each program has an ALLOWLIST of options: a few flags known to only read, with a checked value where they
//       take one. Any other option — and any argument that starts with `-`, quoted or not, since the program reads it
//       as an option — means no session rule. A program with no safe option defined takes positional arguments only.
//
// What is offered: the EXACT command (no prefix rules), only when the program is on the allowlist below and every
// argument is a positional or an allowed option. For everything else, only "aprovar só desta vez". An exact rule never
// generalizes: it re-runs only that identical command, so it cannot be turned into a read of another path or into
// running an edited file. A compound command or one with a shell metacharacter is refused outright.
//
// The program name is normalized before the lookup: lower case; a Bash program may carry `.exe` (the real binary), and
// nothing else (a `cat.bat`/`cat.cmd`/`Get-Content.ps1` is a script named like a reader, not the reader); a program
// written with a path or quotes is refused (it could be an agent-planted binary named like an allowlisted one).
// PowerShell: only the read cmdlets and their built-in aliases (native programs get no rule there); the alias is folded
// to the cmdlet for the lookup, and the rule keeps the command as written, so on re-run PowerShell resolves the alias
// again — safe because the shell state does not persist between calls and `$PROFILE` is outside any session folder
// (edit-rules.ts refuses a folder that contains the user profile). The CLI matches an exact allow rule only against the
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

/** Checks the value of an option: the token right after it, or the part after `=` of a long option. */
type ValueCheck = (value: string) => boolean;

const COUNT = /^\d{1,9}$/;
/** A plain count (`head -n 20`, `tree -L 2`, `-Depth 2`). */
const isCount: ValueCheck = (v) => COUNT.test(v);
/** `tail -n N` / `-c N` also accept `+N` (from line N on). No suffix (`1K`), no sign `-`. */
const isTailCount: ValueCheck = (v) => /^\+?\d{1,9}$/.test(v);
/** A path, a name or a pattern: anything not empty that the program could not read as another option. */
const isText: ValueCheck = (v) => v.length > 0 && !v.startsWith('-');
/** A name like an `rg` file type (`ts`, `c++`). */
const isName: ValueCheck = (v) => /^[A-Za-z0-9][A-Za-z0-9_+.]{0,31}$/.test(v);
/** One of a few words, case-insensitive (PowerShell enum values). */
function oneOf(...values: readonly string[]): ValueCheck {
  const allowed = new Set(values.map((v) => v.toLowerCase()));
  return (v) => allowed.has(v.toLowerCase());
}

/**
 * Options of a program with getopt-style parsing (GNU tools, `rg`, `tree`). Everything not listed is refused:
 * - `flags`: boolean short flags, alone or combined in one token (`-l`, `-la`);
 * - `valued`: short options that take a value, written as their own token followed by the value (`-n 20`); the
 *   attached (`-n20`) and combined (`-qn 20`) forms are refused, so the value is never ambiguous;
 * - `long`: long options, boolean (`null`: `--hidden`) or with a value, which must be written with `=`
 *   (`--include=app.ts`; `--include app.ts` is refused);
 * - `numericCount`: the obsolete `-20` of `head`/`tail` (= `-n 20`).
 */
interface GetoptOptions {
  readonly style: 'getopt';
  readonly flags?: string;
  readonly valued?: ReadonlyMap<string, ValueCheck>;
  readonly long?: ReadonlyMap<string, ValueCheck | null>;
  readonly numericCount?: boolean;
}

/**
 * Options that are whole words after one dash (`find -name x`, PowerShell `-Path x`): a switch (`null`) or an option
 * whose value is the next token. Only the exact names: no abbreviation (`-Rec`), no alias (`-s`), no `-Path:x` form.
 */
interface WordOptions {
  readonly style: 'word';
  readonly ignoreCase: boolean;
  readonly options: ReadonlyMap<string, ValueCheck | null>;
}

type OptionSpec = GetoptOptions | WordOptions;

/** A reader with no safe option defined: positional arguments only. */
const POSITIONAL_ONLY: GetoptOptions = { style: 'getopt' };

function getopt(spec: Omit<GetoptOptions, 'style'>): GetoptOptions {
  return { style: 'getopt', ...spec };
}

/**
 * Bash readers and their allowed options. None of these options runs a program, writes a file or changes where the
 * output goes; the options that do (`tree -o`, `file -C`/`-m`/`-z`, `find -exec`/`-delete`/`-fls`/`-fprint*`, `rg
 * --pre`/`-z`/`--hostname-bin`, `tail -f`...) are simply not listed. `git` is not here at all (see the header).
 */
const BASH_READERS: ReadonlyMap<string, OptionSpec> = new Map<string, OptionSpec>([
  ['ls', getopt({ flags: 'laAhR1tSrd' })],
  ['cat', getopt({ flags: 'n' })],
  [
    'head',
    getopt({
      valued: new Map([
        ['n', isCount],
        ['c', isCount],
      ]),
      numericCount: true,
    }),
  ],
  [
    'tail',
    getopt({
      valued: new Map([
        ['n', isTailCount],
        ['c', isTailCount],
      ]),
      numericCount: true,
    }),
  ],
  ['wc', getopt({ flags: 'lwcm' })],
  ['stat', POSITIONAL_ONLY],
  ['pwd', POSITIONAL_ONLY],
  ['echo', POSITIONAL_ONLY],
  ['which', getopt({ flags: 'a' })],
  ['file', getopt({ flags: 'biL', long: new Map([['--mime-type', null]]) })],
  [
    'du',
    getopt({
      flags: 'sahck',
      valued: new Map([['d', isCount]]),
      long: new Map([['--max-depth', isCount]]),
    }),
  ],
  ['df', getopt({ flags: 'hkT' })],
  ['tree', getopt({ flags: 'ad', valued: new Map([['L', isCount]]) })],
  [
    'grep',
    getopt({
      flags: 'rnilcvEFw',
      long: new Map([
        ['--include', isText],
        ['--exclude', isText],
        ['--exclude-dir', isText],
      ]),
    }),
  ],
  [
    'rg',
    getopt({
      flags: 'inlcvwFSs',
      valued: new Map([
        ['g', isText],
        ['t', isName],
      ]),
      long: new Map<string, ValueCheck | null>([
        ['--glob', isText],
        ['--type', isName],
        ['--hidden', null],
        ['--files', null],
      ]),
    }),
  ],
  [
    'find',
    {
      style: 'word',
      ignoreCase: false,
      options: new Map<string, ValueCheck>([
        ['-name', isText],
        ['-iname', isText],
        ['-path', isText],
        ['-type', (v) => /^[fdl]$/.test(v)],
        ['-maxdepth', isCount],
        ['-mindepth', isCount],
        // `-size -10k` and `-mtime -7` are "less than": here a leading `-` is part of the value, as find reads it.
        ['-size', (v) => /^[+-]?\d{1,12}[bcwkMG]?$/.test(v)],
        ['-mtime', (v) => /^[+-]?\d{1,6}$/.test(v)],
      ]),
    },
  ],
]);

/** PowerShell common parameter allowed on the cmdlets that often report "not found" / "access denied". */
const ERROR_ACTION = oneOf('SilentlyContinue', 'Continue', 'Stop', 'Ignore');

function psParameters(entries: readonly (readonly [string, ValueCheck | null])[]): WordOptions {
  return {
    style: 'word',
    ignoreCase: true,
    options: new Map(
      entries.map(([name, check]): [string, ValueCheck | null] => [name.toLowerCase(), check]),
    ),
  };
}

/**
 * PowerShell read cmdlets (lower case) and their allowed named parameters; positional arguments bind to `-Path` (and
 * `-Filter`, `-Pattern`, `-Property`). `-Force` only where it just shows hidden items (Get-ChildItem, Get-Item), not on
 * Get-Content. Not listed, so refused: `-Wait`, `-Stream`, `-Include`/`-Exclude`, `-Encoding`, `-OutVariable`...
 */
const PS_READERS: ReadonlyMap<string, OptionSpec> = new Map<string, OptionSpec>([
  [
    'get-content',
    psParameters([
      ['-Path', isText],
      ['-LiteralPath', isText],
      ['-TotalCount', isCount],
      ['-Head', isCount],
      ['-Tail', isCount],
      ['-Raw', null],
      ['-ErrorAction', ERROR_ACTION],
    ]),
  ],
  [
    'get-childitem',
    psParameters([
      ['-Path', isText],
      ['-LiteralPath', isText],
      ['-Filter', isText],
      ['-Recurse', null],
      ['-Depth', isCount],
      ['-Force', null],
      ['-File', null],
      ['-Directory', null],
      ['-Name', null],
      ['-ErrorAction', ERROR_ACTION],
    ]),
  ],
  [
    'test-path',
    psParameters([
      ['-Path', isText],
      ['-LiteralPath', isText],
      ['-PathType', oneOf('Leaf', 'Container', 'Any')],
    ]),
  ],
  ['get-location', psParameters([])],
  [
    'get-item',
    psParameters([
      ['-Path', isText],
      ['-LiteralPath', isText],
      ['-Force', null],
      ['-ErrorAction', ERROR_ACTION],
    ]),
  ],
  [
    'select-string',
    psParameters([
      ['-Path', isText],
      ['-LiteralPath', isText],
      ['-Pattern', isText],
      ['-SimpleMatch', null],
      ['-CaseSensitive', null],
      ['-ErrorAction', ERROR_ACTION],
    ]),
  ],
  ['measure-object', psParameters([])],
]);

/** PowerShell built-in aliases of the allowlisted cmdlets (`Get-Alias`), folded before the lookup. */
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

/** The options of the program, or `undefined` when it is not a reader of that shell (see the header). */
function readerOptions(shell: ShellTool, program: string): OptionSpec | undefined {
  const key = program.toLowerCase();
  if (shell === 'PowerShell') return PS_READERS.get(PS_READ_ALIASES.get(key) ?? key);
  return BASH_READERS.get(key.endsWith('.exe') ? key.slice(0, -4) : key);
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

/** How many tokens after a getopt-style option it takes (0 or 1), or `undefined` when the option is refused. */
function getoptOption(
  spec: GetoptOptions,
  text: string,
  next: string | undefined,
): 0 | 1 | undefined {
  if (text.startsWith('--')) {
    const eq = text.indexOf('=');
    const check = spec.long?.get(eq === -1 ? text : text.slice(0, eq));
    if (check === undefined) return undefined;
    if (check === null) return eq === -1 ? 0 : undefined;
    return eq !== -1 && check(text.slice(eq + 1)) ? 0 : undefined;
  }
  const body = text.slice(1);
  if (spec.numericCount === true && COUNT.test(body)) return 0;
  const valued = body.length === 1 ? spec.valued?.get(body) : undefined;
  if (valued !== undefined) return next !== undefined && valued(next) ? 1 : undefined;
  // Combined boolean flags (`-lah`): every character must be one of them (a non-ASCII unit never is).
  const flags = spec.flags ?? '';
  if (body.length === 0) return undefined;
  for (let i = 0; i < body.length; i += 1) {
    if (!flags.includes(body.charAt(i))) return undefined;
  }
  return 0;
}

/** How many tokens after a word option it takes (0 or 1), or `undefined` when the option is refused. */
function wordOption(spec: WordOptions, text: string, next: string | undefined): 0 | 1 | undefined {
  const check = spec.options.get(spec.ignoreCase ? text.toLowerCase() : text);
  if (check === undefined) return undefined;
  if (check === null) return 0;
  return next !== undefined && check(next) ? 1 : undefined;
}

/**
 * Whether every argument is a positional or an option the program's allowlist permits (with a valid value). An
 * argument that starts with `-` is an option whether or not it was quoted (`"-o"` and `\-o` reach the program as `-o`),
 * and so is a lone `-` (stdin) or `--`: none of them is listed, so they are refused.
 */
function argumentsAllowed(spec: OptionSpec, args: readonly Token[]): boolean {
  for (let i = 0; i < args.length; i += 1) {
    const text = args[i]?.text ?? '';
    if (!text.startsWith('-')) continue;
    const next = args[i + 1]?.text;
    const taken =
      spec.style === 'getopt' ? getoptOption(spec, text, next) : wordOption(spec, text, next);
    if (taken === undefined) return false;
    i += taken;
  }
  return true;
}

/**
 * The rule of "aprovar para a sessão" for a Bash/PowerShell command (see the header): the EXACT command, and only when
 * the program is a reader of the allowlist and each argument is a positional or one of its allowed options.
 * `undefined` for anything else (default-deny): a program off the allowlist (`git` included), an option off the
 * program's list or with a bad value, a compound command or a metacharacter, a program called by a path or with a
 * script suffix, a quoted or assigned program.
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
  const spec = readerOptions(toolName, first.text);
  if (spec === undefined || !argumentsAllowed(spec, words.slice(1))) return undefined;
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
