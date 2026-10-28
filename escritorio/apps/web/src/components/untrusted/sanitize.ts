// Pure helpers for untrusted text (docs/design/ux/README.md section 8; SR-104..SR-111, SR-115).
// Everything an agent or a tool produced is DATA: it is turned into plain text nodes with these helpers and never into
// markup. Nothing here touches the DOM. Control characters are handled by code point (no regex with raw controls).
import { t } from '@/lib/i18n';

/** Per-field display ceiling (token `untrusted.max-bytes` = 64 KB, SR-109). */
export const MAX_FIELD_BYTES = 64 * 1024;
/** Above this a Markdown document is shown as plain text (README section 8 item 4). */
export const MAX_MARKDOWN_BYTES = 1024 * 1024;

const ENCODER = new TextEncoder();

export function byteLength(text: string): number {
  return ENCODER.encode(text).length;
}

/** The longest prefix of `text` that fits in `maxBytes` of UTF-8 without splitting a code point. */
export function truncateToBytes(text: string, maxBytes: number): string {
  // Every UTF-16 unit takes at most 3 UTF-8 bytes, so a short string cannot exceed the limit.
  if (text.length * 3 <= maxBytes) return text;
  const bytes = ENCODER.encode(text);
  if (bytes.length <= maxBytes) return text;
  let end = maxBytes;
  // Step back over continuation bytes (10xxxxxx) so the cut falls on a code point boundary.
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return new TextDecoder().decode(bytes.subarray(0, end));
}

const ESC = 0x1b;
const BEL = 0x07;
const C1_CSI = 0x9b;

function isFinalByte(code: number): boolean {
  return code >= 0x40 && code <= 0x7e;
}

/** Removes terminal escape sequences: CSI (colours, cursor moves), OSC (window title, hyperlinks), 2-char escapes. */
export function stripAnsi(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === C1_CSI || (code === ESC && text[i + 1] === '[')) {
      i += code === ESC ? 2 : 1;
      while (i < text.length && !isFinalByte(text.charCodeAt(i))) i += 1;
      i += 1;
    } else if (code === ESC && text[i + 1] === ']') {
      i += 2;
      while (i < text.length) {
        const c = text.charCodeAt(i);
        if (c === BEL) {
          i += 1;
          break;
        }
        if (c === ESC && text[i + 1] === '\\') {
          i += 2;
          break;
        }
        i += 1;
      }
    } else if (code === ESC) {
      i += 2;
    } else {
      out += text.charAt(i);
      i += 1;
    }
  }
  return out;
}

/**
 * Code point ranges shown as a visible escape instead of being rendered: C0 (except tab 09 and newline 0A), DEL, C1,
 * soft hyphen, Arabic letter mark, zero-width and bidi controls, line/paragraph separators, word joiners and
 * invisible operators, BOM, interlinear annotation and the tag block.
 */
const UNSAFE_RANGES: readonly (readonly [number, number])[] = [
  [0x00, 0x08],
  [0x0b, 0x1f],
  [0x7f, 0x9f],
  [0xad, 0xad],
  [0x61c, 0x61c],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0xfeff, 0xfeff],
  [0xfff9, 0xfffb],
  [0xe0000, 0xe007f],
];

export function isUnsafeCodePoint(codePoint: number): boolean {
  return UNSAFE_RANGES.some(([from, to]) => codePoint >= from && codePoint <= to);
}

/** `⟨U+202E⟩` for one code point (docs/design/ux/README.md section 8 item 7). */
export function escapeLabel(codePoint: number): string {
  return t('common.escape', { codigo: codePoint.toString(16).toUpperCase().padStart(4, '0') });
}

export type TextSegment =
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'escape'; readonly value: string; readonly codePoint: number }
  | { readonly kind: 'secret'; readonly value: string; readonly type: string };

/** The masking marker of the main process: `[REDACTED:<type>]`, type in `[a-z0-9_]{1,40}`. */
const SECRET = /\[REDACTED:([a-z0-9_]{1,40})\]/g;

function splitEscapes(text: string, out: TextSegment[]): void {
  let run = '';
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (isUnsafeCodePoint(codePoint)) {
      if (run) out.push({ kind: 'text', value: run });
      run = '';
      out.push({ kind: 'escape', value: escapeLabel(codePoint), codePoint });
    } else {
      run += char;
    }
  }
  if (run) out.push({ kind: 'text', value: run });
}

/**
 * Splits text into plain runs, secret markers and visible escapes, in order. `\r\n` counts as a newline; a lone
 * `\r` (which a terminal would use to overwrite the line) becomes the visible escape ⟨U+000D⟩.
 */
export function segmentText(text: string): TextSegment[] {
  const normalized = text.replaceAll('\r\n', '\n');
  const out: TextSegment[] = [];
  let last = 0;
  for (const match of normalized.matchAll(SECRET)) {
    const at = match.index;
    if (at > last) splitEscapes(normalized.slice(last, at), out);
    out.push({ kind: 'secret', value: match[0], type: match[1] ?? '' });
    last = at + match[0].length;
  }
  if (last < normalized.length) splitEscapes(normalized.slice(last), out);
  return out;
}

/** The text exactly as `segmentText` displays it (escapes spelled out, markers kept): what "Copiar" copies. */
export function displayText(text: string): string {
  return segmentText(text)
    .map((segment) => segment.value)
    .join('');
}

/** Single-line plain form for attributes and tooltips: ANSI stripped, escapes spelled out, bounded. */
export function toSafeLabel(text: string, maxChars = 80): string {
  const flat = displayText(stripAnsi(text)).replaceAll('\n', ' ').trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars - 1)}…` : flat;
}

const KB = 1024;
/** "512 B", "64 KB", "1,2 MB" (pt-BR). */
export function formatBytes(bytes: number): string {
  const number = (n: number) =>
    new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(n);
  if (bytes < KB) return `${number(bytes)} B`;
  if (bytes < KB * KB) return `${number(bytes / KB)} KB`;
  return `${number(bytes / (KB * KB))} MB`;
}
