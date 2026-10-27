// Executable reference of docs/design/ux/baloes.json (tool → scene balloon). It exists to prove that the dictionary is
// complete and mechanically implementable: the test runs every example of the JSON through it. The production
// implementation lives in packages/core (lead-backend) and must produce the same outputs for the same examples.

export type Phase =
  | 'tool'
  | 'tool-error'
  | 'thinking'
  | 'waiting-permission'
  | 'needs-you'
  | 'paused'
  | 'stopped'
  | 'idle'
  | 'sleeping'
  | 'carrying'
  | 'delivered'
  | 'celebrating-wave'
  | 'celebrating-project'
  | 'compacting'
  | 'reading-prompt'
  | 'reading-message'
  | 'ended';

export interface BalloonInput {
  phase: Phase;
  tool?: string;
  target?: string;
  projectDir?: string | null;
  /** Team name of the agent that receives the report (carrying/delivered). */
  parent?: string;
}

export interface BalloonOutput {
  rule: string;
  text: string | null;
  balloon: 'speech' | 'thought' | 'status' | 'none';
  animation: string;
  category: string;
  sound: string | null;
}

interface Rule {
  id: string;
  match: { phase: Phase; tool?: string[]; toolPattern?: string };
  template: string | null;
  fallbackTemplate?: string;
  fromCommandClass?: boolean;
  balloon: BalloonOutput['balloon'];
  animation: string;
  category: string;
  sound: string | null;
}

interface CommandMatcher {
  program?: string[];
  args0?: string[];
  anyArg?: string[];
  script?: string[];
}

interface CommandClass {
  id: string;
  text: string;
  category: string;
  match: CommandMatcher[];
}

export interface BalloonDictionary {
  maxChars: number;
  ellipsis: string;
  extraction: {
    stripRanges: string[];
    redactedMarker: string;
    file: { minSegmentsForElision: number; extensionPattern: string };
    domain: { schemes: string[]; stripPrefix: string };
    program: { pattern: string; extensions: string[] };
    server: { pluginPrefix: string; connectorPattern: string; pattern: string };
    skill: { pattern: string };
    tool: { pattern: string };
  };
  badgeLabels: Record<string, string>;
  commandParsing: {
    separators: string[];
    assignments: string[];
    trivial: string[];
    wrappers: string[];
    execWrappers: Record<string, string[]>;
    shellWrappers: Record<string, string[]>;
    runners: string[];
    runnerSubcommands: string[];
    flagsWithValue: string[];
    knownBinaries: string[];
  };
  commandClasses: CommandClass[];
  genericCommand: { template: string; fallbackTemplate: string; category: string };
  rules: Rule[];
}

