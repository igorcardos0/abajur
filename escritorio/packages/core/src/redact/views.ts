/**
 * Normalized views of a string (SR-054, docs/contratos/redact-regras.md §3 `views`). Each view keeps a map from its
 * UTF-16 units back to the ORIGINAL string, so a match found in a view is replaced at the right place in the
 * original (every encoding of the value is covered by the range: escapes, ANSI codes, invisible characters).
 *
 * Chain (each step applies to the previous one): raw → json_unescape ×depth → clean → percent_decode. The base64 view
 * is separate (sequences of the raw text, decoded and rescanned; see `findBase64Sequences`).
 *
 * These transforms are the only hand-written scanning in the engine; detection itself comes from the rules file.
 * The Rust side must implement them byte-for-byte the same way (parity section of the README).
 */

/**
 * Sparse map of a derived view to its parent view. A stride piece (`width` > 0) maps unit `outStart + k` to the
 * parent range [srcStart + k·width, srcStart + (k+1)·width): a copy is a stride of width 1, and a run of same-width
 * escapes (`\\`, `\n`, `%41`) collapses into one piece. A whole piece (`width` = 0) maps every unit of it to
 * [srcStart, srcEnd) (expansions such as NFKC "ﬁ" → "fi"). Pieces are sorted by `outStart` and cover the view.
 */
export interface Pieces {
  readonly outStart: Int32Array;
  readonly srcStart: Int32Array;
  readonly srcEnd: Int32Array;
  readonly width: Int32Array;
  readonly count: number;
}
export interface View {
  readonly id: string;
  readonly text: string;
  /** View this one was derived from (null = the original string itself). */
  readonly parent: View | null;
  /** Map to the parent (null when `parent` is null). */
  readonly pieces: Pieces | null;
  /** Engine cache: rules whose literal pre-filter passes in this view (index = rule order); null = none. */
  active?: Uint8Array | null;
}

export function rawView(text: string): View {
  return { id: 'raw', text, parent: null, pieces: null };
}

/** Parent range [a, b) of view unit i. */
function unitToParent(p: Pieces, i: number): [number, number] {
  let lo = 0;
  let hi = p.count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((p.outStart[mid] ?? 0) <= i) lo = mid;
    else hi = mid - 1;
  }
  const a = p.srcStart[lo] ?? -1;
  const w = p.width[lo] ?? 0;
  if (w > 0) {
    const x = a + (i - (p.outStart[lo] ?? 0)) * w;
    return [x, x + w];
  }
  return [a, p.srcEnd[lo] ?? -1];
}
/** Original range of view units [s, e), or null when the map is inconsistent (→ `nao_localizado`). */
export function mapRange(
  view: View,
  s: number,
  e: number,
  originalLength: number,
): [number, number] | null {
  if (s < 0 || e <= s || e > view.text.length) return null;
  let a = s;
  let b = e;
  for (let v: View = view; v.parent !== null && v.pieces !== null; v = v.parent) {
    const first = unitToParent(v.pieces, a);
    const last = unitToParent(v.pieces, b - 1);
    a = first[0];
    b = last[1];
    if (a < 0 || b <= a || b > v.parent.text.length) return null;
  }
  if (b > originalLength || a < 0 || a >= b) return null;
  return [a, b];
}

