/**
 * Command classification for the `Bash` / `PowerShell` balloon (docs/design/ux/baloes.md §7).
 * The command is only ever mapped to a class text of the dictionary or to "Rodando <program>": arguments never leave
 * this module.
 */
import type { BalloonDictionary } from './dictionary.ts';
import type { TextTools } from './text.ts';

export interface CommandBalloon {
  text: string;
  category: string;
}

type Matcher = BalloonDictionary['commandClasses'][number]['match'][number];

/** Classifies a command into `{ text, category }` within `budget` code points. */
export type CommandClassifier = (command: string | undefined, budget: number) => CommandBalloon;

const INSTALL_SCRIPTS = new Set(['install', 'i', 'ci', 'add']);
const BARE_INSTALLERS = new Set(['yarn', 'bun']);
const MAX_WRAPPER_DEPTH = 8;
const MAX_RUNNER_DEPTH = 3;

function lowerSet(values: readonly string[]): Set<string> {
  return new Set(values.map((value) => value.toLowerCase()));
}

function lowerMap(
  record: Readonly<Record<string, readonly string[]>>,
): Map<string, readonly string[]> {
  return new Map(Object.entries(record).map(([key, value]) => [key.toLowerCase(), value]));
}

export function createCommandClassifier(
  dict: BalloonDictionary,
  tools: TextTools,
): CommandClassifier {
  const parsing = dict.commandParsing;
  const generic = dict.genericCommand;
  const trivial = lowerSet(parsing.trivial);
  const wrappers = lowerSet(parsing.wrappers);
  const runners = lowerSet(parsing.runners);
  const runnerSubcommands = lowerSet(parsing.runnerSubcommands);
  const flagsWithValue = new Set(parsing.flagsWithValue);
  const knownBinaries = lowerSet(parsing.knownBinaries);
  // Maps, not plain objects: a program called "constructor" or "__proto__" must not be taken for a wrapper.
  const execWrappers = lowerMap(parsing.execWrappers);
  const shellWrappers = lowerMap(parsing.shellWrappers);
  const assignments = parsing.assignments.map((source) => new RegExp(source, 'i'));
  const safeProgram = new RegExp(dict.extraction.program.pattern);
  const programExtensions = dict.extraction.program.extensions;

  const isAssignment = (token: string): boolean =>
    assignments.some((pattern) => pattern.test(token));

  /** Splits into segments (by the dictionary separators) of tokens, honouring single and double quotes. */
  const tokenize = (command: string): string[][] => {
    const segments: string[][] = [[]];
    let current = '';
    let quote: string | null = null;
    const push = (): void => {
      if (current !== '') segments.at(-1)?.push(current);
      current = '';
    };
    for (let index = 0; index < command.length; index++) {
      const char = command.charAt(index);
      if (quote !== null) {
        if (char === quote) quote = null;
        else current += char;
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        continue;
      }
      const separator = parsing.separators.find((candidate) =>
        command.startsWith(candidate, index),
      );
      if (separator !== undefined) {
        push();
        segments.push([]);
        index += separator.length - 1;
        continue;
      }
      if (/\s/.test(char)) push();
      else current += char;
    }
    push();
    return segments.filter((segment) => segment.length > 0);
  };

  /** Token -> program name: no folder, no extension of the dictionary. */
  const programName = (token: string): string => {
    let name = token.split(/[\\/]/).at(-1) ?? '';
    for (const extension of programExtensions) {
      if (name.toLowerCase().endsWith(extension)) name = name.slice(0, -extension.length);
    }
    return name;
  };

  /** Drops assignments and wrappers; returns [program, ...args] of the segment, or null when nothing remains. */
  const resolveSegment = (tokens: readonly string[]): string[] | null => {
    let rest = [...tokens];
    for (let depth = 0; depth < MAX_WRAPPER_DEPTH; depth++) {
      while (rest.length > 0 && isAssignment(rest[0] ?? '')) rest = rest.slice(1);
      const head = rest[0];
      if (head === undefined) return null;
      const name = programName(head).toLowerCase();
      if (name === '&' || wrappers.has(name)) {
        rest = rest.slice(1);
        continue;
      }
      if (shellWrappers.has(name)) {
        rest = rest.slice(1).filter((token) => !token.startsWith('-') && !token.startsWith('/'));
        const [only] = rest;
        if (rest.length === 1 && only !== undefined && /\s/.test(only)) {
          // `cmd /c "npm run build"`: the quoted text is analysed again.
          return (
            tokenize(only)
              .map(resolveSegment)
              .find((inner) => inner !== null) ?? null
          );
        }
        continue;
      }
      const executors = execWrappers.get(name);
      if (executors?.includes((rest[1] ?? '').toLowerCase()) === true) {
        rest = rest.slice(2);
        continue;
      }
      if (executors?.includes('') === true) {
        rest = rest.slice(1);
        continue;
      }
      return rest;
    }
    return rest;
  };

  const scriptMatches = (script: string | null, patterns: readonly string[]): boolean =>
    script !== null &&
    patterns.some((pattern) =>
      pattern.endsWith('*') ? script.startsWith(pattern.slice(0, -1)) : script === pattern,
    );

  const matches = (
    matcher: Matcher,
    program: string,
    args: readonly string[],
    args0: string | undefined,
    script: string | null,
  ): boolean => {
    if (matcher.script !== undefined)
      return runners.has(program) && scriptMatches(script, matcher.script);
    if (!matcher.program?.includes(program)) return false;
    if (matcher.args0 !== undefined && (args0 === undefined || !matcher.args0.includes(args0)))
      return false;
    if (matcher.anyArg !== undefined && !args.some((arg) => matcher.anyArg?.includes(arg) === true))
      return false;
    return true;
  };

  return (command, budget) => {
    const fallback: CommandBalloon = { text: generic.fallbackTemplate, category: generic.category };
    const cleaned = tools.cleanCommand(command);
    if (cleaned === null) return fallback;

    const first = tokenize(cleaned)
      .map(resolveSegment)
      .filter((segment): segment is string[] => segment !== null && segment.length > 0)
      .find((segment) => !trivial.has(programName(segment[0] ?? '').toLowerCase()));
    if (first === undefined) return fallback;

    let program = programName(first[0] ?? '');
    let args = first.slice(1);
    let script: string | null = null;

    // A runner (npm/pnpm/yarn/bun/turbo) runs a script/task or a known binary.
    for (let depth = 0; depth < MAX_RUNNER_DEPTH && runners.has(program.toLowerCase()); depth++) {
      const positional: string[] = [];
      for (let index = 0; index < args.length; index++) {
        const arg = args[index] ?? '';
        if (arg.startsWith('-')) {
          if (flagsWithValue.has(arg)) index++;
          continue;
        }
        positional.push(arg);
      }
      const [a0, a1] = positional;
      if (a0 !== undefined && knownBinaries.has(a0.toLowerCase())) {
        program = a0;
        args = args.slice(args.indexOf(a0) + 1);
        script = null;
        continue;
      }
      script =
        a0 !== undefined && runnerSubcommands.has(a0.toLowerCase()) ? (a1 ?? null) : (a0 ?? null);
      if (a0 !== undefined && INSTALL_SCRIPTS.has(a0.toLowerCase())) script = a0;
      if (a0 === undefined && BARE_INSTALLERS.has(program.toLowerCase())) script = 'install';
      break;
    }

    const lowerProgram = program.toLowerCase();
    const args0 = args.find((arg) => !arg.startsWith('-'))?.toLowerCase();
    const lowerScript = script?.toLowerCase() ?? null;

    for (const cls of dict.commandClasses) {
      if (cls.match.some((matcher) => matches(matcher, lowerProgram, args, args0, lowerScript))) {
        return { text: cls.text, category: cls.category };
      }
    }

    if (!safeProgram.test(program) || tools.isRedacted(program) || /redacted/i.test(program))
      return fallback;
    const room = budget - tools.length(generic.template.replace('{program}', ''));
    return {
      text: generic.template.replace('{program}', () => tools.truncateEnd(program, room)),
      category: generic.category,
    };
  };
}