const ESC = String.fromCharCode(0x1b);
const ANSI = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]|${ESC}[@-_]`, 'g');

function rangeRegex(ranges: string[]): RegExp {
  const parts = ranges.map((r) => {
    const [a, b] = r.split('-').map((x) => `\\u{${x.replace('U+', '')}}`);
    return b === undefined ? (a ?? '') : `${a ?? ''}-${b}`;
  });
  return new RegExp(`[${parts.join('')}]`, 'gu');
}

export function createBalloonMapper(
  dict: BalloonDictionary,
): (input: BalloonInput) => BalloonOutput {
  const strip = rangeRegex(dict.extraction.stripRanges);
  const { ellipsis, maxChars } = dict;
  const chars = (s: string): string[] => Array.from(s);
  const length = (s: string): number => chars(s).length;
  const truncateEnd = (s: string, budget: number): string =>
    length(s) <= budget
      ? s
      : `${chars(s)
          .slice(0, Math.max(0, budget - 1))
          .join('')}${ellipsis}`;
  const truncateStart = (s: string, budget: number): string =>
    length(s) <= budget
      ? s
      : `${ellipsis}${chars(s)
          .slice(length(s) - (budget - 1))
          .join('')}`;

  const clean = (raw: string | undefined): string | null => {
    if (raw === undefined) return null;
    const s = raw.replace(ANSI, '').replace(strip, '').replace(/\s+/g, ' ').trim();
    return s === '' ? null : s;
  };
  const redacted = (s: string): boolean => s.includes(dict.extraction.redactedMarker);

  const middleTruncate = (name: string, budget: number): string => {
    if (length(name) <= budget) return name;
    const all = chars(name);
    const ext = new RegExp(dict.extraction.file.extensionPattern).exec(name)?.[0] ?? '';
    const available = budget - 1;
    const tail = Math.min(all.length, Math.max(Math.ceil(available / 2), length(ext) + 1));
    const head = available - tail;
    return `${all.slice(0, head).join('')}${ellipsis}${all.slice(all.length - tail).join('')}`;
  };

  const file = (
    target: string | undefined,
    projectDir: string | null | undefined,
    budget: number,
  ): string | null => {
    const s = clean(target);
    if (s === null || redacted(s)) return null;
    const path = s.replaceAll('\\', '/');
    const isAbsolute = /^[A-Za-z]:\//.test(path) || path.startsWith('/');
    let relative: string | null = null;
    if (!isAbsolute) relative = path.replace(/^(\.\/)+/, '');
    else if (projectDir) {
      const root = projectDir.replaceAll('\\', '/').replace(/\/+$/, '');
      if (path.toLowerCase().startsWith(`${root.toLowerCase()}/`))
        relative = path.slice(root.length + 1);
    }
    const segments = (relative ?? path).split('/').filter((x) => x !== '');
    const basename = segments.at(-1) ?? '';
    if (basename === '') return null;
    if (relative !== null && !relative.split('/').includes('..')) {
      if (length(relative) <= budget) return relative;
      const first = segments[0] ?? '';
      if (segments.length >= dict.extraction.file.minSegmentsForElision) {
        const elided = `${first}/${ellipsis}/${basename}`;
        if (length(elided) <= budget) return elided;
      }
    }
    return middleTruncate(basename, budget);
  };

  const domain = (target: string | undefined, budget: number): string | null => {
    const s = clean(target);
    if (s === null || redacted(s)) return null;
    let url: URL;
    try {
      url = new URL(s);
    } catch {
      return null;
    }
    if (!dict.extraction.domain.schemes.includes(url.protocol)) return null;
    let host = url.hostname.toLowerCase();
    if (host.startsWith(dict.extraction.domain.stripPrefix))
      host = host.slice(dict.extraction.domain.stripPrefix.length);
    return host === '' ? null : truncateStart(host, budget);
  };

  // ---- command parsing
  const p = dict.commandParsing;
  const lower = (xs: string[]): Set<string> => new Set(xs.map((x) => x.toLowerCase()));
  const trivial = lower(p.trivial);
  const wrappers = lower(p.wrappers);
  const runners = lower(p.runners);
  const runnerSub = lower(p.runnerSubcommands);
  const flagsWithValue = new Set(p.flagsWithValue);
  const known = lower(p.knownBinaries);

  const tokenize = (command: string): string[][] => {
    const segments: string[][] = [[]];
    let current = '';
    let quote: string | null = null;
    const push = (): void => {
      if (current !== '') segments.at(-1)?.push(current);
      current = '';
    };
    for (let i = 0; i < command.length; i++) {
      const ch = command.charAt(i);
      if (quote !== null) {
        if (ch === quote) quote = null;
        else current += ch;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      const sep = p.separators.find((x) => command.startsWith(x, i));
      if (sep !== undefined) {
        push();
        segments.push([]);
        i += sep.length - 1;
        continue;
      }
      if (/\s/.test(ch)) push();
      else current += ch;
    }
    push();
    return segments.filter((seg) => seg.length > 0);
  };

  const programName = (token: string): string => {
    let name = token.split(/[\\/]/).at(-1) ?? '';
    for (const ext of dict.extraction.program.extensions) {
      if (name.toLowerCase().endsWith(ext)) name = name.slice(0, -ext.length);
    }
    return name;
  };

  const assignments = p.assignments.map((x) => new RegExp(x, 'i'));
  const isAssignment = (t: string): boolean => assignments.some((re) => re.test(t));

  /** Strips assignments and wrappers; returns [program, ...args] of the first non-trivial segment. */
  const resolveSegment = (tokens: string[]): string[] | null => {
    let rest = [...tokens];
    for (let guard = 0; guard < 8; guard++) {
      while (rest.length > 0 && isAssignment(rest[0] ?? '')) rest = rest.slice(1);
      const head = rest[0];
      if (head === undefined) return null;
      const name = programName(head).toLowerCase();
      if (name === '&' || wrappers.has(name)) {
        rest = rest.slice(1);
        continue;
      }
      const shellFlags = p.shellWrappers[name];
      if (shellFlags !== undefined) {
        rest = rest.slice(1).filter((t) => !t.startsWith('-') && !t.startsWith('/'));
        if (rest.length === 1 && /\s/.test(rest[0] ?? '')) {
          const inner = tokenize(rest[0] ?? '')
            .map(resolveSegment)
            .find((x) => x !== null);
          return inner ?? null;
        }
        continue;
      }
      const exec = p.execWrappers[name];
      if (exec?.includes((rest[1] ?? '').toLowerCase())) {
        rest = rest.slice(2);
        continue;
      }
      if (exec?.includes('')) {
        rest = rest.slice(1);
        continue;
      }
      return rest;
    }
    return rest;
  };

  const classify = (command: string | undefined): { text: string; category: string } => {
    const s = clean(command);
    const generic = dict.genericCommand;
    if (s === null) return { text: generic.fallbackTemplate, category: generic.category };
    const segments = tokenize(s)
      .map(resolveSegment)
      .filter((seg): seg is string[] => seg !== null && seg.length > 0)
      .filter((seg) => !trivial.has(programName(seg[0] ?? '').toLowerCase()));
    const first = segments[0];
    if (first === undefined) return { text: generic.fallbackTemplate, category: generic.category };
    let program = programName(first[0] ?? '');
    let args = first.slice(1);
    let script: string | null = null;
    // A runner (npm/pnpm/yarn/bun/turbo) runs a script/task or a known binary.
    for (let guard = 0; guard < 3 && runners.has(program.toLowerCase()); guard++) {
      const positional: string[] = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i] ?? '';
        if (a.startsWith('-')) {
          if (flagsWithValue.has(a)) i++;
          continue;
        }
        positional.push(a);
      }
      const [a0, a1] = positional;
      if (a0 !== undefined && known.has(a0.toLowerCase())) {
        const index = args.indexOf(a0);
        program = a0;
        args = args.slice(index + 1);
        script = null;
        continue;
      }
      script = a0 !== undefined && runnerSub.has(a0.toLowerCase()) ? (a1 ?? null) : (a0 ?? null);
      if (a0 !== undefined && ['install', 'i', 'ci', 'add'].includes(a0.toLowerCase())) script = a0;
      if (a0 === undefined && ['yarn', 'bun'].includes(program.toLowerCase())) script = 'install';
      break;
    }
    const lowerProgram = program.toLowerCase();
    const args0 = args.find((a) => !a.startsWith('-'))?.toLowerCase();
    const scriptName = script?.toLowerCase() ?? null;
    const scriptMatches = (patterns: string[]): boolean =>
      scriptName !== null &&
      patterns.some((pat) =>
        pat.endsWith('*') ? scriptName.startsWith(pat.slice(0, -1)) : scriptName === pat,
      );
    for (const cls of dict.commandClasses) {
      const hit = cls.match.some((m) => {
        if (m.script !== undefined) return runners.has(lowerProgram) && scriptMatches(m.script);
        if (m.program !== undefined && !m.program.includes(lowerProgram)) return false;
        if (m.args0 !== undefined && (args0 === undefined || !m.args0.includes(args0)))
          return false;
        if (m.anyArg !== undefined && !args.some((a) => m.anyArg?.includes(a))) return false;
        return m.program !== undefined;
      });
      if (hit) return { text: cls.text, category: cls.category };
    }
    const safe = new RegExp(dict.extraction.program.pattern);
    if (!safe.test(program) || redacted(program) || /redacted/i.test(program)) {
      return { text: generic.fallbackTemplate, category: generic.category };
    }
    const budget = maxChars - length(generic.template.replace('{program}', ''));
    return {
      text: generic.template.replace('{program}', truncateEnd(program, budget)),
      category: generic.category,
    };
  };

  // ---- other placeholders
  const serverLabel = (tool: string): string | null => {
    const match = /^mcp__(.+?)__/.exec(tool);
    let server = match?.[1] ?? null;
    if (server === null) return null;
    if (new RegExp(dict.extraction.server.connectorPattern).test(server)) return null;
    if (server.startsWith(dict.extraction.server.pluginPrefix)) {
      server = server.slice(dict.extraction.server.pluginPrefix.length).split('_')[0] ?? '';
    }
    return new RegExp(dict.extraction.server.pattern).test(server) ? server : null;
  };
  const toolLabel = (tool: string | undefined): string | null => {
    if (tool === undefined) return null;
    if (tool.startsWith('mcp__')) return serverLabel(tool);
    return new RegExp(dict.extraction.tool.pattern).test(tool) ? tool : null;
  };
  const skillLabel = (target: string | undefined): string | null => {
    const s = clean(target);
    if (s === null || redacted(s) || !new RegExp(dict.extraction.skill.pattern).test(s))
      return null;
    return s.includes(':') ? (s.split(':').at(-1) ?? null) : s;
  };
  const agentLabel = (target: string | undefined, budget: number): string | null => {
    const s = clean(target);
    if (s === null) return null;
    const badge = dict.badgeLabels[s];
    if (badge === undefined) return null;
    return length(s) <= budget ? s : badge;
  };

  const fill = (template: string, input: BalloonInput): string | null => {
    const placeholder = /\{(\w+)\}/.exec(template)?.[1];
    if (placeholder === undefined) return template;
    const budget = maxChars - length(template.replace(`{${placeholder}}`, ''));
    let value: string | null = null;
    switch (placeholder) {
      case 'file':
        value = file(input.target, input.projectDir, budget);
        break;
      case 'domain':
        value = domain(input.target, budget);
        break;
      case 'agent':
        value = agentLabel(input.target, budget);
        break;
      case 'parent':
        value =
          input.parent !== undefined && dict.badgeLabels[input.parent] !== undefined
            ? input.parent
            : null;
        break;
      case 'server':
        value = input.tool === undefined ? null : serverLabel(input.tool);
        break;
      case 'skill':
        value = skillLabel(input.target);
        break;
      case 'tool':
        value = toolLabel(input.tool);
        break;
      default:
        throw new Error(`Unknown placeholder {${placeholder}}`);
    }
    if (value === null) return null;
    return template.replace(`{${placeholder}}`, truncateEnd(value, budget));
  };

  return (input) => {
    const rule = dict.rules.find((r) => {
      if (r.match.phase !== input.phase) return false;
      if (
        r.match.tool !== undefined &&
        (input.tool === undefined || !r.match.tool.includes(input.tool))
      )
        return false;
      if (
        r.match.toolPattern !== undefined &&
        !new RegExp(r.match.toolPattern).test(input.tool ?? '')
      )
        return false;
      return true;
    });
    if (rule === undefined) throw new Error(`No rule for ${JSON.stringify(input)}`);
    let text: string | null = null;
    let category = rule.category;
    if (rule.fromCommandClass === true) {
      const c = classify(input.target);
      text = c.text;
      category = c.category;
    } else if (rule.template !== null) {
      text = fill(rule.template, input) ?? rule.fallbackTemplate ?? null;
    }
    if (text !== null && length(text) > maxChars) text = truncateEnd(text, maxChars);
    return {
      rule: rule.id,
      text,
      balloon: rule.balloon,
      animation: rule.animation,
      category,
      sound: rule.sound,
    };
  };
}
