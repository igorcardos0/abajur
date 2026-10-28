/**
 * Text masking engine (docs/contratos/redact-regras.md §6, threat model SR-052 to SR-072). Pure, synchronous, no I/O:
 * runs in the main process, workers and the renderer.
 *
 * One pass over a string:
 *  1. markers already in the text (`[REDACTED:<type>]`) are protected: nothing may overlap them (SR-056). A match
 *     over markers masks every free piece of its value except blanks, closing punctuation, quotes and `@` (SEC-004b,
 *     1.1.3); a match whose value is only markers masks nothing and anchors a continuation line;
 *  2. views are built (raw → json_unescape ×depth → clean → percent_decode), each mapped back to the original;
 *  3. known secrets (SR-060) are searched in every view (highest precedence);
 *  4. rules run by priority (desc, ties in file order); for each rule, every view in order; for each view the
 *     literal pre-filter, then non-overlapping leftmost-first matches; post-filters on the mask group; a match whose
 *     original range overlaps an accepted one is dropped; a rejected match is dropped with no new search inside it;
 *     1.1.4: a span found by a value search (steps 3 and 7) never stops a longer one: whatever overlaps it absorbs
 *     it (union), and a value or whole-base64 span absorbs any non-marker span it overlaps (`absorb`);
 *  5. continuation lines (entropy.continuation_line, SR-059 b) after marker-only matches, then after accepted spans;
 *  6. base64 sequences of the raw text not covered whole yet (1.1.4: a partly covered one is still rescanned) are
 *     decoded and rescanned (rules + known secrets, one level); a hit masks the whole sequence;
 *  7. every accepted value with ≥ 12 units is also masked wherever else it appears in the string (any view);
 *  8. spans are replaced by `[REDACTED:<type>]` in the original.
 * `redactText` repeats the pass until the output stops changing (≤ 6 passes), which makes it idempotent by
 * construction: redact(redact(x)) === redact(x). That needs the pass to be a pure function of its text: it never
 * depends on which pass or call left a marker (SEC-004b). Any failure, the time budget or input > 8 MiB → fail
 * closed (SR-061).
 */
import type { RedactRule, RedactRulesFile } from '@escritorio/contracts';
import { RedactRulesFileSchema, canonicalizeRedactRules } from '@escritorio/contracts';
import { sha256Hex, utf8Encode, utf8Length } from './sha256.ts';
import {
  base64Aligned,
  cleanView,
  findBase64Sequences,
  jsonUnescapeView,
  mapRange,
  percentDecodeView,
  rawView,
  type Base64Config,
  type CleanConfig,
  type View,
} from './views.ts';

export const FAIL_REASONS = [
  'exception',
  'budget_exceeded',
  'too_large',
  'invalid_spool_line',
] as const;
export type FailReason = (typeof FAIL_REASONS)[number];

/** Minimum length (UTF-16 units / code points) of a known secret (SR-060) and of a propagated value. */
export const MIN_KNOWN_SECRET_LENGTH = 12;
/** Longest accepted value (UTF-16 units) that is propagated to its other occurrences. */
export const MAX_PROPAGATED_LENGTH = 4096;
/** Masked spans accepted in one pass before giving up (pathological density → fail closed, SR-061/SR-062). */
export const MAX_SPANS_PER_PASS = 16384;
/** Marker type of a base64 sequence masked whole without a rescan (SEC-005). */
export const BASE64_UNEXAMINED_TYPE = 'base64_nao_examinado';
/** Passes of the fixpoint loop before giving up (fail closed). */
export const MAX_PASSES = 6;
/** Default time budget of one `redactText` call: base + per MiB of input (SR-061; 8 MiB → 3 s). */
export const DEFAULT_BUDGET_MS = 1000;
export const BUDGET_MS_PER_MIB = 250;
/** Default time budget of one `redactEvent` call (events are ≤ 8 MiB). */
export const DEFAULT_EVENT_BUDGET_MS = 4000;
export const defaultBudgetMs = (length: number): number =>
  DEFAULT_BUDGET_MS + (length / 1048576) * BUDGET_MS_PER_MIB;

export interface RedactOptions {
  /** Time budget of this call in ms (default {@link defaultBudgetMs} / {@link DEFAULT_EVENT_BUDGET_MS}); exceeded → fail closed. */
  readonly budgetMs?: number;
}

/** Counters for metrics and diagnosis: rule ids and reasons only, never a value. */
export interface RedactStats {
  calls: number;
  /** Accepted spans per rule id (base64 hits count under the inner rule id). */
  rules: Record<string, number>;
  knownSecret: number;
  propagated: number;
  continuation: number;
  base64: number;
  /** SEC-005: base64 sequences masked whole because the limits left them unscanned. */
  base64Unexamined: number;
  /** SEC-004/SEC-004b: masks clipped around a `[REDACTED:` marker found inside the value (and tail pieces after one). */
  markerClipped: number;
  /** SEC-004b: markers in rule matches whose value is only markers (they anchor a continuation line; 1.1.3: nothing else). */
  markerClaimed: number;
  /** SEC-018: masks extended over the rest of the token after the rule's upper bound. */
  tokenTail: number;
  notLocated: number;
  imagesOmitted: number;
  /** redactEvent: the final verification pass over the serialized event changed something (SR-053). */
  walkerMiss: number;
  /** redactEvent: a key/value pair could not be read back after the contextual pass (masked separately). */
  contextFallback: number;
  failClosed: Record<FailReason, number>;
}

export class RedactFailure extends Error {
  readonly reason: FailReason;
  constructor(reason: FailReason) {
    super(`redact falhou: ${reason}`);
    this.name = 'RedactFailure';
    this.reason = reason;
  }
}

/** Hooks used only by tests (inject a failure or a view whose map cannot be resolved). */
export interface RedactorTestHooks {
  /** Throws when this rule id is reached (SR-061, "regra que lança"). */
  readonly throwOnRule?: string;
  /** Extra view appended to the chain (SR-054, "detecção forçada de um valor ausente do original"). */
  readonly extraView?: (text: string) => View | null;
}

