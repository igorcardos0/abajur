// ORÁCULO DE TESTE (SEC-034). Cópia literal do parser de Markdown anterior à correção linear, mantida só para o teste
// diferencial (markdown-parse.differential.test.ts): em entradas pequenas a saída do parser novo tem de ser idêntica.
// Quadrático em entradas grandes DE PROPÓSITO: nunca importe este arquivo fora de testes.
// Safe Markdown parser (SR-105, SR-109; docs/design/ux/README.md section 8 item 3). Written for this app on purpose:
// the output is a small typed AST with an ALLOWLIST of node kinds, so nothing the author writes can become markup.
//   blocks : paragraph, heading (levels 1-4, rendered two levels lower), fenced code, blockquote, lists, table.
//   inlines: text, code, strong, emphasis, link (https only), remote image (as a text link), line break.
// Raw HTML is never interpreted: `<script>` is just text. Links other than `https:` (javascript:, data:, http:,
// file:, relative, userinfo in the URL) degrade to plain text. No dependency; bounded recursion.

export type Inline =
  | { readonly t: 'text'; readonly v: string }
  | { readonly t: 'code'; readonly v: string }
  | { readonly t: 'strong'; readonly c: readonly Inline[] }
  | { readonly t: 'em'; readonly c: readonly Inline[] }
  | {
      readonly t: 'link';
      readonly href: string;
      readonly host: string;
      readonly c: readonly Inline[];
    }
  | {
      readonly t: 'image';
      readonly alt: string;
      readonly href: string | null;
      readonly shown: string;
    }
  | { readonly t: 'br' };

export type Block =
  | { readonly t: 'p'; readonly c: readonly Inline[] }
  | { readonly t: 'h'; readonly level: 3 | 4 | 5 | 6; readonly c: readonly Inline[] }
  | { readonly t: 'code'; readonly lang: string; readonly v: string }
  | { readonly t: 'quote'; readonly c: readonly Block[] }
  | {
      readonly t: 'list';
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly (readonly Block[])[];
    }
  | {
      readonly t: 'table';
      readonly head: readonly (readonly Inline[])[];
      readonly rows: readonly (readonly (readonly Inline[])[])[];
      readonly align: readonly ('left' | 'center' | 'right' | null)[];
    };

const MAX_DEPTH = 8;

// ------------------------------------------------------------------------------------------- URLs

export interface SafeLink {
  readonly href: string;
  /** ASCII (punycode) host shown next to the link text. */
  readonly host: string;
}

/** `https:` only, no credentials, a real host. Anything else is not a link. */
export function safeHttpsLink(raw: string): SafeLink | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.hostname === ''
  ) {
    return null;
  }
  return { href: url.href, host: url.hostname };
}

/** "exemplo.com/…" for the text form of an image. */
function imageShown(link: SafeLink | null, raw: string): string {
  if (!link) {
    const flat = raw.trim().replaceAll(/\s+/g, ' ');
    return flat.length > 40 ? `${flat.slice(0, 39)}…` : flat;
  }
  const url = new URL(link.href);
  const rest = `${url.pathname}${url.search}`;
  return rest.length > 1 ? `${link.host}/…` : link.host;
}

// ------------------------------------------------------------------------------------------ inlines

const PUNCTUATION = '\\`*_{}[]()#+-.!|<>~"\'';

function findClosingBracket(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '\\') {
      i += 1;
    } else if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** `(url "title")` starting at `open`; returns the url text and the index after `)`. */
function parseDestination(src: string, open: number): { url: string; end: number } | null {
  if (src[open] !== '(') return null;
  let depth = 0;
  let i = open;
  for (; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '\\') i += 1;
    else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) break;
    } else if (ch === '\n' && src[i + 1] === '\n') return null;
  }
  if (depth !== 0 || i >= src.length) return null;
  let inner = src.slice(open + 1, i).trim();
  const titled = /^(\S+)\s+(?:"[^"]*"|'[^']*')$/.exec(inner);
  if (titled) inner = titled[1] ?? inner;
  if (inner.startsWith('<') && inner.endsWith('>')) inner = inner.slice(1, -1);
  return { url: inner, end: i + 1 };
}

