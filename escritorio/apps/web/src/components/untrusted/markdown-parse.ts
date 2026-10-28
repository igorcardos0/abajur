// Safe Markdown parser (SR-105, SR-109; docs/design/ux/README.md section 8 item 3). Written for this app on purpose:
// the output is a small typed AST with an ALLOWLIST of node kinds, so nothing the author writes can become markup.
//   blocks : paragraph, heading (levels 1-4, rendered two levels lower), fenced code, blockquote, lists, table.
//   inlines: text, code, strong, emphasis, link (https only), remote image (as a text link), line break.
// Raw HTML is never interpreted: `<script>` is just text. Links other than `https:` (javascript:, data:, http:,
// file:, relative, userinfo in the URL) degrade to plain text. No dependency; bounded recursion.
//
// LINEAR TIME (SEC-034, SR-109). A hostile document must never freeze the renderer, so every scan below is bounded by the
// length of the text it parses (times MAX_DEPTH for the nested levels):
//   - bracket and parenthesis pairs are matched ONCE per text with a stack (`scanPairs`), not searched again at every `[`;
//   - the valid closers of `*`, `**`, `_`, `__` are listed once and consumed with a forward-only cursor;
//   - a failed search for a backtick fence is remembered (no later search for the same length can succeed);
//   - runs of spaces are read once; the autolink uses a sticky regular expression (no `slice` + anchored match);
//   - the block patterns (fence, heading, table separator) are small hand-written scanners, because their regular
//     expressions backtracked in O(n^2) on long lines; consecutive blank lines inside a list item are taken together;
//   - tables are capped (MAX_TABLE_COLUMNS, MAX_TABLE_CELLS): padding short rows to the header width multiplied the
//     input by the number of columns.
// Behaviour is identical to the previous implementation on every input where that one finished (differential test).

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
/** A table keeps its first columns and rows up to this many cells: short rows are padded, so cells outgrow the input. */
const MAX_TABLE_COLUMNS = 32;
const MAX_TABLE_CELLS = 5000;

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

const TITLED = /^(\S+)\s+(?:"[^"]*"|'[^']*')$/;
const AUTOLINK = /<(https:\/\/[^\s<>]+)>/y;

const BACKSLASH = 0x5c;
const NEWLINE = 0x0a;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;

interface Pairs {
  /** Index of the `]` that closes the `[` at this index, or -1. */
  readonly bracket: Int32Array;
  /** Index of the `)` that closes the `(` at this index, or -1 (also -1 when a blank line comes first). */
  readonly paren: Int32Array;
}

/**
 * Matches every `[`..`]` and `(`..`)` of `src` in a single pass with two stacks. A backslash skips the next character;
 * a blank line (two newlines) ends every destination still open, because a link destination cannot span paragraphs.
 * Same pairs the old per-bracket scans found, in O(n) instead of O(n) per bracket.
 */
function scanPairs(src: string): Pairs {
  const bracket = new Int32Array(src.length).fill(-1);
  const paren = new Int32Array(src.length).fill(-1);
  const brackets: number[] = [];
  let parens: number[] = [];
  for (let i = 0; i < src.length; i += 1) {
    const code = src.charCodeAt(i);
    if (code === BACKSLASH) {
      i += 1;
    } else if (code === OPEN_BRACKET) {
      brackets.push(i);
    } else if (code === CLOSE_BRACKET) {
      const open = brackets.pop();
      if (open !== undefined) bracket[open] = i;
    } else if (code === OPEN_PAREN) {
      parens.push(i);
    } else if (code === CLOSE_PAREN) {
      const open = parens.pop();
      if (open !== undefined) paren[open] = i;
    } else if (code === NEWLINE && src.charCodeAt(i + 1) === NEWLINE) {
      parens = [];
    }
  }
  return { bracket, paren };
}