/** Builder of a derived view: chunks with their source ranges in the PARENT view. */
class Builder {
  private readonly out: string[] = [];
  private readonly outStart: number[] = [];
  private readonly srcStart: number[] = [];
  private readonly srcEnd: number[] = [];
  private readonly width: number[] = [];
  private n = 0;
  private readonly src: string;
  constructor(src: string) {
    this.src = src;
  }
  /** Adds `units` output units of stride `w` starting at source `from` (merged with the previous piece if contiguous). */
  private stride(from: number, units: number, w: number): void {
    const k = this.width.length - 1;
    if (k >= 0 && this.width[k] === w && this.srcEnd[k] === from) {
      this.srcEnd[k] = from + units * w;
    } else {
      this.outStart.push(this.n);
      this.srcStart.push(from);
      this.srcEnd.push(from + units * w);
      this.width.push(w);
    }
    this.n += units;
  }
  /** Copies source units [from, to) unchanged. */
  copy(from: number, to: number): void {
    if (to <= from) return;
    this.out.push(this.src.slice(from, to));
    this.stride(from, to - from, 1);
  }
  /** Emits `chunk`, every unit of it mapped to the source range [from, to). */
  push(chunk: string, from: number, to: number): void {
    if (chunk.length === 0) return;
    this.out.push(chunk);
    if (chunk.length === 1) {
      this.stride(from, 1, to - from);
      return;
    }
    this.outStart.push(this.n);
    this.srcStart.push(from);
    this.srcEnd.push(to);
    this.width.push(0);
    this.n += chunk.length;
  }
  finish(id: string, parent: View): View {
    return {
      id,
      text: this.out.join(''),
      parent,
      pieces: {
        outStart: Int32Array.from(this.outStart),
        srcStart: Int32Array.from(this.srcStart),
        srcEnd: Int32Array.from(this.srcEnd),
        width: Int32Array.from(this.width),
        count: this.outStart.length,
      },
    };
  }
}
const JSON_ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
};

const isHex = (c: number): boolean =>
  (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);

/**
 * One level of JSON string unescaping applied to escape sequences anywhere in the text (the text itself is not a
 * JSON literal): `\" \\ \/ \b \f \n \r \t \uXXXX`. Any other backslash stays as is. Null when nothing changes.
 */
export function jsonUnescapeView(prev: View, id: string): View | null {
  const t = prev.text;
  if (!t.includes('\\')) return null;
  const bld = new Builder(t);
  let changed = false;
  let plainFrom = 0;
  const flush = (to: number): void => {
    bld.copy(plainFrom, to);
  };
  for (let i = 0; i < t.length; i++) {
    if (t.charCodeAt(i) !== 92) continue;
    const n = t[i + 1];
    if (n === undefined) break;
    const simple = JSON_ESCAPES[n];
    if (simple !== undefined) {
      flush(i);
      bld.push(simple, i, i + 2);
      changed = true;
      plainFrom = i + 2;
      i += 1;
    } else if (
      n === 'u' &&
      isHex(t.charCodeAt(i + 2)) &&
      isHex(t.charCodeAt(i + 3)) &&
      isHex(t.charCodeAt(i + 4)) &&
      isHex(t.charCodeAt(i + 5))
    ) {
      flush(i);
      bld.push(String.fromCharCode(parseInt(t.slice(i + 2, i + 6), 16)), i, i + 6);
      changed = true;
      plainFrom = i + 6;
      i += 5;
    }
  }
  if (!changed) return null;
  flush(t.length);
  return bld.finish(id, prev);
}

export interface CleanConfig {
  readonly stripAnsiCsi: boolean;
  readonly stripAnsiOsc: boolean;
  readonly stripZeroWidth: boolean;
  readonly stripSoftHyphen: boolean;
  /** Code points that become U+0020. */
  readonly toSpace: ReadonlySet<number>;
  readonly nfkc: boolean;
  readonly crlfToLf: boolean;
}

const ZERO_WIDTH = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]);

/** Length of an ANSI CSI sequence at i (ESC [ params intermediates final), or 0. */
function csiLength(t: string, i: number): number {
  if (t.charCodeAt(i) !== 0x1b || t.charCodeAt(i + 1) !== 0x5b) return 0;
  let j = i + 2;
  const pEnd = Math.min(t.length, j + 64);
  while (j < pEnd && t.charCodeAt(j) >= 0x30 && t.charCodeAt(j) <= 0x3f) j++;
  const iEnd = Math.min(t.length, j + 16);
  while (j < iEnd && t.charCodeAt(j) >= 0x20 && t.charCodeAt(j) <= 0x2f) j++;
  const f = t.charCodeAt(j);
  return f >= 0x40 && f <= 0x7e ? j + 1 - i : 0;
}

