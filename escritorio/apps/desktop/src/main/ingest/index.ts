// Public entry of the ingestion front (O2-BE-03c.2): `createIngestService` implements `IngestService` and
// `DataQueries` (ports.ts). Production runs the engine in a worker_thread (`mode: 'worker'`, `workerPath` =
// dist/main/ingest-worker.mjs); tests and the fallback (worker bundle missing, `worker_entry_missing`) run it inline.
import type { IngestService, IngestServiceOptions } from './ports.ts';
import { buildIngestService, type IngestQueries } from './service.ts';

export type { IngestQueries } from './service.ts';
export type * from './ports.ts';

/** Creates the ingestor. Call `start()` (idempotent) and, when the app quits, `stop()` off the window-close path. */
export function createIngestService(
  options: IngestServiceOptions,
): IngestService & { readonly queries: IngestQueries } {
  return buildIngestService(options);
}
