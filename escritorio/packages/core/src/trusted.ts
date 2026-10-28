// Entry `@escritorio/core/trusted` (SEC-009): the explicit trust boundary for events that are already masked
// (store, IPC of the main process, fixtures). Kept out of the main entry so its use is visible and lintable.
import type { NormalizedEvent } from '@escritorio/contracts';
import type { RedactedEvent } from './ports.ts';
import { trustRedacted } from './redacted.ts';

export {
  isRedacted,
  isRedactedState,
  trustRedacted,
  trustRedactedState,
  type TrustedSource,
} from './redacted.ts';

/**
 * Legacy name of `trustRedacted(event, 'store')`. SEC-044 (O3-CORR ciclo 1): no longer exported by the main entry
 * (`@escritorio/core`), only by this boundary, which the lint of apps/web restricts. Marks an event as already masked
 * WITHOUT running redact. Only for events read back from a store that holds masked data exclusively (SQLite of
 * packages/db, the IPC of the main process, the versioned fixtures in tests/fixtures/events) and for tests. Never use
 * it on an event that came from the spool, the SDK or a transcript. Returns a frozen shallow copy.
 */
export function assumeRedacted(event: NormalizedEvent): RedactedEvent {
  return trustRedacted(event, 'store');
}