/** Length of an ANSI OSC sequence at i (ESC ] ... BEL | ESC \), up to 4096 units, or 0. */
function oscLength(t: string, i: number): number {
  if (t.charCodeAt(i) !== 0x1b || t.charCodeAt(i + 1) !== 0x5d) return 0;
  const end = Math.min(t.length, i + 4096);
  for (let j = i + 2; j < end; j++) {
    const c = t.charCodeAt(j);
    if (c === 0x07) return j + 1 - i;
    if (c === 0x1b) return t.charCodeAt(j + 1) === 0x5c ? j + 2 - i : 0;
  }
  return 0;
}

/** True when the clean view could differ from its input (fast path for plain ASCII without ESC/CR). */
function needsClean(t: string): boolean {
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c >= 0x80 || c === 0x1b || c === 0x0d) return true;
  }
  return false;
}

/**
 * The `clean` view: strips ANSI CSI/OSC and invisible characters, turns NBSP/U+202F into a space, CRLF into LF and
 * applies NFKC **per code point** (so every output unit maps to one source code point; composition across code
 * points does not change any ASCII result). Null when nothing changes.
 */
export function cleanView(prev: View, cfg: CleanConfig, id = 'clean'): View | null {
  const t = prev.text;
  if (!needsClean(t)) return null;
  const bld = new Builder(t);
  let changed = false;
  let run = 0; // start of the pending run of unchanged units
  for (let i = 0; i < t.length;) {
    const c = t.charCodeAt(i);
    if (c < 0x80 && c !== 0x1b && c !== 0x0d) {
      i += 1;
      continue;
    }
    if (c === 0x1b) {
      const n =
        (cfg.stripAnsiCsi ? csiLength(t, i) : 0) || (cfg.stripAnsiOsc ? oscLength(t, i) : 0);
      if (n > 0) {
        bld.copy(run, i);
        i += n;
        run = i;
        changed = true;
      } else i += 1;
      continue;
    }
    if (c === 0x0d) {
      if (cfg.crlfToLf && t.charCodeAt(i + 1) === 0x0a) {
        bld.copy(run, i);
        bld.push('\n', i, i + 2);
        i += 2;
        run = i;
        changed = true;
      } else i += 1;
      continue;
    }
    const cp = t.codePointAt(i) ?? c;
    const len = cp > 0xffff ? 2 : 1;
    if ((cfg.stripZeroWidth && ZERO_WIDTH.has(cp)) || (cfg.stripSoftHyphen && cp === 0xad)) {
      bld.copy(run, i);
      i += len;
      run = i;
      changed = true;
      continue;
    }
    const src = t.slice(i, i + len);
    let out = cfg.toSpace.has(cp) ? ' ' : src;
    if (out === src && cfg.nfkc) out = src.normalize('NFKC');
    if (out !== src) {
      bld.copy(run, i);
      bld.push(out, i, i + len);
      run = i + len;
      changed = true;
    }
    i += len;
  }
  bld.copy(run, t.length);
  if (!changed) return null;
  return bld.finish(id, prev);
}

/** Decodes one UTF-8 character from bytes[k..]; returns [codePoint, length] or null when invalid. */
function decodeUtf8At(bytes: ArrayLike<number>, k: number): [number, number] | null {
  const b0 = bytes[k] ?? -1;
  if (b0 < 0) return null;
  if (b0 < 0x80) return [b0, 1];
  let need: number;
  let cp: number;
  let min: number;
  if (b0 >= 0xc2 && b0 <= 0xdf) [need, cp, min] = [1, b0 & 0x1f, 0x80];
  else if (b0 >= 0xe0 && b0 <= 0xef) [need, cp, min] = [2, b0 & 0x0f, 0x800];
  else if (b0 >= 0xf0 && b0 <= 0xf4) [need, cp, min] = [3, b0 & 0x07, 0x10000];
  else return null;
  for (let j = 1; j <= need; j++) {
    const bj = bytes[k + j] ?? -1;
    if (bj < 0x80 || bj > 0xbf) return null;
    cp = (cp << 6) | (bj & 0x3f);
  }
  if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null;
  return [cp, need + 1];
}