interface CompiledRule {
  /** Position in the priority order (index of the pre-filter mask). */
  readonly index: number;
  readonly id: string;
  readonly markerType: string;
  readonly re: RegExp;
  readonly maskGroup: string;
  readonly literals: readonly string[];
  readonly ci: boolean;
  readonly entropy: boolean;
  readonly identifierExclusions: boolean;
  readonly referenceExclusions: boolean;
}

interface Span {
  start: number;
  end: number;
  type: string;
  /** Rule that produced the span ('' for protected markers and value searches). */
  rule: string;
  view: string;
  /** Found by a value search (known secret, walker value, propagation): any span that overlaps it absorbs it (1.1.4). */
  value: boolean;
}

/**
 * Where an accepted span comes from (1.1.4, CORR-04). `value` (known secret, walker value, propagated value) and
 * `base64` (a whole decoded sequence) are secrets in their whole extent: such a span absorbs the non-marker spans it
 * overlaps. Any span absorbs the value spans it overlaps.
 */
type Origin = 'rule' | 'value' | 'base64' | 'continuation';

/**
 * Non-overlapping spans of the original string. An owner map (slot + 1 of the span covering each position, 0 =
 * free) makes `overlaps`, `add`, `extend` and `overlapping` linear in the length of the range they look at, so the
 * cost of a pass stays O(n) in total whatever the insertion order and the number of spans (SEC-004 made overlaps
 * with markers a hot path). A union (`replace`, 1.1.4 absorption) keeps the slot of its largest piece and relabels
 * only the other pieces and the new positions (small-to-large: each position is relabelled O(log n) times per pass),
 * so a union that keeps growing over a long text never costs its whole length at each step.
 */
class SpanSet {
  private readonly owner: Int32Array;
  /** Current span of each slot (a slot freed by `replace` is never reused). */
  private readonly slots: Span[] = [];
  /** Slot of the span that starts at each position. */
  private readonly byStart = new Map<number, number>();
  constructor(length: number) {
    this.owner = new Int32Array(length + 1);
  }
  private at(pos: number): Span | undefined {
    const o = this.owner[pos] ?? 0;
    return o === 0 ? undefined : this.slots[o - 1];
  }
  overlaps(start: number, end: number): boolean {
    const o = this.owner;
    if (o[start] !== 0 || o[end - 1] !== 0) return true;
    for (let i = start + 1; i < end - 1; i++) if (o[i] !== 0) return true;
    return false;
  }
  /** Every position of [start, end) is covered by some span (cost: the length of the range). */
  covers(start: number, end: number): boolean {
    const o = this.owner;
    for (let i = start; i < end; i++) if (o[i] === 0) return false;
    return true;
  }
  add(span: Span): boolean {
    if (this.overlaps(span.start, span.end)) return false;
    const slot = this.slots.push(span) - 1;
    this.owner.fill(slot + 1, span.start, span.end);
    this.byStart.set(span.start, slot);
    return true;
  }
  /**
   * Grows `span` to the right up to `end`, stopping before the first position already covered (SEC-018). Each
   * position is covered at most once per pass, so the total cost stays linear. Returns the new span.
   */
  extend(span: Span, end: number, more: (at: number) => boolean): Span {
    let to = span.end;
    while (to < end && this.owner[to] === 0 && more(to)) to++;
    if (to === span.end) return span;
    const slot = this.byStart.get(span.start);
    if (slot === undefined) return span;
    this.owner.fill(slot + 1, span.end, to);
    const grown: Span = { ...span, end: to };
    this.slots[slot] = grown;
    return grown;
  }
  /** Spans overlapping [start, end), in order (cost: the length of the range). */
  overlapping(start: number, end: number): Span[] {
    const out: Span[] = [];
    let p = start;
    while (p < end) {
      const span = this.at(p);
      if (span === undefined) {
        p++;
        continue;
      }
      out.push(span);
      p = Math.max(p + 1, span.end);
    }
    return out;
  }
  /** The span that starts exactly at `pos`, if any. */
  startingAt(pos: number): Span | undefined {
    const span = this.at(pos);
    return span?.start === pos ? span : undefined;
  }
  /**
   * Replaces `old` spans (sorted by start, all overlapping `span`) by `span`, which covers all of them. The largest
   * old span keeps its slot; the other old spans and the free positions of `span` are relabelled to it.
   */
  replace(old: readonly Span[], span: Span): void {
    let keep = -1;
    let keepLength = -1;
    for (const o of old) {
      const slot = this.byStart.get(o.start);
      if (slot !== undefined && o.end - o.start > keepLength)
        [keep, keepLength] = [slot, o.end - o.start];
      this.byStart.delete(o.start);
    }
    if (keep < 0) keep = this.slots.push(span) - 1;
    const mine = keep + 1;
    const o = this.owner;
    let p = span.start;
    while (p < span.end) {
      if (o[p] === mine) {
        // Inside the kept piece: jump over it.
        p = Math.max(p + 1, this.slots[keep]?.end ?? p + 1);
        continue;
      }
      o[p] = mine;
      p++;
    }
    this.slots[keep] = span;
    this.byStart.set(span.start, keep);
  }
  /** Spans sorted by start. */
  get spans(): readonly Span[] {
    const out: Span[] = [];
    for (const slot of this.byStart.values()) {
      const span = this.slots[slot];
      if (span !== undefined) out.push(span);
    }
    return out.sort((a, b) => a.start - b.start);
  }
}

interface Detection {
  readonly view: View;
  readonly viewStart: number;
  readonly viewEnd: number;
  readonly type: string;
  /** The span took the token tail (SEC-018): its propagated occurrences take it too. */
  readonly tail: boolean;
}

const TOKEN_CHAR = /^[A-Za-z0-9+/=_-]$/;
const isTokenChar = (c: string): boolean => TOKEN_CHAR.test(c);

/**
 * The only pieces of a clipped value that stay in clear (SEC-004b, 1.1.3): pieces made only of blanks, closing
 * punctuation, quotes and `@` — space, tab, CR, LF and `,;.:)]}>'"@`. Nothing else, whatever view or rule is involved.
 */
