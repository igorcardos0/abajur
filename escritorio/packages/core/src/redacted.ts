/**
 * Unforgeable mark of a masked event (SEC-009 / AUT-06, SR-051, SR-066). The type brand of `RedactedEvent`
 * (ports.ts) only stops a raw `NormalizedEvent` from compiling; a cast (`as RedactedEvent`) still fabricates one.
 * This module adds the runtime half: a module-private `WeakSet` of the event objects that came out of
 * `redactNormalizedEvent` or crossed an explicit trust boundary (`trustRedacted`, subpath `@escritorio/core/trusted`).
 * The registry is not exported from any entry of the package, so nothing outside can add to it.
 *
 * The consumers (reducer, metrics) call {@link verifiedEvent}: an event that is not in the registry is reduced
 * fail-closed, with its free text dropped (`target` removed, `payload` emptied). Structural fields (SR-064) stay,
 * so the scene still moves, but no unverified string reaches the state, the views or the balloon.
 *
 * Pure module: no `node:*`, safe for the renderer.
 */
import type { NormalizedEvent } from '@escritorio/contracts';
import type { RedactedState } from './office-state/types.ts';
import type { RedactedEvent } from './ports.ts';

const VERIFIED = new WeakSet<object>();

/** Where a trusted (already masked) event comes from. Documentation and grep target, never a permission. */
export type TrustedSource =
  /** SQLite of packages/db and other stores that only hold masked rows. */
  | 'store'
  /** Events received from the main process over the typed IPC (the main process masked them). */
  | 'ipc'
  /** Versioned fixtures (tests/fixtures/events) and test helpers. */
  | 'fixture';

/** Registers an event produced by the redact engine. Internal: never re-exported by an entry point. */
export function markRedacted(event: NormalizedEvent): RedactedEvent {
  const frozen = Object.isFrozen(event) ? event : Object.freeze(event);
  VERIFIED.add(frozen);
  return frozen as RedactedEvent;
}

/** True when `value` is an event registered by the redact engine or by `trustRedacted`. */
export function isRedacted(value: unknown): value is RedactedEvent {
  return typeof value === 'object' && value !== null && VERIFIED.has(value);
}

/**
 * Trust boundary: marks an event as already masked WITHOUT running redact, for the sources of
 * {@link TrustedSource} only. Returns a frozen shallow copy (the caller's object is not frozen),
 * the same one for the same object. Never use it on an
 * event that came from the spool, the SDK or a transcript: those go through `redactNormalizedEvent`.
 */
const TRUSTED = new WeakMap<object, RedactedEvent>();

export function trustRedacted(event: NormalizedEvent, _source: TrustedSource): RedactedEvent {
  if (isRedacted(event)) return event;
  // The same object trusted again (the renderer re-reduces its events) gives the same copy.
  const hit = TRUSTED.get(event);
  if (hit !== undefined) return hit;
  const copy = Object.freeze({ ...event }) as RedactedEvent;
  VERIFIED.add(copy);
  TRUSTED.set(event, copy);
  return copy;
}

// ------------------------------------------------------------------------------------------------- states
// SR-129 / SEC-054 (O3-CORR ciclo 2, pedido O3-CORR-1-dados §4): the runtime half of `RedactedState`. `createSnapshot`
// is the only producer; packages/db `saveSnapshot` refuses a state that is not in this registry, so a cast
// (`as RedactedState`) fails closed at runtime too.
const VERIFIED_STATES = new WeakSet<object>();

/** Registers a snapshot made by `createSnapshot`. Internal: never re-exported by an entry point. */
export function markRedactedState<T extends object>(state: T): T {
  VERIFIED_STATES.add(state);
  return state;
}

/** True when `value` is a snapshot produced by `createSnapshot` (or passed through `trustRedactedState`). */
export function isRedactedState(value: unknown): value is RedactedState {
  return typeof value === 'object' && value !== null && VERIFIED_STATES.has(value);
}

/**
 * Trust boundary for snapshot states that did not come from `createSnapshot` in this process: versioned fixtures,
 * benches and tests (`fixture`), or a state read back from the store (`store`). Same rule as {@link trustRedacted}.
 */
export function trustRedactedState(state: object, _source: TrustedSource): RedactedState {
  VERIFIED_STATES.add(state);
  return state as RedactedState;
}

/**
 * The event itself when verified; otherwise a fail-closed copy without its free text (`target`, `payload`).
 * Unverified copies are cached per object so repeated reductions of the same event stay cheap.
 */
const STRIPPED = new WeakMap<object, RedactedEvent>();

export function verifiedEvent(event: RedactedEvent): RedactedEvent {
  if (VERIFIED.has(event)) return event;
  const hit = STRIPPED.get(event);
  if (hit !== undefined) return hit;
  const copy: Partial<NormalizedEvent> = { ...event, payload: {} };
  delete copy.target;
  const stripped = Object.freeze(copy) as RedactedEvent;
  STRIPPED.set(event, stripped);
  return stripped;
}