/**
 * The `percent_decode` view: every run of `%HH` escapes is decoded as UTF-8; an escape that does not start a valid
 * UTF-8 character stays verbatim. `+` is NOT turned into a space (it is part of base64 tokens). Null when nothing
 * changes.
 */
export function percentDecodeView(prev: View, id = 'percent_decode'): View | null {
  const t = prev.text;
  if (!t.includes('%')) return null;
  const bld = new Builder(t);
  let changed = false;
  let i = 0;
  while (i < t.length) {
    if (t.charCodeAt(i) === 37 && isHex(t.charCodeAt(i + 1)) && isHex(t.charCodeAt(i + 2))) {
      const bytes: number[] = [];
      let j = i;
      while (t.charCodeAt(j) === 37 && isHex(t.charCodeAt(j + 1)) && isHex(t.charCodeAt(j + 2))) {
        bytes.push(parseInt(t.slice(j + 1, j + 3), 16));
        j += 3;
      }
      let k = 0;
      while (k < bytes.length) {
        const at = i + k * 3;
        const d = decodeUtf8At(bytes, k);
        if (d === null) {
          bld.push(t.slice(at, at + 3), at, at + 3);
          k += 1;
        } else {
          bld.push(String.fromCodePoint(d[0]), at, at + d[1] * 3);
          changed = true;
          k += d[1];
        }
      }
      i = j;
    } else {
      const next = t.indexOf('%', i + 1);
      const to = next < 0 ? t.length : next;
      bld.copy(i, to);
      i = to;
    }
  }
  if (!changed) return null;
  return bld.finish(id, prev);
}

// ------------------------------------------------------------------------------------------ base64

export interface Base64Config {
  readonly minLength: number;
  readonly minPrintablePermille: number;
  readonly maxSequences: number;
  readonly maxDecodedBytes: number;
}

export interface Base64Sequence {
  readonly start: number;
  readonly end: number;
  readonly decoded: string;
  /**
   * False beyond `maxSequences`: printable, but not rescanned with the rules. The engine masks it whole as
   * `base64_nao_examinado` (SEC-005: a limit never fails open).
   */
  readonly examined: boolean;
  /** Decodes to more than `maxDecodedBytes`: only the first window was rescanned (a miss masks it whole). */
  readonly truncated: boolean;
}

/** Bytes decoded to tell whether a sequence beyond `maxSequences` is printable text. */
const PROBE_BYTES = 768;