const KEPT_PIECE = new Set([32, 9, 13, 10, 44, 59, 46, 58, 41, 93, 125, 62, 39, 34, 64]);
function onlyKept(text: string, from: number, to: number): boolean {
  for (let i = from; i < to; i++) if (!KEPT_PIECE.has(text.charCodeAt(i))) return false;
  return true;
}

/** View id of a protected marker found in the text (SEC-004b). */
const MARKER_VIEW = 'marker';
const isMarkerSpan = (s: Span): boolean => s.view === MARKER_VIEW;

/**
 * Token tail (SEC-018): characters of a JWT or of a header credential — `[A-Za-z0-9+/=_.~-]`, the value class of the
 * `header` rules. A mask produced by a rule of kind `jwt` or `header` is extended over the following tail characters
 * of the raw text, so a token longer than the rule's upper bound (JWT payload > 8 KiB, `Bearer` > 1 024) never leaves
 * its end in clear. Other kinds stop where their pattern stops (a `/getMe` after a token stays).
 */
function isTailCode(c: number): boolean {
  return (
    (c >= 48 && c <= 57) ||
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    c === 43 ||
    c === 47 ||
    c === 61 ||
    c === 95 ||
    c === 46 ||
    c === 126 ||
    c === 45
  );
}

/** Shannon entropy per code point, in millibits (floor), exactly as the reference `applyRule`. */
export function shannonMillibits(text: string): number {
  const counts = new Map<string, number>();
  let n = 0;
  for (const c of text) {
    counts.set(c, (counts.get(c) ?? 0) + 1);
    n++;
  }
  if (n === 0) return 0;
  let h = 0;
  for (const k of counts.values()) {
    const p = k / n;
    h -= p * Math.log2(p);
  }
  return Math.floor(h * 1000);
}

const codePointLength = (text: string): number => {
  let n = 0;
  for (const _ of text) n++;
  return n;
};

/** In-memory registry of known secrets (SR-060). Never exported, never serialized, never logged. */
const knownSecrets = new Map<string, string>();
let knownSorted: readonly (readonly [string, string])[] | null = null;

/**
 * The registered secrets in search order: longest first (code points), ties in registration order — the order of
 * the Rust registry, so both engines label a union of overlapping secrets the same way (1.1.4). Which positions are
 * masked does not depend on the order: a value span is absorbed by whatever overlaps it.
 */
function sortedKnown(): readonly (readonly [string, string])[] {
  knownSorted ??= [...knownSecrets].sort((a, b) => codePointLength(b[0]) - codePointLength(a[0]));
  return knownSorted;
}

export function registerKnownSecret(value: string, type = 'conhecido'): void {
  if (typeof value !== 'string' || codePointLength(value) < MIN_KNOWN_SECRET_LENGTH)
    throw new TypeError(
      `registerKnownSecret: valor com menos de ${String(MIN_KNOWN_SECRET_LENGTH)} caracteres`,
    );
  knownSecrets.set(value, /^[a-z0-9_]{1,40}$/.test(type) ? type : 'conhecido');
  knownSorted = null;
}

export function unregisterKnownSecret(value: string): void {
  knownSecrets.delete(value);
  knownSorted = null;
}

export function clearKnownSecrets(): void {
  knownSecrets.clear();
  knownSorted = null;
}

export function knownSecretCount(): number {
  return knownSecrets.size;
}

const jsonEscape = (v: string): string => JSON.stringify(v).slice(1, -1);

/** Encodings of a value searched in the raw text besides the views (SR-054/SR-060). */
function encodingsOf(value: string): string[] {
  const out = new Set<string>([value]);
  const j1 = jsonEscape(value);
  out.add(j1);
  out.add(jsonEscape(j1));
  try {
    const pct = encodeURIComponent(value);
    out.add(pct);
    out.add(pct.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()));
  } catch {
    // lone surrogate: no percent form
  }
  const bytes = utf8Encode(value);
  for (const alphabet of ['std', 'url'] as const) {
    const b = base64Aligned(bytes, alphabet);
    if (b.length >= 16) out.add(b);
  }
  return [...out].filter((e) => e.length > 0);
}

/**
 * For serialized JSON: id of the string literal each unit belongs to (0 = outside any string or a quote) and
 * whether the unit continues an escape sequence (`\n`, `\uXXXX`), so a span cannot start or end inside one.
 */
interface JsonLayout {
  readonly id: Int32Array;
  readonly cont: Uint8Array;
  /** Position of the closing quote of each literal (index = literal id; text length when unterminated). */
  readonly end: Int32Array;
}

function jsonStringLayout(text: string): JsonLayout {
  const id = new Int32Array(text.length + 1);
  const cont = new Uint8Array(text.length + 1);
  const ends: number[] = [0];
  let current = 0;
  let next = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (current === 0) {
      if (c === 34) {
        current = ++next;
        ends.push(text.length);
      }
      continue;
    }
    if (c === 34) {
      ends[current] = i;
      current = 0;
      continue;
    }
    id[i] = current;
    if (c === 92) {
      const len = text.charCodeAt(i + 1) === 117 ? 5 : 1;
      for (let k = 1; k <= len && i + k < text.length; k++) {
        id[i + k] = current;
        cont[i + k] = 1;
      }
      i += len;
    }
  }
  return { id, cont, end: Int32Array.from(ends) };
}

/** JSON punctuation and blanks: what may sit between string literals without being a value (`{}[],:"`, space, tab, CR, LF). */
const JSON_PUNCT = new Set([123, 125, 91, 93, 44, 58, 34, 32, 9, 13, 10]);

