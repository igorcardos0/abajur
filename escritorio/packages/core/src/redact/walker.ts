/**
 * `redactEvent` (SR-053): walks objects and arrays, masking keys and string values. A string value is masked
 * together with its key (`"key":"value"`, so `{"password":"x"}` and `"SessionToken": "…"` keep their context);
 * strings holding JSON (start with `{` or `[`) are reopened up to depth 3 and reserialized only when something
 * inside changed. Image blocks are replaced by a placeholder (SR-063). Then a final verification pass runs over the
 * serialized result with every value masked so far (cross-field propagation): if it changes something, the change
 * counts as `walkerMiss` and the final version wins when it is still valid JSON; otherwise fail closed (SR-061).
 * 1.1.4 (CORR-04): in that pass a span is fitted to its string literal (whole escape sequences, token tail inside the
 * literal) and a value found over a JSON number or `true`/`false`/`null` fails the event closed (never a silent drop).
 * 1.1.5 (SEC-049): a number ≥ 1000 under a key with context is masked as `"key":"<digits>"` and becomes the masked
 * string when that changes it (`{"password":12345678901234}` → `{"password":"[REDACTED:segredo]"}`).
 * The output is always `JSON.parse`-able.
 */
import { FORBIDDEN_KEYS, MAX_JSON_DEPTH } from '@escritorio/contracts';
import {
  DEFAULT_EVENT_BUDGET_MS,
  RedactFailure,
  type FailReason,
  type RedactOptions,
  type Redactor,
} from './engine.ts';
import { utf8Length } from './sha256.ts';

/** Depth of JSON reopened inside strings (SR-053). */
export const MAX_REOPEN_DEPTH = 3;

export interface FailClosedPayload {
  readonly redact_falhou: true;
  readonly motivo: FailReason;
  readonly tamanho: number;
}

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

interface WalkCtx {
  readonly r: Redactor;
  readonly deadline: number;
  readonly collect: Set<string>;
  readonly ancestors: Set<object>;
  /** Results of short strings already masked in this call (keys and values repeat a lot). */
  readonly memo: Map<string, string>;
}

const MEMO_MAX_LENGTH = 512;

function mask(ctx: WalkCtx, text: string): string {
  if (text.length > MEMO_MAX_LENGTH) return ctx.r.redactTextStrict(text, ctx.deadline, ctx.collect);
  let out = ctx.memo.get(text);
  if (out === undefined) {
    out = ctx.r.redactTextStrict(text, ctx.deadline, ctx.collect);
    ctx.memo.set(text, out);
  }
  return out;
}

const isPlainObject = (v: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

function sizeOf(value: unknown): number {
  try {
    if (typeof value === 'string') return utf8Length(value);
    const s = JSON.stringify(value);
    return typeof s === 'string' ? utf8Length(s) : 0;
  } catch {
    return 0;
  }
}

export function failClosedPayload(reason: FailReason, value: unknown): FailClosedPayload {
  return { redact_falhou: true, motivo: reason, tamanho: sizeOf(value) };
}

function reopenJson(text: string, ctx: WalkCtx, reopenDepth: number): string {
  if (reopenDepth >= MAX_REOPEN_DEPTH) return text;
  const t = text.trimStart();
  if (!(t.startsWith('{') || t.startsWith('['))) return text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text;
  }
  if (parsed === null || typeof parsed !== 'object') return text;
  const before = JSON.stringify(parsed);
  const walked = walk(parsed, ctx, 0, reopenDepth + 1);
  const after = JSON.stringify(walked);
  return after === before ? text : after;
}

/** A string not attached to a key (array element, top level, key of a non-string value). */
function maskLoose(text: string, ctx: WalkCtx, reopenDepth: number): string {
  return mask(ctx, reopenJson(text, ctx, reopenDepth));
}

/**
 * Masks a key/value pair. The value is masked on its own first (raw text, every view); when the key passes the
 * literal pre-filter (it may give context: `password`, `SessionToken`, `Authorization`), `"key":"value"` is masked
 * again together and read back; falls back to masking them separately.
 */
function maskPair(key: string, rawValue: string, ctx: WalkCtx): [string, string] {
  const value = mask(ctx, rawValue);
  if (!ctx.r.hasLiteral(key)) return [mask(ctx, key), value];
  const rendered = `${JSON.stringify(key)}:${JSON.stringify(value)}`;
  const out = mask(ctx, rendered);
  if (out === rendered) return [key, value];
  try {
    const obj = JSON.parse(`{${out}}`) as Record<string, unknown>;
    const keys = Object.keys(obj);
    const k = keys[0];
    const v = k === undefined ? undefined : obj[k];
    if (keys.length === 1 && k !== undefined && typeof v === 'string') return [k, v];
  } catch {
    // fall through
  }
  ctx.r.stats.contextFallback++;
  return [mask(ctx, key), mask(ctx, value)];
}