function pushText(out: Inline[], value: string): void {
  if (!value) return;
  const last = out[out.length - 1];
  if (last?.t === 'text') out[out.length - 1] = { t: 'text', v: last.v + value };
  else out.push({ t: 'text', v: value });
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

export function parseInlines(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i] ?? '';

    if (ch === '\\' && i + 1 < src.length) {
      const next = src[i + 1] ?? '';
      if (next === '\n') {
        out.push({ t: 'br' });
        i += 2;
      } else if (PUNCTUATION.includes(next)) {
        pushText(out, next);
        i += 2;
      } else {
        pushText(out, ch);
        i += 1;
      }
      continue;
    }

    if (ch === '`') {
      let run = 1;
      while (src[i + run] === '`') run += 1;
      const fence = '`'.repeat(run);
      const close = src.indexOf(fence, i + run);
      if (close !== -1 && src[close + run] !== '`') {
        const code = src.slice(i + run, close).replaceAll('\n', ' ');
        out.push({
          t: 'code',
          v:
            code.length > 1 && code.startsWith(' ') && code.endsWith(' ')
              ? code.slice(1, -1)
              : code,
        });
        i = close + run;
        continue;
      }
      pushText(out, fence);
      i += run;
      continue;
    }

    if (ch === '!' && src[i + 1] === '[') {
      const close = findClosingBracket(src, i + 1);
      const dest = close === -1 ? null : parseDestination(src, close + 1);
      if (close !== -1 && dest) {
        const alt = src.slice(i + 2, close);
        const link = safeHttpsLink(dest.url);
        out.push({
          t: 'image',
          alt,
          href: link ? link.href : null,
          shown: imageShown(link, dest.url),
        });
        i = dest.end;
        continue;
      }
    }

    if (ch === '[') {
      const close = findClosingBracket(src, i);
      const dest = close === -1 ? null : parseDestination(src, close + 1);
      if (close !== -1 && dest && depth < MAX_DEPTH) {
        const inner = parseInlines(src.slice(i + 1, close), depth + 1);
        const link = safeHttpsLink(dest.url);
        if (link) out.push({ t: 'link', href: link.href, host: link.host, c: inner });
        else out.push(...inner);
        i = dest.end;
        continue;
      }
    }

    if (ch === '<') {
      const auto = /^<(https:\/\/[^\s<>]+)>/.exec(src.slice(i));
      if (auto) {
        const link = safeHttpsLink(auto[1] ?? '');
        if (link) {
          out.push({
            t: 'link',
            href: link.href,
            host: link.host,
            c: [{ t: 'text', v: link.href }],
          });
          i += auto[0].length;
          continue;
        }
      }
    }

    if ((ch === '*' || ch === '_') && depth < MAX_DEPTH) {
      let run = 1;
      while (src[i + run] === ch) run += 1;
      const size = Math.min(run, 2);
      const mark = ch.repeat(size);
      const after = src[i + size];
      const before = src[i - 1];
      const canOpen =
        after !== undefined && !/\s/.test(after) && !(ch === '_' && isWordChar(before));
      if (canOpen) {
        let from = i + size;
        let close = -1;
        while (from < src.length) {
          const at = src.indexOf(mark, from);
          if (at === -1) break;
          const prev = src[at - 1];
          const next = src[at + size];
          const okClose =
            prev !== undefined &&
            !/\s/.test(prev) &&
            prev !== '\\' &&
            !(ch === '_' && isWordChar(next)) &&
            src[at + size] !== ch;
          if (okClose && at > i + size) {
            close = at;
            break;
          }
          from = at + 1;
        }
        if (close !== -1) {
          const inner = parseInlines(src.slice(i + size, close), depth + 1);
          out.push(size === 2 ? { t: 'strong', c: inner } : { t: 'em', c: inner });
          i = close + size;
          continue;
        }
      }
      pushText(out, ch.repeat(run));
      i += run;
      continue;
    }

    if (ch === ' ' && src[i + 1] === ' ' && /^ {2,}\n/.exec(src.slice(i))) {
      out.push({ t: 'br' });
      i += src.slice(i).indexOf('\n') + 1;
      continue;
    }

    if (ch === '\n') {
      pushText(out, ' ');
      i += 1;
      continue;
    }

    // Plain run up to the next character that could start something.
    let end = i + 1;
    while (end < src.length && !'\\`![<*_\n '.includes(src[end] ?? '')) end += 1;
    pushText(out, src.slice(i, end));
    i = end;
  }
  return out;
}

// ------------------------------------------------------------------------------------------- blocks

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/;
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

function splitRow(line: string): string[] {
  let body = line.trim();
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '\\' && body[i + 1] === '|') {
      cell += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += ch ?? '';
    }
  }
  cells.push(cell.trim());
  return cells;
}

function startsBlock(line: string): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    HR.test(line) ||
    /^ {0,3}>/.test(line) ||
    LIST_ITEM.test(line)
  );
}