/**
 * Final pass of `redactEvent` (1.1.4, CORR-04 item 3): fits [start, end) of the serialized JSON to its string
 * literals so the output stays valid JSON, never by dropping a span in silence.
 *  - Inside a literal: the span is cut at the closing quote of that literal and widened to whole escape sequences at
 *    both ends (a span never starts or ends inside `\n`, `\"` or `\uXXXX`).
 *  - Outside any literal, with something before the first literal it reaches that is not JSON punctuation or a
 *    blank (a number, `true`, `false`, `null`): a VALUE span (`value`: known secret, walker value, propagated value
 *    — an exact secret) cannot be masked in place → throws (the event fails closed). A rule, base64 or continuation
 *    span there is an artifact of the serialization (a pattern that ran across `","` into the next field; the walker
 *    already ran every rule on each string with its own context) → dropped (`null`), as before.
 *  - Punctuation only: the span starts at the first literal it reaches, or is dropped (`null`) if none.
 */
function fitToLiteral(
  layout: JsonLayout,
  text: string,
  start: number,
  end: number,
  value: boolean,
): [number, number] | null {
  let a = start;
  while (a < end && (layout.id[a] ?? 0) === 0) {
    if (!JSON_PUNCT.has(text.charCodeAt(a))) {
      if (value) throw new RedactFailure('exception');
      return null;
    }
    a++;
  }
  if (a >= end) return null;
  const lit = layout.id[a] ?? 0;
  while (a > 0 && layout.cont[a] === 1) a--;
  let b = Math.min(end, layout.end[lit] ?? text.length);
  while (b < text.length && layout.cont[b] === 1) b++;
  return [a, b];
}

export interface Redactor {
  readonly version: string;
  readonly file: RedactRulesFile;
  readonly stats: RedactStats;
  readonly markerTypes: ReadonlySet<string>;
  /** Marker text for a type. */
  marker(type: string): string;
  redactText(text: string, options?: RedactOptions): string;
  /**
   * Internal: one string under a caller-owned deadline; throws RedactFailure. Collects masked values. `jsonFinal`
   * is the final verification pass of `redactEvent` over the serialized event: raw view only, and every span is
   * fitted inside one JSON string literal without splitting an escape sequence (the output stays valid JSON); a
   * value found over a number or `true`/`false`/`null` throws (fail closed, 1.1.4: never a silent drop).
   */
  redactTextStrict(
    text: string,
    deadline: number,
    collect?: Set<string>,
    extraKnown?: ReadonlySet<string>,
    jsonFinal?: boolean,
  ): string;
  /** True when some rule's literal pre-filter passes on the raw text (cheap check). */
  hasLiteral(text: string): boolean;
  resetStats(): void;
}

function emptyStats(): RedactStats {
  return {
    calls: 0,
    rules: {},
    knownSecret: 0,
    propagated: 0,
    continuation: 0,
    base64: 0,
    base64Unexamined: 0,
    markerClipped: 0,
    markerClaimed: 0,
    tokenTail: 0,
    notLocated: 0,
    imagesOmitted: 0,
    walkerMiss: 0,
    contextFallback: 0,
    failClosed: { exception: 0, budget_exceeded: 0, too_large: 0, invalid_spool_line: 0 },
  };
}

/** `REDACT_VERSION` of a validated file: `<catalog_version>+<sha256(JCS)[0..12]>` (SR-067). */
export function computeRedactVersion(file: unknown): string {
  const canonical = canonicalizeRedactRules(file);
  const parsed = RedactRulesFileSchema.parse(file);
  return `${parsed.catalog_version}+${sha256Hex(utf8Encode(canonical)).slice(0, 12)}`;
}

const IMAGE_PREFIX = 'data:image/';
/** URIs `data:image/*;base64,` whose base64 body exceeds this many characters are omitted (SR-063). */
export const MAX_INLINE_IMAGE_CHARS = 16384;
export const IMAGE_OMITTED_TEXT = '[IMAGEM_OMITIDA]';

/** Replaces big `data:image/<subtype>;base64,<body>` URIs by `[IMAGEM_OMITIDA]` (scanning, no regex). */
function omitInlineImages(text: string): { text: string; count: number } {
  if (!text.includes(IMAGE_PREFIX)) return { text, count: 0 };
  let out = '';
  let last = 0;
  let count = 0;
  let from = 0;
  for (;;) {
    const at = text.indexOf(IMAGE_PREFIX, from);
    if (at < 0) break;
    let j = at + IMAGE_PREFIX.length;
    const subStart = j;
    while (j < text.length && j - subStart < 64 && /[a-z0-9.+-]/i.test(text[j] ?? '')) j++;
    if (j === subStart || !text.startsWith(';base64,', j)) {
      from = at + 1;
      continue;
    }
    j += ';base64,'.length;
    const bodyStart = j;
    while (j < text.length && /[A-Za-z0-9+/=]/.test(text[j] ?? '')) j++;
    if (j - bodyStart > MAX_INLINE_IMAGE_CHARS) {
      out += text.slice(last, at) + IMAGE_OMITTED_TEXT;
      last = j;
      count++;
    }
    from = j;
  }
  return count === 0 ? { text, count } : { text: out + text.slice(last), count };
}

/**
 * Builds a redactor from a rules file (validated with `RedactRulesFileSchema`). The default one, bound to
 * `packages/core/redact/rules.json`, is exported by `index.ts`; tests and the reprocessing job may build others.
 */
