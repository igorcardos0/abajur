// Public API of src/redact (O1-BE-02a.2), exported as "@escritorio/core/redact". Pure and synchronous: no node:*,
// no I/O. See README.md in this folder (API, decisions, parity with the Rust hook).
import { TARGET_MAX_LENGTH, type JsonObject, type NormalizedEvent } from '@escritorio/contracts';
import rulesFile from '../../redact/rules.json' with { type: 'json' };
import type { RedactedEvent, RedactedPayload, RedactedString } from '../ports.ts';
import { markRedacted } from '../redacted.ts';
import { createRedactor, type RedactOptions, type RedactStats, type Redactor } from './engine.ts';
import { failClosedPayload, redactValue } from './walker.ts';

export {
  BUDGET_MS_PER_MIB,
  DEFAULT_BUDGET_MS,
  DEFAULT_EVENT_BUDGET_MS,
  defaultBudgetMs,
  FAIL_REASONS,
  IMAGE_OMITTED_TEXT,
  MAX_INLINE_IMAGE_CHARS,
  MAX_PASSES,
  MAX_SPANS_PER_PASS,
  MIN_KNOWN_SECRET_LENGTH,
  RedactFailure,
  clearKnownSecrets,
  computeRedactVersion,
  createRedactor,
  knownSecretCount,
  registerKnownSecret,
  shannonMillibits,
  unregisterKnownSecret,
  type FailReason,
  type RedactOptions,
  type RedactStats,
  type Redactor,
  type RedactorTestHooks,
} from './engine.ts';
export { MAX_REOPEN_DEPTH, failClosedPayload, type FailClosedPayload } from './walker.ts';

/** Builds the redactor of the production catalog; if the file is invalid, every call fails closed. */
function loadDefault(): Redactor | null {
  try {
    return createRedactor(rulesFile);
  } catch {
    return null;
  }
}
const engine = loadDefault();

/** `"<catalog_version>+<sha256(JCS of rules.json)[0..12]>"` (SR-067); `"invalido+000000000000"` if the file is bad. */
export const REDACT_VERSION: string = engine?.version ?? 'invalido+000000000000';

const FAIL_TEXT = '[REDACTED:falha_redact]';

const isJsonObject = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Masks secrets in a text (views, rules, known secrets, idempotent). Never throws; fails closed. The result is a
 * {@link RedactedString} (SR-051, SEC-054): the only producer of the type.
 */
export function redactText(text: string, options?: RedactOptions): RedactedString {
  return (engine ? engine.redactText(text, options) : FAIL_TEXT) as RedactedString;
}

/**
 * Masks a JSON object (same walk as {@link redactEvent}) and brands it {@link RedactedPayload} (SR-051, SEC-054): the
 * only producer of the type. `null` when the walk did not give back an object (the caller keeps what it had).
 */
export function redactPayload(
  payload: JsonObject,
  options?: RedactOptions,
): RedactedPayload | null {
  const masked = redactEvent(payload, options);
  return isJsonObject(masked) ? (masked as RedactedPayload) : null;
}

/** Masks any JSON-like value (keys and values, JSON inside strings, final pass). Never throws; fails closed. */
export function redactEvent(value: unknown, options?: RedactOptions): unknown {
  return engine ? redactValue(engine, value, options) : failClosedPayload('exception', value);
}

/** Cuts a masked target to the contract limit without splitting a marker. */
function fitTarget(text: string): string {
  if (text.length <= TARGET_MAX_LENGTH) return text;
  let cut = TARGET_MAX_LENGTH - 1;
  const open = text.lastIndexOf('[REDACTED:', cut);
  if (open >= 0 && text.indexOf(']', open) >= cut) cut = open;
  // Never end on a high surrogate.
  const c = text.charCodeAt(cut - 1);
  if (c >= 0xd800 && c <= 0xdbff) cut -= 1;
  return `${text.slice(0, cut)}…`;
}

/**
 * Masks `target` and `payload` of a normalized event and records `redact_version` (SR-064): the structural fields
 * (ids, kind, source, ts, usage, project_dir, …) are copied untouched. The result still passes
 * `NormalizedEventSchema`.
 */
export function redactNormalizedEvent(
  event: NormalizedEvent,
  options?: RedactOptions,
): RedactedEvent {
  const masked = redactEvent(event.payload, options);
  const payload: JsonObject = isJsonObject(masked)
    ? masked
    : (failClosedPayload('exception', event.payload) as unknown as JsonObject);
  const out: NormalizedEvent = { ...event, payload, redact_version: REDACT_VERSION };
  if (event.target !== undefined) out.target = fitTarget(redactText(event.target, options));
  return markRedacted(out);
}

/**
 * Private redactor of {@link detectSecrets}: its counters never mix with the ones of the default redactor. Built on
 * the first call (dev/test tripwire only), so importing the module costs nothing extra.
 */
let detector: Redactor | null | undefined;

/** Id returned by {@link detectSecrets} when the text would change but no catalog rule names why (known secret...). */
export const UNNAMED_DETECTION = 'indeterminada';

/**
 * Detection only (SR-116, pedido P-2 of lead-frontend): the ids of the catalog rules that would mask something in
 * `text`, sorted; empty when nothing would change. Never returns the text nor the matched part. A text the engine
 * cannot finish (time budget, size) fails closed in the redact, but here it is not evidence of a secret: empty.
 * For the tripwire of the renderer adapters (dev and test builds only).
 */
export function detectSecrets(text: string, options?: RedactOptions): readonly string[] {
  if (text.length === 0) return [];
  detector ??= loadDefault();
  if (detector === null) return [];
  detector.resetStats();
  const masked = detector.redactText(text, options);
  if (masked === text) return [];
  const ids = Object.keys(detector.stats.rules).sort();
  if (ids.length > 0) return ids;
  const failedClosed = Object.values(detector.stats.failClosed).some((n) => n > 0);
  return failedClosed ? [] : [UNNAMED_DETECTION];
}

/** Counters of the default redactor (rule ids and reasons only, never values). */
export function getRedactStats(): RedactStats {
  return engine ? structuredClone(engine.stats) : structuredCloneEmpty();
}

function structuredCloneEmpty(): RedactStats {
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

export function resetRedactStats(): void {
  engine?.resetStats();
}

/** The validated production catalog (read-only view; for diagnostics and the conformance generator). */
export const RULES_FILE: unknown = rulesFile;