const B64_VALUE = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) {
  B64_VALUE['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.charCodeAt(i)] = i;
}
B64_VALUE[45] = 62; // '-' (base64url)
B64_VALUE[95] = 63; // '_' (base64url)

/** Decodes base64/base64url characters (no padding), at most `maxBytes` bytes. */
export function decodeBase64Chars(chars: string, maxBytes: number): Uint8Array {
  const usable = chars.length - (chars.length % 4 === 1 ? 1 : 0);
  const total = Math.min(Math.floor((usable * 6) / 8), maxBytes);
  const out = new Uint8Array(total);
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < usable && o < total; i++) {
    acc = ((acc << 6) | (B64_VALUE[chars.charCodeAt(i)] ?? 0)) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out;
}

const isPrintable = (cp: number): boolean =>
  cp === 0x09 ||
  cp === 0x0a ||
  cp === 0x0d ||
  (cp >= 0x20 && cp <= 0x7e) ||
  (cp >= 0xa0 && cp !== 0xfffd);

/**
 * Lossy UTF-8 decoding (invalid bytes → U+FFFD) plus the permille of printable code points (tab, LF, CR, U+0020–U+007E,
 * ≥ U+00A0 except U+FFFD). With `minPermille`, stops early (returns permille −1) once the threshold is unreachable.
 */
export function decodeUtf8Lossy(
  bytes: Uint8Array,
  minPermille = 0,
): { text: string; printablePermille: number } {
  const limit = (1000 - minPermille) * bytes.length;
  const parts: string[] = [];
  const codes: number[] = [];
  let printable = 0;
  let nonPrintable = 0;
  let total = 0;
  let k = 0;
  while (k < bytes.length) {
    const b = bytes[k] ?? 0;
    let cp: number;
    if (b < 0x80) {
      cp = b;
      k += 1;
    } else {
      const d = decodeUtf8At(bytes, k);
      cp = d === null ? 0xfffd : d[0];
      k += d === null ? 1 : d[1];
    }
    total += 1;
    if (isPrintable(cp)) printable += 1;
    else if (++nonPrintable * 1000 > limit) return { text: '', printablePermille: -1 };
    codes.push(cp);
    if (codes.length >= 4096) {
      parts.push(String.fromCodePoint(...codes));
      codes.length = 0;
    }
  }
  if (codes.length) parts.push(String.fromCodePoint(...codes));
  return {
    text: parts.join(''),
    printablePermille: total === 0 ? 0 : Math.floor((printable * 1000) / total),
  };
}
/**
 * Base64 view (SR-054 e): maximal runs of `[A-Za-z0-9+/_-]` followed by up to two `=`, with total length ≥
 * `minLength`, left to right; each of the first `maxSequences` is decoded (first `maxDecodedBytes` bytes) and kept when
 * ≥ `minPrintablePermille` of its code points are printable. `skip(start, end)` lets the caller drop sequences
 * already covered by a mask (they are neither decoded nor counted); the engine skips only sequences covered WHOLE
 * (1.1.4, CORR-04: a partly covered one is still decoded and rescanned). SEC-005: the sequences after the first
 * `maxSequences` are still probed (first bytes) and returned with `examined: false` when printable, and a sequence
 * longer than `maxDecodedBytes` comes with `truncated: true`, so the engine can mask what it did not rescan.
 */
export function findBase64Sequences(
  text: string,
  cfg: Base64Config,
  skip: (start: number, end: number) => boolean,
): Base64Sequence[] {
  const out: Base64Sequence[] = [];
  let seen = 0;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c >= 128 || (B64_VALUE[c] ?? -1) < 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < n) {
      const d = text.charCodeAt(j);
      if (d >= 128 || (B64_VALUE[d] ?? -1) < 0) break;
      j++;
    }
    const charsEnd = j;
    let pad = 0;
    while (pad < 2 && text.charCodeAt(j) === 61) {
      j++;
      pad++;
    }
    if (j - i >= cfg.minLength && !skip(i, j)) {
      seen++;
      const examined = seen <= cfg.maxSequences;
      const limit = examined ? cfg.maxDecodedBytes : Math.min(cfg.maxDecodedBytes, PROBE_BYTES);
      const bytes = decodeBase64Chars(text.slice(i, charsEnd), limit);
      const { text: decoded, printablePermille } = decodeUtf8Lossy(bytes, cfg.minPrintablePermille);
      if (printablePermille >= cfg.minPrintablePermille) {
        const truncated = examined && Math.floor(((charsEnd - i) * 6) / 8) > cfg.maxDecodedBytes;
        out.push({ start: i, end: j, decoded: examined ? decoded : '', examined, truncated });
      }
    }
    i = j;
  }
  return out;
}

/** Standard base64 of the first `floor(n/3)*3` bytes (no padding): the part of an encoding that is position-stable. */
export function base64Aligned(bytes: Uint8Array, alphabet: 'std' | 'url'): string {
  const abc =
    alphabet === 'std'
      ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
      : 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let s = '';
  const full = bytes.length - (bytes.length % 3);
  for (let i = 0; i < full; i += 3) {
    const v = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s +=
      (abc[(v >> 18) & 63] ?? '') +
      (abc[(v >> 12) & 63] ?? '') +
      (abc[(v >> 6) & 63] ?? '') +
      (abc[v & 63] ?? '');
  }
  return s;
}