export function createRedactor(rulesFile: unknown, hooks: RedactorTestHooks = {}): Redactor {
  const file = RedactRulesFileSchema.parse(rulesFile);
  const version = computeRedactVersion(rulesFile);
  const { prefix, suffix } = file.marker;
  const marker = (type: string): string => `${prefix}${type}${suffix}`;
  const markerTypes = new Set(file.marker_types);
  const failMarker = marker(file.fail_closed.marker_type);
  const notLocatedMarker = marker(file.not_located_marker_type);
  /** SEC-018: rules whose masks take the token tail (kinds `jwt` and `header`). */
  const tailRules = new Set(
    file.rules.filter((r) => r.kind === 'jwt' || r.kind === 'header').map((r) => r.id),
  );
  /** SEC-005: type of the base64 masked without a rescan (older files without it: the fail-closed type). */
  const UNEXAMINED = markerTypes.has(BASE64_UNEXAMINED_TYPE)
    ? BASE64_UNEXAMINED_TYPE
    : file.fail_closed.marker_type;
  const maxBytes = file.fail_closed.max_input_bytes;

  const compileExclusions = (list: RedactRulesFile['identifier_exclusions']): RegExp[] =>
    list.map((e) => new RegExp(e.pattern, 'u'));
  const identifierEx = compileExclusions(file.identifier_exclusions);
  const referenceEx = compileExclusions(file.reference_exclusions);

  const rules: CompiledRule[] = file.rules
    .map((r: RedactRule, order) => ({ r, order }))
    .sort((x, y) => y.r.priority - x.r.priority || x.order - y.order)
    .map(({ r }, index) => ({
      index,
      id: r.id,
      markerType: r.marker_type,
      re: new RegExp(r.pattern, `gud${r.case_insensitive ? 'i' : ''}`),
      maskGroup: r.mask_group,
      literals: r.literals,
      ci: r.case_insensitive,
      entropy: r.entropy_filter,
      identifierExclusions: r.identifier_exclusions,
      referenceExclusions: r.reference_exclusions,
    }));

  const jsonDepth = file.views.reduce((d, v) => (v.id === 'json_unescape' ? v.depth : d), 0);
  const cleanCfg: CleanConfig | null = (() => {
    const v = file.views.find(
      (x): x is Extract<RedactRulesFile['views'][number], { id: 'clean' }> => x.id === 'clean',
    );
    if (!v) return null;
    return {
      stripAnsiCsi: v.strip.includes('ansi_csi'),
      stripAnsiOsc: v.strip.includes('ansi_osc'),
      stripZeroWidth: v.strip.includes('zero_width'),
      stripSoftHyphen: v.strip.includes('soft_hyphen'),
      toSpace: new Set(v.to_space.map((u) => parseInt(u.slice(2), 16))),
      nfkc: v.nfkc,
      crlfToLf: v.crlf_to_lf,
    };
  })();
  const hasPercent = file.views.some((v) => v.id === 'percent_decode');
  const b64Cfg: Base64Config | null = (() => {
    const v = file.views.find(
      (x): x is Extract<RedactRulesFile['views'][number], { id: 'base64' }> => x.id === 'base64',
    );
    if (!v) return null;
    return {
      minLength: v.min_length,
      minPrintablePermille: v.min_printable_permille,
      maxSequences: v.max_sequences,
      maxDecodedBytes: v.max_decoded_bytes,
    };
  })();
  const ent = file.entropy;
  const markerRe = new RegExp(
    `${prefix.replace(/[[\]\\^$.|?*+(){}]/g, '\\$&')}[a-z0-9_]{1,40}${suffix.replace(/[[\]\\^$.|?*+(){}]/g, '\\$&')}`,
    'g',
  );

  const escapeRe = (s: string): string => s.replace(/[[\]\\^$.|?*+(){}]/g, '\\$&');
  const literalRe = (ci: boolean): RegExp | null => {
    const lits = [...new Set(rules.filter((r) => r.ci === ci).flatMap((r) => r.literals))].sort(
      (a, b) => b.length - a.length || (a < b ? -1 : 1),
    );
    return lits.length ? new RegExp(lits.map(escapeRe).join('|'), ci ? 'giu' : 'gu') : null;
  };
  const csLiteralRe = literalRe(false);
  const ciLiteralRe = literalRe(true);

  /**
   * Literal pre-filter. One scan per view with an alternation of all literals (longest first, case-sensitive and
   * case-insensitive separately; after each hit the scan resumes one unit later, so overlapping literals are seen):
   * a literal L is present iff it is a substring of some hit (a hit at the position where L starts is L or a longer
   * literal that begins with L). Sound for the `i` flag too: the ci scan uses the same Unicode simple case folding
   * as the rules (`iu`), and hits are folded (lowercase, U+017F → s) before the containment test.
   */
  const scanHits = (re: RegExp | null, text: string, fold: boolean): string[] => {
    if (re === null) return [];
    const found = new Set<string>();
    re.lastIndex = 0;
    for (let m = re.exec(text); m !== null; m = re.exec(text)) {
      found.add(fold ? m[0].toLowerCase().replace(/\u017f/g, 's') : m[0]);
      re.lastIndex = m.index + 1;
    }
    return [...found];
  };
  /** Rules activated by one distinct hit (bounded: hits are literals or their case variants). */
  const hitMasks = new Map<string, Uint8Array>();
  const maskOfHit = (hit: string, ci: boolean): Uint8Array => {
    const key = `${ci ? 'i' : 's'}${hit}`;
    let mask = hitMasks.get(key);
    if (mask === undefined) {
      const fresh = new Uint8Array(rules.length);
      rules.forEach((r, i) => {
        if (r.ci === ci && r.literals.some((l) => hit.includes(l))) fresh[i] = 1;
      });
      mask = fresh;
      if (hitMasks.size < 4096) hitMasks.set(key, mask);
    }
    return mask;
  };
  const activeRules = (view: View): Uint8Array | null => {
    if (view.active !== undefined) return view.active;
    const cs = scanHits(csLiteralRe, view.text, false);
    const ci = scanHits(ciLiteralRe, view.text, true);
    let active: Uint8Array | null = null;
    for (const [list, isCi] of [
      [cs, false],
      [ci, true],
    ] as const) {
      for (const hit of list) {
        const m = maskOfHit(hit, isCi);
        active ??= new Uint8Array(rules.length);
        for (let i = 0; i < m.length; i++) active[i] = (active[i] ?? 0) | (m[i] ?? 0);
      }
    }
    view.active = active;
    return active;
  };
  const stats = emptyStats();

  const buildViews = (text: string, jsonFinal = false): View[] => {
    const first = rawView(text);
    const views: View[] = [first];
    if (jsonFinal) return views;
    let last = first;
    for (let d = 1; d <= jsonDepth; d++) {
      const v = jsonUnescapeView(last, d === 1 ? 'json_unescape' : `json_unescape_${String(d)}`);
      if (v === null) break;
      views.push(v);
      last = v;
    }
    if (cleanCfg) {
      const v = cleanView(last, cleanCfg);
      if (v !== null) {
        views.push(v);
        last = v;
      }
    }
    if (hasPercent) {
      const v = percentDecodeView(last);
      if (v !== null) views.push(v);
    }
    const extra = hooks.extraView?.(text);
    if (extra) views.push(extra);
    // Identical texts give identical detections: keep the first view of each text.
    const seen = new Set<string>();
    return views.filter((v) => (seen.has(v.text) ? false : (seen.add(v.text), true)));
  };

  const passesFilters = (rule: CompiledRule, value: string): boolean => {
    if (rule.entropy) {
      if (codePointLength(value) < ent.min_length) return false;
      if (shannonMillibits(value) < ent.min_millibits_per_char) return false;
    }
    if (rule.identifierExclusions && identifierEx.some((re) => re.test(value))) return false;
    if (rule.referenceExclusions && referenceEx.some((re) => re.test(value))) return false;
    return true;
  };

  /**
   * Matches of one rule in one text, in that text's coordinates (filters applied). With `visit`, each match is
   * handed over as soon as it is found (`take`) instead of being collected, and `free` is checked before the
   * post-filters: a match that would be dropped anyway (overlap) skips the exclusion regexes.
   */
  const ruleMatches = (
    rule: CompiledRule,
    view: View,
    visit?: { free(s: number, e: number): boolean; take(s: number, e: number): void },
  ): [number, number][] => {
    const text = view.text;
    if (activeRules(view)?.[rule.index] !== 1) return [];
    const out: [number, number][] = [];
    const re = rule.re;
    re.lastIndex = 0;
    // Same semantics as matchAll (non-overlapping, leftmost-first; patterns never match the empty string).
    for (let m = re.exec(text); m !== null; m = re.exec(text)) {
      const value = m.groups?.[rule.maskGroup];
      const at = m.indices?.groups?.[rule.maskGroup];
      if (value === undefined || value === '' || at === undefined) continue;
      if (visit && !visit.free(at[0], at[1])) continue;
      if (!passesFilters(rule, value)) continue;
      if (visit) visit.take(at[0], at[1]);
      else out.push(at);
    }
    return out;
  };

  const checkDeadline = (deadline: number): void => {
    if (performance.now() > deadline) throw new RedactFailure('budget_exceeded');
  };

  /** One pass; returns the new text (same string when nothing changed). */
  const pass = (
    text: string,
    deadline: number,
    collect: Set<string> | undefined,
    extraKnown: ReadonlySet<string> | undefined,
    jsonFinal: boolean,
  ): string => {
    const accepted = new SpanSet(text.length);
    for (const m of text.matchAll(markerRe)) {
      accepted.add({
        start: m.index,
        end: m.index + m[0].length,
        type: '',
        rule: '',
        view: MARKER_VIEW,
        value: false,
      });
    }
    const views = buildViews(text, jsonFinal);
    const layout = jsonFinal ? jsonStringLayout(text) : null;
    const detections: Detection[] = [];
    /** SEC-004b: ends of the rule matches that claimed markers (continuation lines are looked for after them). */
    const claimAnchors: Detection[] = [];
    const state = { unlocated: false };

    const rawText = views[0]?.id === 'raw' && views[0].text === text ? views[0] : null;
    /**
     * Token tail characters after a span starting at `from` (SEC-018). In the final JSON pass (1.1.4) the tail stays
     * inside the string literal of the span and never enters an escape sequence (it used to be switched off there,
     * which left the end of a long token in clear).
     */
    const tailFrom = (from: number): ((at: number) => boolean) => {
      if (layout === null) return (at) => isTailCode(text.charCodeAt(at));
      const lit = layout.id[from] ?? 0;
      return (at) =>
        isTailCode(text.charCodeAt(at)) && layout.id[at] === lit && layout.cont[at] === 0;
    };

    const record = (view: View, s: number, e: number, type: string, tail = false): void => {
      if (detections.length >= MAX_SPANS_PER_PASS) throw new RedactFailure('budget_exceeded');
      detections.push({ view, viewStart: s, viewEnd: e, type, tail });
    };

    /**
     * Pieces of [start, end) left free by `markers` (sorted by start, all overlapping the range), in order. A piece
     * made only of kept characters (`KEPT_PIECE`) is not a value and is left out.
     */
    const freePieces = (
      start: number,
      end: number,
      markers: readonly Span[],
    ): [number, number][] => {
      const out: [number, number][] = [];
      let at = start;
      const piece = (from: number, to: number): void => {
        if (to > from && !onlyKept(text, from, to)) out.push([from, to]);
      };
      for (const m of markers) {
        piece(at, Math.min(m.start, end));
        at = Math.max(at, m.end);
      }
      piece(at, end);
      return out;
    };

    /**
     * SEC-004/SEC-004b: the mask of a match overlaps only protected `[REDACTED:` markers (forged, or left by an
     * earlier pass or call: the engine cannot tell them apart, and must not, or `redact(redact(x))` would differ).
     * The markers stay (SR-056) and every free piece of the value is masked, wherever it sits: before, between or
     * after the markers. Only pieces made of blanks, closing punctuation, quotes and `@` stay (1.1.3: no other
     * context is ever kept, so no view and no other rule can widen what stays in clear).
     */
    const clipAroundMarkers = (span: Span, markers: readonly Span[]): boolean => {
      let added = false;
      for (const [from, to] of freePieces(span.start, span.end, markers)) {
        if (!accepted.add({ ...span, start: from, end: to })) continue;
        added = true;
        stats.markerClipped++;
        if (rawText !== null) record(rawText, from, to, span.type);
      }
      return added;
    };

    /**
     * SEC-004b: a marker does not stop the token tail (SEC-018). After the tail, while a marker starts
     * right there, the tail characters that follow it are masked as one more piece (the marker stays) and the tail
     * goes on; markers glued to each other are crossed one by one. A piece made only of kept characters (a
     * final `.`) stays unmasked, and ends the tail unless another marker starts right after it.
     */
    const tailPastMarkers = (span: Span): boolean => {
      const isTail = tailFrom(span.start);
      let end = span.end;
      let grew = false;
      for (;;) {
        const m = accepted.startingAt(end);
        if (m === undefined || !isMarkerSpan(m)) return grew;
        let to = m.end;
        while (to < text.length && isTail(to) && accepted.startingAt(to) === undefined) to++;
        if (to === m.end) {
          end = m.end;
          continue;
        }
        if (onlyKept(text, m.end, to)) {
          // Not a value (a final `.`): it stays, and the tail goes on only if another marker follows it.
          const next = accepted.startingAt(to);
          if (next === undefined || !isMarkerSpan(next)) return grew;
          end = to;
          continue;
        }
        if (!accepted.add({ ...span, start: m.end, end: to })) return grew;
        grew = true;
        stats.markerClipped++;
        if (rawText !== null) record(rawText, m.end, to, span.type);
        end = to;
      }
    };

    /**
     * 1.1.4 (CORR-04 items 1 and 2): `span` overlaps the non-marker spans `old`. A span from a value search or a whole
     * base64 sequence absorbs them; any span absorbs value spans. The union of all of them replaces them, so a short
     * value accepted first never leaves the rest of a longer secret that contains it (or overlaps it) in clear. The
     * union takes the type, rule and view of `span` when it covers every old span, else those of the first old span;
     * it is a value span only if all its pieces are. A span that adds no position is dropped as before. Null =
     * rejected (overlap with a marker, or with a rule/continuation/base64 span that `span` may not absorb).
     */
    const absorb = (span: Span, old: readonly Span[], origin: Origin): Span | null => {
      const first = old[0];
      const last = old[old.length - 1];
      if (first === undefined || last === undefined || old.some(isMarkerSpan)) return null;
      const absorbing = origin === 'value' || origin === 'base64';
      if (!absorbing && !old.every((o) => o.value)) return null;
      if (accepted.covers(span.start, span.end)) return null;
      const covers = old.every((o) => o.start >= span.start && o.end <= span.end);
      const label = covers ? span : first;
      const union: Span = {
        start: Math.min(span.start, first.start),
        end: Math.max(span.end, last.end),
        type: label.type,
        rule: label.rule,
        view: label.view,
        value: span.value && old.every((o) => o.value),
      };
      accepted.replace(old, union);
      return union;
    };

    /** `tail`: extend the mask over the rest of the token (SEC-018); rules of kind `jwt`/`header` only. */
    const accept = (
      view: View,
      s: number,
      e: number,
      type: string,
      origin: Origin,
      rule = '',
      tail = tailRules.has(rule),
    ): boolean => {
      let r = mapRange(view, s, e, text.length);
      if (r === null) {
        state.unlocated = true;
        return false;
      }
      if (layout !== null) {
        r = fitToLiteral(layout, text, r[0], r[1], origin === 'value');
        if (r === null) return false;
      }
      let span: Span = {
        start: r[0],
        end: r[1],
        type,
        rule,
        view: view.id,
        value: origin === 'value',
      };
      if (!accepted.add(span)) {
        const old = accepted.overlapping(span.start, span.end);
        if (old.length > 0 && old.every(isMarkerSpan)) return clipAroundMarkers(span, old);
        // The same rule found, in another view, a larger occurrence of a token it had masked in part (a token
        // split by an invisible character or an escape): the union is the real extent of the token.
        const current = span;
        const grows =
          rule !== '' &&
          old.length > 0 &&
          old.every(
            (o) =>
              o.rule === rule &&
              o.view !== current.view &&
              o.start >= current.start &&
              o.end <= current.end,
          );
        if (grows) accepted.replace(old, span);
        else {
          const union = absorb(span, old, origin);
          if (union === null) return false;
          span = union;
        }
      }
      // The detection keeps the matched value (not the tail): propagation searches it and re-applies the tail.
      const grown = tail ? accepted.extend(span, text.length, tailFrom(span.start)) : span;
      if (grown !== span) stats.tokenTail++;
      record(view, s, e, type, tail);
      if (tail) tailPastMarkers(grown);
      return true;
    };

    const searchValue = (
      value: string,
      type: string,
      counter: 'knownSecret' | 'propagated',
      tail = false,
    ): void => {
      const forms = encodingsOf(value);
      for (const view of views) {
        for (const form of view === views[0] ? forms : [value]) {
          let from = 0;
          for (;;) {
            const at = view.text.indexOf(form, from);
            if (at < 0) break;
            if (accept(view, at, at + form.length, type, 'value', '', tail)) stats[counter]++;
            from = at + form.length;
          }
        }
      }
    };

    // 3. known secrets
    for (const [value, type] of sortedKnown()) searchValue(value, type, 'knownSecret');
    if (extraKnown) for (const value of extraKnown) searchValue(value, 'conhecido', 'propagated');

    // 4. rules × views
    for (const [i, rule] of rules.entries()) {
      if ((i & 7) === 0) checkDeadline(deadline);
      if (hooks.throwOnRule === rule.id) throw new Error('falha injetada (teste)');
      for (const view of views) {
        const free = (s: number, e: number): boolean => {
          const r = mapRange(view, s, e, text.length);
          if (r === null || !accepted.overlaps(r[0], r[1])) return true;
          const old = accepted.overlapping(r[0], r[1]);
          if (old.every(isMarkerSpan)) {
            // SEC-004b, marker-only value: the rule takes the markers as its whole value (only markers plus kept
            // pieces). Nothing is masked and the match is dropped, but it never shields anything: a later match over
            // the same markers is clipped like any other. The end of the match anchors a continuation line (step 5).
            // Checked before the post-filters: a marker is never a value, whatever the exclusions say.
            if (freePieces(r[0], r[1], old).length === 0) {
              stats.markerClaimed += old.length;
              claimAnchors.push({
                view,
                viewStart: s,
                viewEnd: e,
                type: rule.markerType,
                tail: false,
              });
              return false;
            }
            return true;
          }
          // Same-rule overlap from another view, or value spans (1.1.4): let `accept` decide whether it grows over or
          // absorbs them.
          return old.every(
            (o) => isMarkerSpan(o) || o.value || (o.rule === rule.id && o.view !== view.id),
          );
        };
        ruleMatches(rule, view, {
          free,
          take: (s, e) => {
            if (accept(view, s, e, rule.markerType, 'rule', rule.id))
              stats.rules[rule.id] = (stats.rules[rule.id] ?? 0) + 1;
          },
        });
      }
    }

    // 5. continuation lines
    if (ent.continuation_line) {
      const continueAfter = (d: Detection): void => {
        const t = d.view.text;
        let p = d.viewEnd;
        if (t.charCodeAt(p) === 13) p++;
        if (t.charCodeAt(p) !== 10) return;
        p++;
        const indentStart = p;
        while (p - indentStart < 64 && (t.charCodeAt(p) === 32 || t.charCodeAt(p) === 9)) p++;
        if (p === indentStart) return;
        const tokStart = p;
        while (p < t.length && p - tokStart <= 512 && isTokenChar(t[p] ?? '')) p++;
        const len = p - tokStart;
        if (len < ent.min_length || len > 512) return;
        if (p < t.length && t.charCodeAt(p) !== 10 && t.charCodeAt(p) !== 13) return;
        const token = t.slice(tokStart, p);
        if (shannonMillibits(token) < ent.min_millibits_per_char) return;
        if (identifierEx.some((re) => re.test(token)) || referenceEx.some((re) => re.test(token)))
          return;
        if (accept(d.view, tokStart, p, d.type, 'continuation')) stats.continuation++;
      };
      // Claim anchors first (SEC-004b: a marker taken as a value is followed like the value it stands for), then
      // the detections. That array grows while it is iterated: a continuation line can be followed by another one.
      for (const d of claimAnchors) continueAfter(d);
      for (const d of detections) continueAfter(d);
    }

    // 6. base64 (one level, raw text only)
    if (b64Cfg) {
      checkDeadline(deadline);
      const raw = views[0] ?? rawView(text);
      for (const seq of findBase64Sequences(text, b64Cfg, (s, e) => accepted.covers(s, e))) {
        // SEC-005: printable base64 the limits left unscanned is masked whole (never a silent fail-open).
        if (!seq.examined) {
          if (accept(raw, seq.start, seq.end, UNEXAMINED, 'base64')) stats.base64Unexamined++;
          continue;
        }
        const inner = rawView(seq.decoded);
        let hit: { type: string; rule: string } | null = null;
        for (const [value, type] of sortedKnown()) {
          if (seq.decoded.includes(value)) {
            hit = { type, rule: 'conhecido' };
            break;
          }
        }
        if (hit === null) {
          for (const rule of rules) {
            if (ruleMatches(rule, inner).length > 0) {
              hit = { type: rule.markerType, rule: rule.id };
              break;
            }
          }
        }
        if (hit !== null && accept(raw, seq.start, seq.end, hit.type, 'base64')) {
          stats.base64++;
          if (hit.rule !== 'conhecido') stats.rules[hit.rule] = (stats.rules[hit.rule] ?? 0) + 1;
        } else if (
          hit === null &&
          seq.truncated &&
          accept(raw, seq.start, seq.end, UNEXAMINED, 'base64')
        ) {
          stats.base64Unexamined++;
        }
      }
    }

    // 7. propagation of the accepted values to every other occurrence
    const values = new Map<string, Detection>();
    for (const d of detections) {
      // Values longer than MAX_PROPAGATED_LENGTH are not propagated: their encodings cost O(n) each and a token that
      // long is caught again by its own rule (PEM, JWT) wherever it appears.
      if (d.viewEnd - d.viewStart > MAX_PROPAGATED_LENGTH) continue;
      const v = d.view.text.slice(d.viewStart, d.viewEnd);
      if (codePointLength(v) >= MIN_KNOWN_SECRET_LENGTH && !values.has(v)) values.set(v, d);
    }
    for (const [v, d] of values) {
      collect?.add(v);
      searchValue(v, d.type, 'propagated', d.tail);
    }

    if (state.unlocated) {
      stats.notLocated++;
      return notLocatedMarker;
    }
    const spans = accepted.spans.filter((s) => s.type !== '');
    if (spans.length === 0) return text;
    let out = '';
    let last = 0;
    for (const s of spans) {
      out += text.slice(last, s.start) + marker(s.type);
      last = s.end;
    }
    return out + text.slice(last);
  };

  const redactTextStrict = (
    input: string,
    deadline: number,
    collect?: Set<string>,
    extraKnown?: ReadonlySet<string>,
    jsonFinal = false,
  ): string => {
    if (typeof input !== 'string') throw new RedactFailure('exception');
    if (input.length * 3 > maxBytes && utf8Length(input) > maxBytes)
      throw new RedactFailure('too_large');
    const img = omitInlineImages(input);
    stats.imagesOmitted += img.count;
    let current = img.text;
    for (let i = 0; i < MAX_PASSES; i++) {
      const next = pass(current, deadline, collect, i === 0 ? extraKnown : undefined, jsonFinal);
      if (next === current) return current;
      current = next;
    }
    throw new RedactFailure('budget_exceeded');
  };

  const redactor: Redactor = {
    version,
    file,
    stats,
    markerTypes,
    marker,
    redactTextStrict,
    hasLiteral: (text: string): boolean => activeRules(rawView(text)) !== null,
    redactText(text: string, options: RedactOptions = {}): string {
      stats.calls++;
      const deadline = performance.now() + (options.budgetMs ?? defaultBudgetMs(text.length));
      try {
        return redactTextStrict(text, deadline);
      } catch (err) {
        const reason = err instanceof RedactFailure ? err.reason : 'exception';
        stats.failClosed[reason]++;
        return failMarker;
      }
    },
    resetStats(): void {
      Object.assign(stats, emptyStats());
    },
  };
  return redactor;
}
