// ICU MessageFormat subset used by docs/design/ux/microcopy.md: `{name}` and `{name, plural, =N {…} one {…} other {…}}`
// (`#` inside a plural branch is the number, formatted in pt-BR). Nothing else exists in the microcopy; anything
// unknown is left as written so a typo is visible instead of silent.

export type MessageParams = Readonly<Record<string, string | number>>;

const PLURAL_RULES = new Intl.PluralRules('pt-BR');
const NUMBER = new Intl.NumberFormat('pt-BR');

interface Parsed {
  /** Index just after the closing brace. */
  readonly end: number;
  readonly text: string;
}

function matchingBrace(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parsePlural(body: string, params: MessageParams): string | null {
  const head = /^\s*([\w-]+)\s*,\s*plural\s*,/.exec(body);
  if (!head) return null;
  const name = head[1] ?? '';
  const raw = params[name];
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return null;
  const branches = new Map<string, string>();
  let i = head[0].length;
  while (i < body.length) {
    const selector = /^\s*(=\d+|zero|one|two|few|many|other)\s*\{/.exec(body.slice(i));
    if (!selector) break;
    const open = i + selector[0].length - 1;
    const close = matchingBrace(body, open);
    if (close < 0) return null;
    branches.set(selector[1] ?? '', body.slice(open + 1, close));
    i = close + 1;
  }
  const chosen = branches.get(`=${String(n)}`) ?? branches.get(PLURAL_RULES.select(n)) ?? branches.get('other');
  if (chosen === undefined) return null;
  return format(chosen.replaceAll('#', NUMBER.format(n)), params);
}

function formatOne(src: string, start: number, params: MessageParams): Parsed {
  const close = matchingBrace(src, start);
  if (close < 0) return { end: src.length, text: src.slice(start) };
  const body = src.slice(start + 1, close);
  const plural = parsePlural(body, params);
  if (plural !== null) return { end: close + 1, text: plural };
  const value = params[body.trim()];
  if (value !== undefined) {
    return { end: close + 1, text: typeof value === 'number' ? NUMBER.format(value) : value };
  }
  return { end: close + 1, text: src.slice(start, close + 1) };
}

/** Formats an already-resolved message template. */
export function format(template: string, params: MessageParams = {}): string {
  let out = '';
  let i = 0;
  while (i < template.length) {
    const open = template.indexOf('{', i);
    if (open < 0) {
      out += template.slice(i);
      break;
    }
    out += template.slice(i, open);
    const parsed = formatOne(template, open, params);
    out += parsed.text;
    i = parsed.end;
  }
  return out;
}