/** SEC-049 (1.1.5): a number under a key is examined from this magnitude on (4 digits: PINs, numeric passwords). */
export const MIN_SECRET_NUMBER = 1000;

/**
 * SEC-049 (1.1.5): a JSON number under a key that gives context (`{"password": 12345678901234}`) is masked like the
 * same value in a string: the pair `"key":"<digits>"` goes through `maskPair`, and when the value changes the
 * number becomes the masked string (the type change is accepted, as in a fail-closed payload). Numbers below
 * {@link MIN_SECRET_NUMBER} and keys without a literal of the catalog keep the old path (`input_tokens`, `pid`).
 */
function maskNumberUnderKey(key: string, n: number, ctx: WalkCtx): [string, Json] {
  if (!Number.isFinite(n) || Math.abs(n) < MIN_SECRET_NUMBER || !ctx.r.hasLiteral(key)) {
    return [mask(ctx, key), Number.isFinite(n) ? n : null];
  }
  const rendered = String(n);
  const [k, v] = maskPair(key, rendered, ctx);
  return v === rendered ? [mask(ctx, key), n] : [k, v];
}

function imageBlock(obj: Record<string, unknown>): Json | null {
  if (obj.type !== 'image') return null;
  const src = obj.source;
  if (src === null || typeof src !== 'object' || Array.isArray(src)) return null;
  const s = src as Record<string, unknown>;
  if (s.type !== 'base64') return null;
  const data = typeof s.data === 'string' ? s.data : '';
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  const mime = typeof s.media_type === 'string' ? s.media_type : null;
  return {
    type: 'image',
    omitido: true,
    mime: mime !== null && /^[a-z0-9.+/-]{1,64}$/i.test(mime) ? mime : null,
    bytes: Math.max(0, Math.floor((data.length * 3) / 4) - pad),
  };
}

function walk(value: unknown, ctx: WalkCtx, depth: number, reopenDepth: number): Json | undefined {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return maskLoose(value, ctx, reopenDepth);
  if (typeof value === 'bigint') return mask(ctx, value.toString());
  if (typeof value !== 'object') return undefined; // undefined, function, symbol: dropped like JSON.stringify
  if (depth >= MAX_JSON_DEPTH) throw new RedactFailure('too_large');
  if (ctx.ancestors.has(value)) throw new RedactFailure('exception');
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return { omitido: true, tipo: 'binario', bytes: value.byteLength };
  }
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  ctx.ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return (value as unknown[]).map((item) => walk(item, ctx, depth + 1, reopenDepth) ?? null);
    }
    const obj = value as Record<string, unknown>;
    if (isPlainObject(value)) {
      const img = imageBlock(obj);
      if (img !== null) {
        ctx.r.stats.imagesOmitted++;
        return img;
      }
    }
    const out: Record<string, Json> = {};
    for (const key of Object.keys(obj)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      const raw = obj[key];
      let k: string;
      let v: Json | undefined;
      if (typeof raw === 'string') {
        [k, v] = maskPair(key, reopenJson(raw, ctx, reopenDepth), ctx);
      } else if (typeof raw === 'number') {
        [k, v] = maskNumberUnderKey(key, raw, ctx);
      } else {
        v = walk(raw, ctx, depth + 1, reopenDepth);
        if (v === undefined) continue;
        k = mask(ctx, key);
      }
      let unique = k;
      for (let n = 2; Object.hasOwn(out, unique); n++) unique = `${k} (${String(n)})`;
      out[unique] = v;
    }
    return out;
  } finally {
    ctx.ancestors.delete(value);
  }
}

/** Masks any JSON-like value; never throws; the result is JSON-serializable and parseable. */
export function redactValue(r: Redactor, value: unknown, options: RedactOptions = {}): unknown {
  r.stats.calls++;
  const deadline = performance.now() + (options.budgetMs ?? DEFAULT_EVENT_BUDGET_MS);
  const ctx: WalkCtx = { r, deadline, collect: new Set(), ancestors: new Set(), memo: new Map() };
  try {
    const walked = walk(value, ctx, 0, 0);
    if (walked === undefined) return null;
    if (walked === null || typeof walked === 'number' || typeof walked === 'boolean') return walked;
    const serialized = JSON.stringify(walked);
    // Safety net (SR-053): raw view of the serialized event plus every value masked by the walker.
    const final = r.redactTextStrict(serialized, deadline, undefined, ctx.collect, true);
    if (final === serialized) return walked;
    r.stats.walkerMiss++;
    try {
      return JSON.parse(final) as unknown;
    } catch {
      throw new RedactFailure('exception');
    }
  } catch (err) {
    const reason = err instanceof RedactFailure ? err.reason : 'exception';
    r.stats.failClosed[reason]++;
    return typeof value === 'string'
      ? r.marker(r.file.fail_closed.marker_type)
      : failClosedPayload(reason, value);
  }
}