function parseList(
  lines: readonly string[],
  from: number,
  depth: number,
): { block: Block; next: number } {
  const first = LIST_ITEM.exec(lines[from] ?? '');
  const baseIndent = first?.[1]?.length ?? 0;
  const ordered = /\d/.test(first?.[2] ?? '');
  const start = ordered ? Number.parseInt(first?.[2] ?? '1', 10) : 1;
  const items: Block[][] = [];
  let i = from;
  while (i < lines.length) {
    const match = LIST_ITEM.exec(lines[i] ?? '');
    if (!match || (match[1]?.length ?? 0) !== baseIndent || /\d/.test(match[2] ?? '') !== ordered)
      break;
    const contentIndent =
      baseIndent + (match[2]?.length ?? 1) + Math.max(1, Math.min(match[3]?.length ?? 1, 4));
    const content: string[] = [match[4] ?? ''];
    i += 1;
    while (i < lines.length) {
      const line = lines[i] ?? '';
      if (line.trim() === '') {
        // A blank line continues the item only when the next non-blank line is indented under it.
        let j = i + 1;
        while (j < lines.length && (lines[j] ?? '').trim() === '') j += 1;
        const nextLine = lines[j] ?? '';
        if (j < lines.length && nextLine.search(/\S/) >= contentIndent) {
          content.push('');
          i += 1;
          continue;
        }
        break;
      }
      const indent = line.search(/\S/);
      if (indent >= contentIndent) {
        content.push(line.slice(contentIndent));
        i += 1;
      } else if (indent > baseIndent && !LIST_ITEM.test(line)) {
        content.push(line.trim());
        i += 1;
      } else {
        break;
      }
    }
    items.push(parseBlocks(content, depth + 1));
    // Skip blank lines between items of the same list.
    let j = i;
    while (j < lines.length && (lines[j] ?? '').trim() === '') j += 1;
    const nextMatch = j < lines.length ? LIST_ITEM.exec(lines[j] ?? '') : null;
    if (
      nextMatch &&
      (nextMatch[1]?.length ?? 0) === baseIndent &&
      /\d/.test(nextMatch[2] ?? '') === ordered
    ) {
      i = j;
    }
  }
  return { block: { t: 'list', ordered, start, items }, next: i };
}

export function parseBlocks(lines: readonly string[], depth = 0): Block[] {
  const blocks: Block[] = [];
  if (depth > MAX_DEPTH) {
    const text = lines.join(' ').trim();
    return text ? [{ t: 'p', c: [{ t: 'text', v: text }] }] : [];
  }
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') {
      i += 1;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1] ?? '```';
      const lang = (fence[2] ?? '').replaceAll(/[^\w+#.-]/g, '').slice(0, 24);
      const body: string[] = [];
      i += 1;
      while (i < lines.length) {
        const current = lines[i] ?? '';
        const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(current);
        if (
          close &&
          (close[1] ?? '').startsWith(marker.charAt(0)) &&
          (close[1]?.length ?? 0) >= marker.length
        ) {
          i += 1;
          break;
        }
        body.push(current);
        i += 1;
      }
      blocks.push({ t: 'code', lang, v: body.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1]?.length ?? 1;
      const shown = Math.min(level + 2, 6) as 3 | 4 | 5 | 6;
      blocks.push({ t: 'h', level: shown, c: parseInlines(heading[2] ?? '') });
      i += 1;
      continue;
    }

    if (HR.test(line)) {
      i += 1;
      continue;
    }

    if (/^ {0,3}>/.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i] ?? '')) {
        inner.push((lines[i] ?? '').replace(/^ {0,3}> ?/, ''));
        i += 1;
      }
      blocks.push({ t: 'quote', c: parseBlocks(inner, depth + 1) });
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const { block, next } = parseList(lines, i, depth);
      blocks.push(block);
      i = next;
      continue;
    }

    if (
      line.includes('|') &&
      TABLE_SEPARATOR.test(lines[i + 1] ?? '') &&
      (lines[i + 1] ?? '').includes('-')
    ) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1] ?? '').map((cell) => {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        return left && right ? 'center' : right ? 'right' : left ? 'left' : null;
      });
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? '').trim() !== '' && (lines[i] ?? '').includes('|')) {
        rows.push(splitRow(lines[i] ?? ''));
        i += 1;
      }
      blocks.push({
        t: 'table',
        head: head.map((cell) => parseInlines(cell)),
        rows: rows.map((row) => head.map((_, col) => parseInlines(row[col] ?? ''))),
        align: head.map((_, col) => align[col] ?? null),
      });
      continue;
    }

    const paragraph: string[] = [line.trim()];
    i += 1;
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && !startsBlock(lines[i] ?? '')) {
      paragraph.push((lines[i] ?? '').trim());
      i += 1;
    }
    blocks.push({ t: 'p', c: parseInlines(paragraph.join('\n')) });
  }
  return blocks;
}

/** Parses a whole document. Callers enforce the size limits before (see MarkdownView). */
export function parseMarkdown(source: string): Block[] {
  return parseBlocks(source.replaceAll('\r\n', '\n').split('\n'));
}
