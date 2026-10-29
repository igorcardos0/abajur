// Tunables of the ingestor (O2-BE-03c.2). Every limit here is a requirement of the plan or of the threat model; the
// source is named next to each one. Tests override the timing ones through `EngineTuning`.

/** Batch closes at this many events (docs/dados/ingestao.md §7, SR-047). */
export const BATCH_MAX_EVENTS = 500;
/** ...or this long after its first line arrived (briefing: ~50-100 ms; RNF-02 leaves ~1 s end to end). */
export const BATCH_WINDOW_MS = 50;
/** ...or when the raw text buffered reaches this size (bounds the memory of a backlog of big lines). */
export const BATCH_MAX_BYTES = 16 * 1024 * 1024;
/** Longest spool line read in full (SR-041). Longer lines become a metadata-only event. */
export const MAX_LINE_BYTES = 8 * 1024 * 1024;
/** Bytes kept from the start and from the end of an oversized line to salvage the envelope and the ids. */
export const OVERSIZE_SCAN_BYTES = 64 * 1024;
/** Bytes read from one spool file per pump step (keeps the worker responsive to queries and heartbeats). */
export const READ_CHUNK_BYTES = 1024 * 1024;
/** Periodic scan of the spool, the fallback of `fs.watch` (well under RNF-02). */
export const SCAN_INTERVAL_MS = 250;
/**
 * USO-01: spacing of the scans of the spools left inside MSIX packages (spool-roots.ts, read only, no `fs.watch`): a
 * hook still writing there (a Claude Desktop session started before the hooks were reconfigured) shows within this time.
 */
export const IMPORT_SCAN_EVERY_MS = 60_000;
/** Spool files consumed and idle for this long are deleted (SR-048). */
export const CLEANUP_IDLE_MS = 10 * 60 * 1000;
/** How often the idle loop looks for spool files to delete. */
export const CLEANUP_EVERY_MS = 30 * 1000;
/** Idle time before the aggregate refresh / reprocessing run, and their minimum spacing. */
export const IDLE_JOB_DELAY_MS = 300;
export const AGGREGATE_REFRESH_EVERY_MS = 1000;
/** Backoff of a failed write (disk full, I/O, busy): from the first to the last value, doubling. */
export const RETRY_FIRST_MS = 500;
export const RETRY_MAX_MS = 30_000;
/** SR-126: how often the free disk of the database volume is read (`diskSpaceLevel`, one `statfs`). */
export const DISK_CHECK_EVERY_MS = 30_000;
/** Events accepted through `submit` while they wait for a batch (back-pressure: the overflow is dropped and counted). */
export const SUBMIT_QUEUE_MAX = 10_000;
/** Lines of the quarantine log kept (metadata only: file, offsets, code). */
export const QUARANTINE_LOG_MAX_BYTES = 1024 * 1024;

/** Worker heartbeat and watchdog (REC-02, SR-047). */
export const HEARTBEAT_EVERY_MS = 500;
/** No message at all from the worker for this long, outside a declared job: it is hung. */
export const HANG_TIMEOUT_MS = 10_000;
/**
 * `busy_timeout` of the database handle (`BUSY_TIMEOUT_MS` of @escritorio/db), mirrored here because importing the
 * package would load the native SQLite module into the main thread, where this file is also used. `watchdog.test.ts`
 * fails if it drifts from the package value or from the PRAGMA of a real connection.
 */
export const DB_BUSY_TIMEOUT_MS = 5_000;
/**
 * SR-047 (decision of the techlead, 2026-10-28): the watchdog of a batch is 8 s, not the 2 s of the requirement. A batch
 * may legitimately wait up to `busy_timeout` (5 s) for the write lock of another connection and then fail with a
 * typed `BUSY` and retry; with 2 s the watchdog would kill a healthy worker on every contended lock and, after 3
 * restarts a minute, stop the ingestion for good. The invariant is `batch > DB_BUSY_TIMEOUT_MS` (here +3 s for the
 * redact and the transaction itself); a batch beyond 8 s is a real hang (runaway rule) and goes to fail-closed (SR-061).
 */
export const BATCH_JOB_LIMIT_MS = 8_000;
/** Longest time a declared job may run before the worker is restarted. */
export const JOB_LIMIT_MS = {
  batch: BATCH_JOB_LIMIT_MS,
  refresh: 120_000,
  reprocess: 120_000,
  cleanup: 30_000,
  query: 30_000,
  delete: 600_000,
} as const;
export type JobKind = keyof typeof JOB_LIMIT_MS;
/** Period of the watchdog tick of the service (main thread). */
export const WATCHDOG_EVERY_MS = 250;
/**
 * O3-CORR-2.3 (QA-214): a watchdog tick that comes this much later than the previous one means the SUPERVISOR (the main
 * thread) was stalled, not the worker: the timer of a stalled loop fires before the queued `MessagePort` messages are
 * delivered, so a healthy worker would look silent for the whole stall. The tick forgives the stall (it gives the worker
 * a fresh window) instead of killing it, which also keeps a starved machine from burning the restart budget.
 */
export const SUPERVISOR_STALL_MS = 2_000;
/** Restarts of the worker allowed per minute before the service gives up (`stopped`, `worker_crashed`). */
export const MAX_RESTARTS_PER_MINUTE = 3;
/** How long `stop()` waits for the worker to flush and close the database. */
export const STOP_TIMEOUT_MS = 15_000;
/** A query that gets no reply from the worker in this time resolves to `HOST_UNAVAILABLE`. */
export const QUERY_TIMEOUT_MS = 60_000;
/** Heap of the worker (a backlog of 8 MiB lines plus the batch buffer fit comfortably). */
export const WORKER_MAX_OLD_GENERATION_MB = 768;

/** Folder and files of the ingestor below `dataDir`. */
export const INGEST_DIR_NAME = 'ingest';
export const CHECKPOINTS_FILE_NAME = 'checkpoints.json';
export const QUARANTINE_FILE_NAME = 'quarantine.jsonl';