/** `(url "title")` whose `(` is at `open` and whose `)` is at `close`; returns the url text and the index after `)`. */
function parseDestination(
  src: string,
  open: number,
  close: number,
): { url: string; end: number } | null {
  if (src[open] !== '(' || close === -1) return null;
  let inner = src.slice(open + 1, close).trim();
  const titled = TITLED.exec(inner);
  if (titled) inner = titled[1] ?? inner;
  if (inner.startsWith('<') && inner.endsWith('>')) inner = inner.slice(1, -1);
  return { url: inner, end: close + 1 };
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

/** Which closing markers (`*`, `**`, `_`, `__`) are valid, listed once per text and consumed by a forward-only cursor. */
interface Closers {
  readonly at: readonly number[];
  cursor: number;
}

export function parseInlines(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let pairs: Pairs | null = null;
  const closersByMark = new Map<string, Closers>();
  // A search for a fence of `length` backticks that found nothing from `position` finds nothing from any later one.
  const noFenceFrom = new Map<number, number>();

  const closersOf = (ch: string, size: number): Closers => {
    const mark = ch.repeat(size);
    let found = closersByMark.get(mark);
    if (found) return found;
    const at: number[] = [];
    for (let from = src.indexOf(mark); from !== -1; from = src.indexOf(mark, from + 1)) {
      const prev = src[from - 1];
      const next = src[from + size];
      if (
        prev !== undefined &&
        !/\s/.test(prev) &&
        prev !== '\\' &&
        !(ch === '_' && isWordChar(next)) &&
        next !== ch
      ) {
        at.push(from);
      }
    }
    found = { at, cursor: 0 };
    closersByMark.set(mark, found);
    return found;
  };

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
      const failedFrom = noFenceFrom.get(run);
      const close =
        failedFrom !== undefined && i + run >= failedFrom ? -1 : src.indexOf(fence, i + run);
      if (close === -1 && (failedFrom === undefined || i + run < failedFrom)) {
        noFenceFrom.set(run, i + run);
      }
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
      pairs ??= scanPairs(src);
      const close = pairs.bracket[i + 1] ?? -1;
      const dest =
        close === -1 ? null : parseDestination(src, close + 1, pairs.paren[close + 1] ?? -1);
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
      pairs ??= scanPairs(src);
      const close = pairs.bracket[i] ?? -1;
      const dest =
        close === -1 ? null : parseDestination(src, close + 1, pairs.paren[close + 1] ?? -1);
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
      AUTOLINK.lastIndex = i;
      const auto = AUTOLINK.exec(src);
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
      const after = src[i + size];
      const before = src[i - 1];
      const canOpen =
        after !== undefined && !/\s/.test(after) && !(ch === '_' && isWordChar(before));
      if (canOpen) {
        // First valid closer strictly after the content start; `i` only grows, so the cursor never moves back.
        const closers = closersOf(ch, size);
        while (
          closers.cursor < closers.at.length &&
          (closers.at[closers.cursor] ?? 0) <= i + size
        ) {
          closers.cursor += 1;
        }
        const close = closers.at[closers.cursor] ?? -1;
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

    if (ch === ' ') {
      // A run of spaces is read once. Two or more before a newline are a hard break; otherwise they are text.
      let end = i + 1;
      while (src[end] === ' ') end += 1;
      if (end - i >= 2 && src[end] === '\n') {
        out.push({ t: 'br' });
        i = end + 1;
      } else {
        pushText(out, src.slice(i, end));
        i = end;
      }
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

const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
/**
 * A list item line: `[whole, indent, marker, gap, rest]`, exactly what `/^( *)([-*+]|\d{1,9}[.)])( +|$)(.*)$/.exec(line)` gave,
 * or `null`. A hand-written scanner (SEC-051): that expression backtracked in O(n^2) on `- ` + spaces + CR (or U+2028/U+2029),
 * because `.` does not match those terminators and `( +)` gave its spaces back one at a time. Same rule here: a line with any
 * of them never matches (the `(.*)$` could not reach the end).
 */
type ListItemMatch = readonly (string | undefined)[];

function matchListItem(line: string): ListItemMatch | null {
  if (LINE_TERMINATOR.test(line)) return null;
  let i = 0;
  while (line[i] === ' ') i += 1;
  const indent = line.slice(0, i);
  const markerStart = i;
  const ch = line[i];
  if (ch === '-' || ch === '*' || ch === '+') {
    i += 1;
  } else {
    while (i - markerStart < 9 && (line[i] ?? '') >= '0' && (line[i] ?? '') <= '9') i += 1;
    if (i === markerStart) return null;
    const after = line[i];
    if (after !== '.' && after !== ')') return null;
    i += 1;
  }
  const marker = line.slice(markerStart, i);
  const gapStart = i;
  while (line[i] === ' ') i += 1;
  if (i === gapStart && i < line.length) return null;
  return [line, indent, marker, line.slice(gapStart, i), line.slice(i)];
}

const LIST_ITEM = {
  test: (line: string): boolean => matchListItem(line) !== null,
  exec: matchListItem,
};

const SPACE = /\s/;
/** The line terminators that `.` does not match (CR, U+2028, U+2029; LF never reaches a line). */
const LINE_TERMINATOR = /[\r\u2028\u2029]/;

/** Same characters as `\s` in a regular expression. */
function isSpace(ch: string | undefined): boolean {
  return ch !== undefined && SPACE.test(ch);
}

function trimEndSpaces(text: string): string {
  let end = text.length;
  while (end > 0 && isSpace(text[end - 1])) end -= 1;
  return text.slice(0, end);
}

/**
 * Opening code fence: up to 3 spaces, 3 or more backticks (or tildes), an optional info string. The text after the
 * fence characters cannot contain a backtick. Hand-written because the regular expression this replaces
 * (/^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/) backtracked in O(n^2) on a long line.
 */
function matchFence(line: string): { marker: string; lang: string } | null {
  let start = 0;
  while (start < 3 && line[start] === ' ') start += 1;
  const fenceChar = line[start];
  if (fenceChar !== '`' && fenceChar !== '~') return null;
  let end = start;
  while (line[end] === fenceChar) end += 1;
  if (end - start < 3) return null;
  if (line.includes('`', end)) return null;
  let langStart = end;
  while (isSpace(line[langStart])) langStart += 1;
  let langEnd = langStart;
  while (langEnd < line.length && !isSpace(line[langEnd])) langEnd += 1;
  return { marker: line.slice(start, end), lang: line.slice(langStart, langEnd) };
}

/**
 * ATX heading: up to 3 spaces, 1 to 6 `#`, then nothing or a space and the text, which may end with a closing `#` run.
 * Replaces /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/, whose lazy group backtracked in O(n^2) on long runs of spaces.
 * The text cannot contain a line terminator that `.` does not match (CR, U+2028, U+2029), as before.
 */
function matchHeading(line: string): { level: number; text: string } | null {
  let start = 0;
  while (start < 3 && line[start] === ' ') start += 1;
  let end = start;
  while (end < line.length && line[end] === '#' && end - start < 6) end += 1;
  const level = end - start;
  if (level === 0) return null;
  let bodyStart = end;
  while (isSpace(line[bodyStart])) bodyStart += 1;
  if (bodyStart === line.length) return { level, text: '' };
  if (bodyStart === end) return null;
  let body = trimEndSpaces(line.slice(bodyStart));
  // A closing run of `#` that is separated from the text by whitespace is not part of it.
  let hashes = body.length;
  while (hashes > 0 && body[hashes - 1] === '#') hashes -= 1;
  if (hashes < body.length && hashes > 0 && isSpace(body[hashes - 1])) {
    body = trimEndSpaces(body.slice(0, hashes));
  }
  if (LINE_TERMINATOR.test(body)) return null;
  return { level, text: body };
}

/**
 * Table delimiter row: cells like `---`, `:--`, `--:` or `:-:` separated by `|`, with optional outer pipes and spaces.
 * Replaces /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/, which backtracked in O(n^2) on a long run of spaces.
 */
function isTableSeparator(line: string): boolean {
  let i = 0;
  const skipSpaces = (): void => {
    while (isSpace(line[i])) i += 1;
  };
  skipSpaces();
  if (line[i] === '|') i += 1;
  for (;;) {
    skipSpaces();
    if (line[i] === ':') i += 1;
    if (line[i] !== '-') return false;
    while (line[i] === '-') i += 1;
    if (line[i] === ':') i += 1;
    skipSpaces();
    if (i >= line.length) return true;
    if (line[i] !== '|') return false;
    i += 1;
    skipSpaces();
    if (i >= line.length) return true;
  }
}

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
    matchFence(line) !== null ||
    matchHeading(line) !== null ||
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
          // The whole run of blank lines at once (one at a time re-scanned the rest of the run: O(n^2)).
          for (; i < j; i += 1) content.push('');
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

    const fence = matchFence(line);
    if (fence) {
      const marker = fence.marker;
      const lang = fence.lang.replaceAll(/[^\w+#.-]/g, '').slice(0, 24);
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

    const heading = matchHeading(line);
    if (heading) {
      const shown = Math.min(heading.level + 2, 6) as 3 | 4 | 5 | 6;
      blocks.push({ t: 'h', level: shown, c: parseInlines(heading.text) });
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
      isTableSeparator(lines[i + 1] ?? '') &&
      (lines[i + 1] ?? '').includes('-')
    ) {
      const head = splitRow(line).slice(0, MAX_TABLE_COLUMNS);
      const align = splitRow(lines[i + 1] ?? '').map((cell) => {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        return left && right ? 'center' : right ? 'right' : left ? 'left' : null;
      });
      const rows: (readonly Inline[])[][] = [];
      let budget = MAX_TABLE_CELLS - head.length;
      i += 2;
      while (i < lines.length && (lines[i] ?? '').trim() !== '' && (lines[i] ?? '').includes('|')) {
        // Rows are padded to the header width, so a row costs `head.length` cells even when it is short: stop at the budget.
        if (budget >= head.length) {
          const cells = splitRow(lines[i] ?? '');
          rows.push(head.map((_, col) => parseInlines(cells[col] ?? '')));
          budget -= head.length;
        }
        i += 1;
      }
      blocks.push({
        t: 'table',
        head: head.map((cell) => parseInlines(cell)),
        rows,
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
