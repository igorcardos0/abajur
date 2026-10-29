// The ingestion engine: spool tail with checkpoint -> batches -> SQLite, plus the idle jobs and the queries. It runs
// in a worker_thread in production (worker/entry.ts, REC-02/SR-047) and inline in tests or as a fallback; the code is
// the same. Single-threaded and cooperative: one "pump" step at a time, each bounded (a chunk of reading, one batch,
// one idle slice), so queries and heartbeats are served between steps.
//
// Delivery guarantee: AT LEAST ONCE + IDEMPOTENT. A line is read, normalized, masked and written in a batch; only
// after the batch COMMIT does the checkpoint of its file move past the line, and the checkpoint file is written
// atomically after that. A crash anywhere re-reads lines that may already be stored; `ingestBatch` drops them by
// `event_id`/`dedupKey` and reports only the really new ones, which are the only ones broadcast (`onIngested`) and
// the only ones that end targets (`onTargetEnded`).
//
// USO-01: the spool may have several roots (spool-roots.ts): `<hooksDir>\spool` (prefix `abajur/`), `<dataDir>\spool`
// (no prefix, as before) and, read only, the spools left inside MSIX packages (prefix `msix-<package>/`). One checkpoint
// file for all of them; the prefix keeps the keys apart. Every file goes through `verifyInside(<its root>, file)` and the
// same pipeline whatever its root.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { problem, type Result } from '@escritorio/contracts';
import type { RedactedEvent } from '@escritorio/core';
import { REDACT_VERSION, redactPayload, redactText } from '@escritorio/core/redact';
import {
  BackupError,
  DatabaseOpenError,
  IngestError,
  backupDatabase,
  countPendingRedaction,
  currentVersion,
  diskSpaceLevel,
  ingestBatch,
  loadMigrationFiles,
  migrateUp,
  openDatabase,
  refreshDirtyAggregates,
  reprocessRedaction,
  type DiskLevel,
  type EscritorioDb,
  type IngestResult,
  type RedactFn,
} from '@escritorio/db';
import { ensureDataDirs, ensureHooksDirs, isHooksInstallError } from '@escritorio/hooks';

import type { DataAclGuard, DataDirTarget } from '../secrets/data-acl.ts';

import { loadCheckpoints, saveCheckpoints, type FilePosition } from './checkpoint-store.ts';
import {
  AGGREGATE_REFRESH_EVERY_MS,
  BATCH_MAX_BYTES,
  BATCH_MAX_EVENTS,
  BATCH_WINDOW_MS,
  CHECKPOINTS_FILE_NAME,
  CLEANUP_EVERY_MS,
  CLEANUP_IDLE_MS,
  DISK_CHECK_EVERY_MS,
  IDLE_JOB_DELAY_MS,
  IMPORT_SCAN_EVERY_MS,
  INGEST_DIR_NAME,
  MAX_LINE_BYTES,
  QUARANTINE_FILE_NAME,
  QUARANTINE_LOG_MAX_BYTES,
  READ_CHUNK_BYTES,
  RETRY_FIRST_MS,
  RETRY_MAX_MS,
  SCAN_INTERVAL_MS,
  SUBMIT_QUEUE_MAX,
  type JobKind,
} from './constants.ts';
import { TailCursor, isLineBoundary, readInto, type LineUnit } from './line-tail.ts';
import {
  acceptSubmitted,
  processMetadataOnly,
  processSpoolText,
  type LineOutcome,
} from './pipeline.ts';
import type {
  EndedTarget,
  IngestedBatch,
  IngestLiveState,
  IngestStateView,
  SubmitOrigin,
} from './ports.ts';
import { runQuery, type QueryMethod } from './queries.ts';
import {
  isInside,
  keyOf,
  listSpoolFiles,
  tombNameOf,
  utcDay,
  verifyInside,
  type SpoolFileRef,
} from './spool-files.ts';
import {
  MAX_SPOOL_KEY_LENGTH,
  discoverImportRoots,
  legacyRoot,
  mainRoot,
  type SpoolRoot,
} from './spool-roots.ts';

/** A byte range of a spool file that was in a batch when the worker had to be killed (watchdog). */
export interface QuarantineRange {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  /** 1: re-read one line per batch to find the culprit; 2+: metadata only (fail closed, SR-047/SR-061). */
  readonly strikes: number;
}

export interface EngineTuning {
  readonly batchMaxEvents: number;
  readonly batchWindowMs: number;
  readonly batchMaxBytes: number;
  readonly maxLineBytes: number;
  readonly readChunkBytes: number;
  readonly scanIntervalMs: number;
  readonly cleanupIdleMs: number;
  readonly cleanupEveryMs: number;
  readonly idleJobDelayMs: number;
  readonly aggregateRefreshEveryMs: number;
  readonly retryFirstMs: number;
  readonly retryMaxMs: number;
  readonly submitQueueMax: number;
  /** SR-126: spacing of the free-disk reads. */
  readonly diskCheckEveryMs: number;
  /** USO-01: spacing of the scans of the spools imported from MSIX packages (spool-roots.ts). */
  readonly importScanEveryMs: number;
}

const DEFAULT_TUNING: EngineTuning = {
  batchMaxEvents: BATCH_MAX_EVENTS,
  batchWindowMs: BATCH_WINDOW_MS,
  batchMaxBytes: BATCH_MAX_BYTES,
  maxLineBytes: MAX_LINE_BYTES,
  readChunkBytes: READ_CHUNK_BYTES,
  scanIntervalMs: SCAN_INTERVAL_MS,
  cleanupIdleMs: CLEANUP_IDLE_MS,
  cleanupEveryMs: CLEANUP_EVERY_MS,
  idleJobDelayMs: IDLE_JOB_DELAY_MS,
  aggregateRefreshEveryMs: AGGREGATE_REFRESH_EVERY_MS,
  retryFirstMs: RETRY_FIRST_MS,
  retryMaxMs: RETRY_MAX_MS,
  submitQueueMax: SUBMIT_QUEUE_MAX,
  diskCheckEveryMs: DISK_CHECK_EVERY_MS,
  importScanEveryMs: IMPORT_SCAN_EVERY_MS,
};

export interface EngineConfig {
  readonly dataDir: string;
  /**
   * USO-01 (`IngestServiceOptions.hooksDir`): `<hooksDir>\spool` is the main spool, `<dataDir>\spool` stays as the
   * legacy one (spool-roots.ts). Checked with `ensureHooksDirs` at start: a reparse point or a failure leaves it out
   * (`hooks_dir_unsafe` / `hooks_dir_failed`). Absent = `<dataDir>\spool` only.
   */
  readonly hooksDir?: string;
  /** USO-01 (`IngestServiceOptions.packagesDir`): the spools left in MSIX packages are imported, read only. */
  readonly packagesDir?: string;
  readonly databasePath: string;
  readonly migrationsDir?: string;
  readonly quarantine?: readonly QuarantineRange[];
  readonly now?: () => number;
  readonly tuning?: Partial<EngineTuning>;
  /** `fs.watch` on the spool (default true); the periodic scan runs either way. */
  readonly watch?: boolean;
  /** Test seam (inline engine only): runs right before each `ingestBatch`, e.g. to simulate a full disk. */
  readonly beforeBatch?: (db: EscritorioDb) => void;
  /**
   * SR-012 guard of the data folders, applied right after `ensureDataDirs` (inline engine). Absent/null in the worker:
   * there the main-thread facade applies it before spawning (one pass per start, on the thread that reports it).
   */
  readonly dataAcl?: DataAclGuard | null;
  /** Test seam (inline engine only): free bytes of the database volume instead of the real `statfs` (SR-126). */
  readonly diskFreeBytes?: () => number;
}

/**
 * `lastErrorCode` values that are warnings, not failures: the ingestion goes on (SR-126). `disk_low` (< 2 GiB free):
 * the UI warns; `disk_critical` (< 500 MiB): events are stored without payloads (`metadataOnly`) and the UI notifies.
 */
const DISK_CODES: ReadonlySet<string> = new Set(['disk_low', 'disk_critical']);

/** `lastErrorCode` of a database that failed `quick_check` on open (SR-127): recovery mode, never reopened alone. */
export const DB_INTEGRITY_FAILED = 'db_integrity_failed';

/**
 * The data folders the ingestor owns, in the order the SR-012 guard must see them (root first). With a VERIFIED
 * `hooksDir` (USO-01: `ensureHooksDirs` passed, no reparse point) the spool is `<hooksDir>\spool` and the hooks folder
 * itself is protected too; `<dataDir>\spool` then inherits from the protected root. Never pass a `hooksDir` that failed
 * the check: icacls would follow a junction.
 */
export function dataAclTargets(dataDir: string, hooksDir?: string): readonly DataDirTarget[] {
  if (hooksDir === undefined) {
    return [
      { role: 'root', path: dataDir },
      { role: 'spool', path: path.join(dataDir, 'spool') },
    ];
  }
  return [
    { role: 'root', path: dataDir },
    { role: 'hooks', path: hooksDir },
    { role: 'spool', path: path.join(hooksDir, 'spool') },
  ];
}

/** Code of a failed `ensureHooksDirs` (USO-01): a reparse point, or anything else. */
export function hooksDirFailureCode(error: unknown): 'hooks_dir_unsafe' | 'hooks_dir_failed' {
  return isHooksInstallError(error) && error.code === 'HOOKS_DIR_UNSAFE'
    ? 'hooks_dir_unsafe'
    : 'hooks_dir_failed';
}

/** Callbacks of the engine; in the worker each one becomes a validated message to the main. */
export interface EngineHost {
  ingested(batch: IngestedBatch): void;
  targetsEnded(targets: readonly EndedTarget[]): void;
  state(view: IngestStateView): void;
  warn(code: string): void;
  /** A bounded job starts (the watchdog's input); `ranges` = spool lines in the batch. */
  busy(job: JobKind, ranges: readonly QuarantineRange[]): void;
  idle(): void;
  /** Every `submit` with a sequence number up to this one is committed (or dropped as invalid). */
  submitAck(seq: number): void;
}

export interface EngineStats {
  readonly counters: Readonly<Record<string, number>>;
  readonly batches: number;
  readonly inserted: number;
  readonly duplicates: number;
  readonly trackedFiles: number;
}

export interface Engine {
  start(): Promise<void>;
  /**
   * Buffers the valid events for the next batch. Returns how many were dropped by back-pressure (`submit_overflow`):
   * those are acked like the invalid ones, so a caller that must know they were not stored looks at this number.
   */
  submit(events: readonly unknown[], origin: SubmitOrigin, seq?: number): number;
  query(method: QueryMethod, input: unknown): Result<unknown>;
  getState(): IngestStateView;
  stats(): EngineStats;
  stop(): Promise<void>;
}

interface FileState {
  ref: SpoolFileRef;
  /** The spool folder the file is in (USO-01): its `verifyInside` base and what the cleanup may do. */
  readonly root: SpoolRoot;
  readonly cursor: TailCursor;
  /** Offset confirmed in the database (what the checkpoint stores). */
  committed: number;
  birth: number;
  size: number;
  mtimeMs: number;
  /** Lines of this file waiting in the buffer. */
  inflight: number;
  /** When the cleanup renamed it (tombs are deleted a few seconds later, see cleanup). */
  tombAt: number;
}

type Item =
  | { readonly kind: 'line'; readonly key: string; readonly unit: LineUnit; readonly bytes: number }
  | { readonly kind: 'submit'; readonly seq: number; readonly event: RedactedEvent };

/** A spool file renamed by the cleanup is deleted only after this delay, so a write of a hook that opened it just
 * before the rename (Windows share-delete) lands in a file we still read. */
const TOMB_GRACE_MS = 5_000;

function errnoOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/** Stable code of a failed write: what `lastErrorCode` shows. */
export function writeFailureCode(error: unknown): 'disk_full' | 'io_error' {
  const code = error instanceof IngestError ? error.sqliteCode : errnoOf(error);
  if (code === null) return 'io_error';
  return code.startsWith('SQLITE_FULL') || code === 'ENOSPC' ? 'disk_full' : 'io_error';
}

/**
 * SR-127 for the migrations shipped with the app (`migrationsDir`, which `openDatabase` does not see): a verified
 * backup (max 3 kept) before migrating an existing database. A failed backup stops the open (`BACKUP_FAILED`).
 */
function backupBeforeMigrations(
  db: EscritorioDb,
  databasePath: string,
  migrationsDir: string,
): void {
  const version = currentVersion(db);
  const newest = loadMigrationFiles(migrationsDir).at(-1)?.version ?? 0;
  if (version === 0 || newest <= version || databasePath === ':memory:') return;
  try {
    backupDatabase(db.sqlite, databasePath, version);
  } catch (error) {
    if (error instanceof BackupError) throw new DatabaseOpenError('BACKUP_FAILED', error.message);
    throw error;
  }
}

// SEC-054: both values come branded from the core redact (`RedactedString`, `RedactedPayload`); a raw value does not
// compile against `RedactFn` of packages/db.
const reprocessRedact: RedactFn = (input) => {
  const masked = redactPayload(input.payload);
  if (masked === null) throw new Error('redact did not return an object');
  return {
    target: input.target === null ? null : redactText(input.target),
    payload: masked,
  };
};

function compressRanges(
  items: readonly Item[],
  strikesOf: (key: string) => number,
): QuarantineRange[] {
  const byKey = new Map<string, { start: number; end: number }>();
  for (const item of items) {
    if (item.kind !== 'line') continue;
    const range = byKey.get(item.key);
    if (range === undefined) byKey.set(item.key, { start: item.unit.start, end: item.unit.end });
    else {
      range.start = Math.min(range.start, item.unit.start);
      range.end = Math.max(range.end, item.unit.end);
    }
  }
  return [...byKey].map(([key, r]) => ({
    key,
    start: r.start,
    end: r.end,
    strikes: strikesOf(key),
  }));
}

export function createEngine(config: EngineConfig, host: EngineHost): Engine {
  return new IngestEngine(config, host);
}

class IngestEngine implements Engine {
  private readonly tuning: EngineTuning;
  private readonly now: () => number;
  /** USO-01: the spool folders read (spool-roots.ts); `<dataDir>\spool` alone until `start` adds the others. */
  private roots: readonly SpoolRoot[];
  private readonly ingestDir: string;
  private readonly checkpointFile: string;
  private readonly quarantineFile: string;

  private db: EscritorioDb | null = null;
  private started = false;
  private stopping = false;
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;
  private timerDue = Number.POSITIVE_INFINITY;
  private readonly watchers = new Set<fs.FSWatcher>();

  private readonly files = new Map<string, FileState>();
  private positions = new Map<string, FilePosition>();
  private positionsDirty = false;
  private readonly items: Item[] = [];
  private bufferedBytes = 0;
  private firstItemAt = 0;
  private submitQueued = 0;
  private lastSubmitSeqSeen = 0;
  private lastAck = 0;
  private readonly rejectedIds = new Set<string>();
  private quarantine: QuarantineRange[];

  private scanDue = true;
  private nextScanAt = 0;
  private scannedOnce = false;
  /** USO-01: the import roots are scanned on the first scan and then every `importScanEveryMs`. */
  private nextImportScanAt = 0;
  private live: IngestLiveState = 'catching_up';
  private lastErrorCode: string | null = null;
  private lastEventMs: number | null = null;
  private retryAt = 0;
  private retryDelay = 0;
  private openDelay = 0;
  /** SR-127: the database failed `quick_check`; the file is not touched again until the app restarts. */
  private dbRecovery = false;
  private diskLevel: DiskLevel = 'ok';
  private nextDiskCheckAt = 0;
  private lastWorkAt = 0;
  private nextCleanupAt = 0;
  private nextRefreshAt = 0;
  private pendingReprocess = false;
  private reprocessLastPending = Number.POSITIVE_INFINITY;
  private consumedBytes = 0;
  private consumedLines = 0;
  private readTurn = 0;

  private lastEmitted: IngestStateView | null = null;
  private lastEmitAt = 0;

  private readonly counters = new Map<string, number>();
  private batches = 0;
  private inserted = 0;
  private duplicates = 0;
  private readonly projectDirCache = new Map<string, string | null>();

  private readonly config: EngineConfig;
  private readonly host: EngineHost;

  constructor(config: EngineConfig, host: EngineHost) {
    this.config = config;
    this.host = host;
    this.tuning = { ...DEFAULT_TUNING, ...config.tuning };
    this.now = config.now ?? Date.now;
    this.roots = [legacyRoot(config.dataDir)];
    this.ingestDir = path.join(config.dataDir, INGEST_DIR_NAME);
    this.checkpointFile = path.join(this.ingestDir, CHECKPOINTS_FILE_NAME);
    this.quarantineFile = path.join(this.ingestDir, QUARANTINE_FILE_NAME);
    this.quarantine = [...(config.quarantine ?? [])];
  }

  // ------------------------------------------------------------------------------------------ lifecycle

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    // MSIX lesson (spike (b)): the spool folder must exist before any hook runs, so it comes first of all.
    const legacy = legacyRoot(this.config.dataDir);
    try {
      await ensureDataDirs({ dataDir: this.config.dataDir });
    } catch {
      this.count('data_dirs_failed');
      fs.mkdirSync(legacy.dir, { recursive: true });
    }
    // USO-01: the hooks folder (`%USERPROFILE%\.abajur`) is used only as a real directory with real sub-folders (no
    // junction/link: SEC-016); otherwise the main spool is left out and the legacy and imported ones are still read.
    let hooksDir: string | undefined;
    if (this.config.hooksDir !== undefined) {
      try {
        await ensureHooksDirs({ hooksDir: this.config.hooksDir });
        hooksDir = this.config.hooksDir;
      } catch (error) {
        this.count(hooksDirFailureCode(error));
      }
    }
    // SR-012: protected DACL on the root and the spool (checked at every opening). Never throws; codes only.
    await this.config.dataAcl?.secure(dataAclTargets(this.config.dataDir, hooksDir), (code) => {
      this.count(code);
    });
    this.roots = [
      ...(hooksDir === undefined ? [] : [mainRoot(hooksDir)]),
      legacy,
      ...this.discoverImports(),
    ];
    fs.mkdirSync(this.ingestDir, { recursive: true });
    const loaded = loadCheckpoints(this.checkpointFile);
    this.positions = loaded.positions;
    if (loaded.status === 'corrupt' || loaded.status === 'unreadable') {
      // Everything in the spool is read again; the database drops what it already has.
      this.count(`checkpoint_${loaded.status}`);
    }
    this.openDb();
    this.startWatch();
    this.schedule(0);
    this.emitState(true);
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopping = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    for (const watcher of this.watchers) watcher.close();
    this.watchers.clear();
    if (this.db !== null) {
      // Flush what was read; a failure leaves the lines in the spool (checkpoint not moved): nothing is lost.
      let guard = 0;
      while (this.items.length > 0 && guard < 10_000 && this.flush()) guard += 1;
    }
    this.persistPositions();
    const db = this.db;
    this.db = null;
    db?.close();
    this.stopped = true;
    await Promise.resolve();
  }

  private openDb(): boolean {
    if (this.dbRecovery) return false;
    try {
      const migrationsDir = this.config.migrationsDir;
      const db = openDatabase({
        path: this.config.databasePath,
        migrate: migrationsDir === undefined,
      });
      try {
        if (migrationsDir !== undefined) {
          backupBeforeMigrations(db, this.config.databasePath, migrationsDir);
          migrateUp(db, { migrationsDir });
        }
        const last = db.sqlite.prepare('SELECT max(last_event_ms) FROM sessions').pluck().get() as
          number | null;
        this.lastEventMs = last;
        this.pendingReprocess = countPendingRedaction(db, REDACT_VERSION) > 0;
      } catch (error) {
        db.close();
        throw error;
      }
      this.db = db;
      if (this.lastErrorCode === 'db_open_failed' || this.lastErrorCode === 'db_backup_failed')
        this.lastErrorCode = null;
      this.openDelay = 0;
      return true;
    } catch (error) {
      if (error instanceof DatabaseOpenError && error.code === 'INTEGRITY_CHECK_FAILED') {
        // SR-127: damaged file. Recovery mode: stop here (the spool keeps every line), the UI offers the recovery.
        this.dbRecovery = true;
        this.count(DB_INTEGRITY_FAILED);
        this.lastErrorCode = DB_INTEGRITY_FAILED;
        this.live = 'stopped';
        this.emitState(true);
        return false;
      }
      const code =
        error instanceof DatabaseOpenError && error.code === 'BACKUP_FAILED'
          ? 'db_backup_failed'
          : 'db_open_failed';
      this.count(code);
      this.lastErrorCode = code;
      this.openDelay = Math.min(
        this.tuning.retryMaxMs,
        this.openDelay === 0 ? this.tuning.retryFirstMs : this.openDelay * 2,
      );
      this.emitState(true);
      return false;
    }
  }

  /** USO-01: the spools left in MSIX packages, found once (only with `packagesDir`). */
  private discoverImports(): SpoolRoot[] {
    const packagesDir = this.config.packagesDir;
    if (packagesDir === undefined) return [];
    const found = discoverImportRoots(packagesDir);
    if (found.linked > 0) this.count('import_spool_linked', found.linked);
    if (found.skipped > 0) this.count('import_spool_skipped', found.skipped);
    if (found.roots.length > 0) this.count('import_spool_found', found.roots.length);
    return found.roots;
  }

  /** `fs.watch` on the main and legacy spools (never on an imported one); the periodic scan runs either way. */
  private startWatch(): void {
    if (this.config.watch === false) return;
    for (const root of this.roots) {
      if (root.kind === 'import' || !fs.existsSync(root.dir)) continue;
      try {
        const watcher = fs.watch(root.dir, { recursive: true }, () => {
          this.scanDue = true;
          this.schedule(0);
        });
        watcher.on('error', () => {
          this.count('spool_watch_failed');
          watcher.close();
          this.watchers.delete(watcher);
        });
        this.watchers.add(watcher);
      } catch {
        this.count('spool_watch_failed');
      }
    }
  }

  // --------------------------------------------------------------------------------------- scheduling

  private schedule(delayMs: number): void {
    if (this.stopping) return;
    const due = this.now() + Math.max(0, delayMs);
    if (this.timer !== null && this.timerDue <= due) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timerDue = due;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.timerDue = Number.POSITIVE_INFINITY;
        this.pump();
      },
      Math.max(0, delayMs),
    );
  }

  private pump(): void {
    if (this.stopping) return;
    try {
      this.step();
    } catch {
      // A bug must not stop the loop: count it and try again a little later.
      this.count('pump_failed');
      this.schedule(this.tuning.scanIntervalMs);
    }
    this.emitState(false);
  }

  private step(): void {
    const now = this.now();
    if (this.db === null) {
      if (!this.openDb()) {
        this.schedule(this.openDelay);
        return;
      }
    }
    if (now < this.retryAt) {
      this.schedule(this.retryAt - now);
      return;
    }
    if (this.scanDue || now >= this.nextScanAt) this.scan(now);
    if (this.items.length > 0 && this.shouldFlush(now)) {
      this.flush();
      this.schedule(0);
      return;
    }
    if (
      this.countEvents() < this.tuning.batchMaxEvents &&
      this.bufferedBytes < this.tuning.batchMaxBytes
    ) {
      const read = this.readSome();
      if (read > 0) {
        this.lastWorkAt = now;
        this.schedule(0);
        return;
      }
    }
    if (this.items.length > 0) {
      this.schedule(this.firstItemAt + this.tuning.batchWindowMs - now);
      return;
    }
    if (this.scannedOnce && this.live === 'catching_up' && this.lastErrorCode === null) {
      this.live = 'live';
    }
    if (now - this.lastWorkAt >= this.tuning.idleJobDelayMs && this.runIdleJob(now)) {
      this.schedule(0);
      return;
    }
    this.schedule(Math.max(1, this.nextScanAt - now));
  }

  private countEvents(): number {
    return this.items.length;
  }

  private shouldFlush(now: number): boolean {
    return (
      this.items.length >= this.tuning.batchMaxEvents ||
      this.bufferedBytes >= this.tuning.batchMaxBytes ||
      now - this.firstItemAt >= this.tuning.batchWindowMs
    );
  }

  // ---------------------------------------------------------------------------------------- spool scan

  private scan(now: number): void {
    this.scanDue = false;
    this.nextScanAt = now + this.tuning.scanIntervalMs;
    // USO-01: the imported spools only on the first scan and then every `importScanEveryMs`.
    const importDue = now >= this.nextImportScanAt;
    if (importDue) this.nextImportScanAt = now + this.tuning.importScanEveryMs;
    const scanned = new Set<SpoolRoot>();
    const seen = new Set<string>();
    for (const root of this.roots) {
      if (root.kind === 'import' && !importDue) continue;
      scanned.add(root);
      this.scanRoot(root, seen);
    }
    // Forget the files that are gone, only in the roots looked at now (an import root not scanned keeps its files).
    for (const [key, state] of this.files) {
      if (!scanned.has(state.root) || seen.has(key) || state.inflight > 0) continue;
      this.files.delete(key);
      if (this.positions.delete(key)) this.positionsDirty = true;
    }
    this.scannedOnce = true;
  }

  private scanRoot(root: SpoolRoot, seen: Set<string>): void {
    const listing = listSpoolFiles(root.dir, root.prefix);
    if (listing.rejected > 0) this.count('spool_entry_rejected', listing.rejected);
    for (const ref of listing.files) {
      if (ref.key.length > MAX_SPOOL_KEY_LENGTH) {
        // Cannot happen with the names allowed (prefix <= 106 + day + name <= 86); a key the protocol would refuse.
        this.count('spool_key_too_long');
        continue;
      }
      seen.add(ref.key);
      let state = this.files.get(ref.key);
      let info: fs.Stats;
      try {
        info = fs.statSync(ref.path);
      } catch {
        continue;
      }
      if (state === undefined) {
        if (!verifyInside(root.dir, ref.path)) {
          this.count('spool_entry_rejected');
          continue;
        }
        state = this.track(ref, info, root);
      }
      if (info.size < state.cursor.readPosition) {
        // Truncated or replaced: read it again from the start (idempotent).
        this.count('spool_file_shrunk');
        state.cursor.reset(0);
        state.committed = 0;
        state.birth = info.birthtimeMs;
        this.positions.set(state.ref.key, { offset: 0, birth: state.birth });
        this.positionsDirty = true;
      }
      state.size = info.size;
      state.mtimeMs = info.mtimeMs;
    }
  }

  private track(ref: SpoolFileRef, info: fs.Stats, root: SpoolRoot): FileState {
    const saved = this.positions.get(ref.key);
    let offset = 0;
    if (saved !== undefined) {
      const sameFile = saved.birth === 0 || saved.birth === info.birthtimeMs;
      let boundary = false;
      try {
        boundary = saved.offset <= info.size && isLineBoundary(ref.path, saved.offset);
      } catch {
        boundary = false;
      }
      if (sameFile && boundary) offset = saved.offset;
      else this.count('checkpoint_reset');
    }
    const state: FileState = {
      ref,
      root,
      cursor: new TailCursor(offset, { maxLineBytes: this.tuning.maxLineBytes }),
      committed: offset,
      birth: info.birthtimeMs,
      size: info.size,
      mtimeMs: info.mtimeMs,
      inflight: 0,
      tombAt: ref.tomb ? this.now() : 0,
    };
    this.files.set(ref.key, state);
    if (saved?.offset !== offset || saved.birth !== info.birthtimeMs) {
      this.positions.set(ref.key, { offset, birth: info.birthtimeMs });
      this.positionsDirty = true;
    }
    return state;
  }

  private readSome(): number {
    let total = 0;
    const budget = this.tuning.readChunkBytes;
    // Round robin: a big backlog in one file does not starve the others.
    const states = [...this.files.values()];
    const startAt = states.length === 0 ? 0 : this.readTurn % states.length;
    this.readTurn += 1;
    for (let n = 0; n < states.length; n += 1) {
      const state = states[(startAt + n) % states.length];
      if (state === undefined) continue;
      if (total >= budget) break;
      if (this.items.length >= this.tuning.batchMaxEvents) break;
      if (state.cursor.readPosition >= state.size) continue;
      const units: LineUnit[] = [];
      const room = this.tuning.batchMaxEvents - this.items.length;
      let consumed: number;
      try {
        consumed = readInto(state.ref.path, state.cursor, state.size, budget - total, units, room);
      } catch {
        this.count('spool_read_failed');
        continue;
      }
      total += consumed;
      for (const unit of units) this.enqueueLine(state, unit);
    }
    return total;
  }

  private enqueueLine(state: FileState, unit: LineUnit): void {
    const bytes = unit.end - unit.start;
    if (this.items.length === 0) this.firstItemAt = this.now();
    this.items.push({ kind: 'line', key: state.ref.key, unit, bytes });
    this.bufferedBytes += unit.text === null ? 0 : bytes;
    state.inflight += 1;
    this.consumedBytes += bytes;
    this.consumedLines += 1;
  }

  // -------------------------------------------------------------------------------------------- submit

  submit(events: readonly unknown[], origin: SubmitOrigin, seq?: number): number {
    if (seq !== undefined) this.lastSubmitSeqSeen = Math.max(this.lastSubmitSeqSeen, seq);
    const itemSeq = seq ?? 0;
    if (!Array.isArray(events)) {
      this.count('submit_not_array');
      this.ackSubmits();
      return 0;
    }
    let overflow = 0;
    for (const raw of events) {
      if (this.submitQueued >= this.tuning.submitQueueMax) {
        this.count('submit_overflow');
        overflow += 1;
        continue;
      }
      const outcome = acceptSubmitted(raw, origin, (sessionId) => this.projectDirOf(sessionId));
      if (!outcome.ok) {
        this.count(outcome.code);
        continue;
      }
      if (this.items.length === 0) this.firstItemAt = this.now();
      this.items.push({ kind: 'submit', seq: itemSeq, event: outcome.event });
      this.submitQueued += 1;
    }
    this.ackSubmits();
    this.schedule(this.tuning.batchWindowMs);
    return overflow;
  }

  private ackSubmits(): void {
    let minPending = Number.POSITIVE_INFINITY;
    for (const item of this.items) {
      if (item.kind === 'submit' && item.seq > 0 && item.seq < minPending) minPending = item.seq;
    }
    const ackable =
      minPending === Number.POSITIVE_INFINITY ? this.lastSubmitSeqSeen : minPending - 1;
    if (ackable > this.lastAck) {
      this.lastAck = ackable;
      this.host.submitAck(ackable);
    }
  }

  private projectDirOf(sessionId: string): string | null {
    const cached = this.projectDirCache.get(sessionId);
    if (cached !== undefined) return cached;
    const db = this.db;
    if (db === null) return null;
    const dir = db.sqlite
      .prepare(
        `SELECT p.dir FROM sessions s JOIN projects p ON p.id = s.project_ref WHERE s.session_id = ?`,
      )
      .pluck()
      .get(sessionId) as string | null | undefined;
    if (dir === undefined) return null;
    if (this.projectDirCache.size >= 1000) this.projectDirCache.clear();
    const value = dir === null || dir === '' ? null : dir;
    this.projectDirCache.set(sessionId, value);
    return value;
  }

  // --------------------------------------------------------------------------------------------- batch

  private strikesOf(key: string, unit: LineUnit): number {
    let strikes = 0;
    for (const q of this.quarantine) {
      if (q.key === key && unit.start < q.end && unit.end > q.start)
        strikes = Math.max(strikes, q.strikes);
    }
    return strikes;
  }

  private lineOutcome(item: Extract<Item, { kind: 'line' }>): LineOutcome {
    const { unit } = item;
    if (this.strikesOf(item.key, unit) >= 2) {
      this.count('line_fail_closed');
      const text = unit.text ?? '';
      const head = unit.oversize?.head ?? text.slice(0, 65_536);
      return processMetadataOnly(
        head,
        unit.oversize?.bytes ?? Buffer.byteLength(text),
        'redact_failed',
      );
    }
    if (unit.oversize !== null) {
      this.count('line_too_big');
      return processMetadataOnly(unit.oversize.head, unit.oversize.bytes, 'too_big');
    }
    return processSpoolText(unit.text ?? '');
  }

  /** Writes one batch. Returns false when the write failed (the items are back at the front of the buffer). */
  private flush(): boolean {
    const db = this.db;
    if (db === null || this.items.length === 0) return false;
    const take: Item[] = [];
    let isolate = false;
    while (this.items.length > 0 && take.length < this.tuning.batchMaxEvents) {
      const next = this.items[0];
      if (next === undefined) break;
      const strikes = next.kind === 'line' ? this.strikesOf(next.key, next.unit) : 0;
      if (strikes === 1) {
        // Searching for the line that hung the previous worker: it goes alone in its batch.
        if (take.length > 0) break;
        isolate = true;
      }
      take.push(next);
      this.items.shift();
      if (isolate) break;
    }
    for (const item of take) {
      if (item.kind === 'line' && item.unit.text !== null) this.bufferedBytes -= item.bytes;
    }
    this.host.busy(
      'batch',
      compressRanges(take, (key) => {
        const first = take.find((t) => t.kind === 'line' && t.key === key);
        return first?.kind === 'line' ? this.strikesOf(key, first.unit) : 0;
      }),
    );
    const events: RedactedEvent[] = [];
    for (const item of take) {
      if (item.kind === 'submit') {
        if (!this.rejectedIds.has(item.event.event_id)) events.push(item.event);
        continue;
      }
      const outcome = this.lineOutcome(item);
      if (outcome.kind === 'event') {
        if (outcome.salvaged) this.count('line_salvaged');
        if (!this.rejectedIds.has(outcome.event.event_id)) events.push(outcome.event);
      } else if (outcome.kind === 'invalid') {
        this.count(`line_${outcome.code.toLowerCase()}`);
        this.logQuarantine(item.key, item.unit, outcome.code);
      }
    }
    let result: IngestResult;
    try {
      this.config.beforeBatch?.(db);
      result = ingestBatch(db, events, { validate: true, metadataOnly: this.diskCritical() });
    } catch (error) {
      this.requeue(take);
      this.onWriteError(error, events);
      this.host.idle();
      return false;
    }
    this.rejectedIds.clear();
    this.afterCommit(take, events, result);
    this.host.idle();
    return true;
  }

  /**
   * SR-126: level of the free disk of the database volume, read at most every `diskCheckEveryMs`. `true` when it is
   * critical: the batch is stored without payloads. A change of level shows in `lastErrorCode` (`disk_low`,
   * `disk_critical`) unless a failure is already there.
   */
  private diskCritical(): boolean {
    const now = this.now();
    if (now >= this.nextDiskCheckAt) {
      this.nextDiskCheckAt = now + this.tuning.diskCheckEveryMs;
      const seam = this.config.diskFreeBytes;
      const { level } = diskSpaceLevel(
        this.config.databasePath,
        seam === undefined ? {} : { freeBytes: seam },
      );
      if (level !== this.diskLevel) {
        this.diskLevel = level;
        if (level !== 'ok') this.count(`disk_${level}`);
        if (this.lastErrorCode === null || DISK_CODES.has(this.lastErrorCode)) {
          this.lastErrorCode = level === 'ok' ? null : `disk_${level}`;
          this.emitState(true);
        }
      }
    }
    return this.diskLevel === 'critical';
  }

  private requeue(take: readonly Item[]): void {
    this.items.unshift(...take);
    for (const item of take) {
      if (item.kind === 'line' && item.unit.text !== null) this.bufferedBytes += item.bytes;
    }
    if (this.items.length > 0) this.firstItemAt = Math.min(this.firstItemAt, this.now());
  }

  private onWriteError(error: unknown, events: readonly RedactedEvent[]): void {
    if (
      error instanceof IngestError &&
      (error.code === 'REJECTED_EVENT' ||
        error.code === 'INVALID_EVENT' ||
        error.code === 'NOT_REDACTED') &&
      error.index !== null
    ) {
      // Poison event (a CHECK of the database), or one that is not a verified RedactedEvent (SR-129: a bug of this
      // caller, never retried): set it aside and write the rest at once.
      const poison = events[error.index];
      if (poison !== undefined) {
        this.rejectedIds.add(poison.event_id);
        this.count(error.code === 'NOT_REDACTED' ? 'event_not_redacted' : 'event_rejected');
        return;
      }
    }
    if (error instanceof IngestError && error.code === 'BUSY') {
      this.count('db_busy');
      this.backoff();
      return;
    }
    const code = writeFailureCode(error);
    this.count(code);
    this.lastErrorCode = code;
    this.live = 'stopped';
    this.backoff();
    this.emitState(true);
  }

  private backoff(): void {
    this.retryDelay = Math.min(
      this.tuning.retryMaxMs,
      this.retryDelay === 0 ? this.tuning.retryFirstMs : this.retryDelay * 2,
    );
    this.retryAt = this.now() + this.retryDelay;
  }

  private afterCommit(
    take: readonly Item[],
    events: readonly RedactedEvent[],
    result: IngestResult,
  ): void {
    this.batches += 1;
    this.inserted += result.inserted;
    this.duplicates += result.duplicate_event_id + result.duplicate_dedup_key;
    this.retryDelay = 0;
    this.retryAt = 0;
    if (
      this.lastErrorCode !== null &&
      this.lastErrorCode !== 'db_open_failed' &&
      !DISK_CODES.has(this.lastErrorCode)
    ) {
      this.lastErrorCode = null;
      this.live = 'catching_up';
      this.emitState(true);
    }
    for (const item of take) {
      if (item.kind === 'submit') {
        this.submitQueued -= 1;
        continue;
      }
      const state = this.files.get(item.key);
      if (state === undefined) continue;
      state.inflight -= 1;
      if (item.unit.end > state.committed) state.committed = item.unit.end;
      this.positions.set(item.key, { offset: state.committed, birth: state.birth });
      this.positionsDirty = true;
    }
    this.persistPositions();
    this.ackSubmits();

    if (result.inserted === 0) return;
    const fresh = new Set(result.inserted_event_ids);
    const added = events.filter((e) => fresh.has(e.event_id));
    for (const e of added) {
      const ms = Date.parse(e.ts);
      if (this.lastEventMs === null || ms > this.lastEventMs) this.lastEventMs = ms;
    }
    this.host.ingested({ events: added, sessionIds: result.session_ids_touched });
    const ended: EndedTarget[] = [];
    for (const e of added) {
      if (e.kind === 'agent_end' && e.agent_id !== undefined) {
        ended.push({ sessionId: e.session_id, agentId: e.agent_id });
      } else if (e.kind === 'session_end') {
        ended.push({ sessionId: e.session_id, agentId: null });
      }
    }
    if (ended.length > 0) this.host.targetsEnded(ended);
  }

  /** Writes the checkpoint if it changed. Returns true when the file on disk is up to date. */
  private persistPositions(): boolean {
    if (!this.positionsDirty) return true;
    try {
      saveCheckpoints(this.checkpointFile, this.positions);
      this.positionsDirty = false;
      return true;
    } catch {
      // The database already has the lines; a stale checkpoint only means reading them again (idempotent).
      this.count('checkpoint_write_failed');
      return false;
    }
  }

  private logQuarantine(key: string, unit: LineUnit, code: string): void {
    // Metadata only (file key, offsets, length, code): never a byte of the line (SR-061).
    const line = `${JSON.stringify({
      at: new Date(this.now()).toISOString(),
      file: key,
      start: unit.start,
      end: unit.end,
      code,
    })}\n`;
    try {
      let size = 0;
      try {
        size = fs.statSync(this.quarantineFile).size;
      } catch {
        size = 0;
      }
      if (size + line.length > QUARANTINE_LOG_MAX_BYTES) {
        fs.renameSync(this.quarantineFile, `${this.quarantineFile}.1`);
      }
      fs.appendFileSync(this.quarantineFile, line);
    } catch {
      this.count('quarantine_log_failed');
    }
  }

  // ----------------------------------------------------------------------------------------- idle jobs

  private runIdleJob(now: number): boolean {
    const db = this.db;
    if (db === null) return false;
    if (this.positionsDirty) this.persistPositions();
    if (this.pendingReprocess) {
      this.reprocessSlice(db);
      return true;
    }
    if (now >= this.nextRefreshAt) {
      this.nextRefreshAt = now + this.tuning.aggregateRefreshEveryMs;
      this.host.busy('refresh', []);
      try {
        const r = refreshDirtyAggregates(db, { limit: 1 });
        this.host.idle();
        if (r.refreshed.length > 0) return true;
      } catch {
        this.host.idle();
        this.count('aggregate_refresh_failed');
      }
    }
    if (now >= this.nextCleanupAt) {
      this.nextCleanupAt = now + this.tuning.cleanupEveryMs;
      this.host.busy('cleanup', []);
      try {
        this.cleanup(now);
      } finally {
        this.host.idle();
      }
    }
    return false;
  }

  private reprocessSlice(db: EscritorioDb): void {
    this.host.busy('reprocess', []);
    let batches = 0;
    try {
      const stats = reprocessRedaction(db, {
        currentVersion: REDACT_VERSION,
        redact: reprocessRedact,
        batchSize: 500,
        shouldStop: () => batches >= 1,
        onProgress: (p) => {
          batches = p.batches;
        },
      });
      if (stats.failed > 0) this.count('reprocess_event_failed', stats.failed);
      if (stats.pendingAfter === 0) {
        this.pendingReprocess = false;
      } else if (stats.pendingAfter >= this.reprocessLastPending) {
        // Only events whose redact fails are left: retried at the next start, not in a loop.
        this.count('reprocess_stalled');
        this.pendingReprocess = false;
      }
      this.reprocessLastPending = stats.pendingAfter;
    } catch {
      this.count('reprocess_failed');
      this.pendingReprocess = false;
    } finally {
      this.host.idle();
    }
  }

  /**
   * SR-048: deletes only spool files whose committed checkpoint equals their size, idle for 10 min (or of a past day),
   * after the commit and the checkpoint write, with the real path inside the spool. The file is first RENAMED (a hook
   * that opens the name afterwards creates a new file, read from 0) and deleted a few seconds later only if nothing
   * was appended to it meanwhile; a busy file is retried at the next round.
   */
  private cleanup(now: number): void {
    if (!this.persistPositions()) return;
    const today = utcDay(now);
    for (const state of [...this.files.values()]) {
      // USO-01: an imported spool (MSIX package) is another app's storage: never renamed nor deleted.
      if (state.root.kind === 'import') continue;
      if (state.inflight > 0 || state.cursor.pendingBytes > 0) continue;
      if (state.committed !== state.size || state.cursor.offset !== state.size) continue;
      if (!state.ref.tomb) {
        const idle = now - state.mtimeMs >= this.tuning.cleanupIdleMs || state.ref.day < today;
        if (!idle) continue;
        this.toTomb(state, now);
        continue;
      }
      if (now - state.tombAt < TOMB_GRACE_MS) continue;
      this.deleteTomb(state);
    }
    for (const root of this.roots) {
      if (root.kind === 'import') continue;
      const listing = listSpoolFiles(root.dir, root.prefix);
      for (const day of listing.days) {
        if (day >= today) continue;
        try {
          fs.rmdirSync(path.join(root.dir, day));
        } catch {
          // Not empty (or busy): next round.
        }
      }
    }
  }

  private toTomb(state: FileState, now: number): void {
    const spoolDir = state.root.dir;
    if (state.root.kind === 'import' || !verifyInside(spoolDir, state.ref.path)) return;
    const name = path.basename(state.ref.path);
    const tombName = tombNameOf(name, randomBytes(4).toString('hex'));
    const tombPath = path.join(path.dirname(state.ref.path), tombName);
    if (!isInside(spoolDir, tombPath)) return;
    const newKey = keyOf(state.ref.day, tombName, state.root.prefix);
    if (newKey.length > MAX_SPOOL_KEY_LENGTH) return;
    try {
      fs.renameSync(state.ref.path, tombPath);
    } catch {
      this.count('cleanup_busy');
      return;
    }
    const oldKey = state.ref.key;
    state.ref = { key: newKey, path: tombPath, day: state.ref.day, tomb: true };
    state.tombAt = now;
    this.files.delete(oldKey);
    this.files.set(newKey, state);
    this.positions.delete(oldKey);
    this.positions.set(newKey, { offset: state.committed, birth: state.birth });
    this.positionsDirty = true;
    this.persistPositions();
    this.count('spool_file_retired');
  }

  private deleteTomb(state: FileState): void {
    let size: number;
    try {
      size = fs.statSync(state.ref.path).size;
    } catch {
      return;
    }
    if (size !== state.committed) {
      // A late write landed in the renamed file: read it first.
      state.size = size;
      return;
    }
    if (state.root.kind === 'import' || !verifyInside(state.root.dir, state.ref.path)) return;
    try {
      fs.unlinkSync(state.ref.path);
    } catch {
      this.count('cleanup_busy');
      return;
    }
    this.files.delete(state.ref.key);
    this.positions.delete(state.ref.key);
    this.positionsDirty = true;
    this.persistPositions();
    this.count('spool_file_deleted');
  }

  // ------------------------------------------------------------------------------------------- queries

  query(method: QueryMethod, input: unknown): Result<unknown> {
    const db = this.db;
    if (db === null) {
      return {
        ok: false,
        error: problem('HOST_UNAVAILABLE', { detail: 'O banco ainda não abriu.' }),
      };
    }
    const job: JobKind = method === 'deleteProject' ? 'delete' : 'query';
    if (job === 'delete') {
      // Serialized with the ingestion: what is already read is written first, so nothing of the project lands after.
      let guard = 0;
      while (this.items.length > 0 && guard < 1000 && this.flush()) guard += 1;
    }
    this.host.busy(job, []);
    try {
      const result = runQuery(db, method, input, {
        warn: (code) => {
          this.count(code);
        },
        beforeDelete: () => undefined,
      });
      if (method === 'deleteProject') this.projectDirCache.clear();
      return result;
    } finally {
      this.host.idle();
    }
  }

  // --------------------------------------------------------------------------------------------- state

  getState(): IngestStateView {
    let unread = 0;
    for (const state of this.files.values())
      unread += Math.max(0, state.size - state.cursor.offset);
    const avg =
      this.consumedLines === 0 ? 1024 : Math.max(1, this.consumedBytes / this.consumedLines);
    const pending = Math.round(unread / avg) + this.items.length;
    // A disk warning (SR-126) is not a stop: the ingestion goes on (metadata only when critical).
    const failed = this.lastErrorCode !== null && !DISK_CODES.has(this.lastErrorCode);
    const ingest: IngestLiveState = failed ? 'stopped' : this.live;
    return {
      ingest,
      pendingEvents: ingest === 'live' && pending === 0 ? 0 : pending,
      lastEventAt: this.lastEventMs === null ? null : new Date(this.lastEventMs).toISOString(),
      lastErrorCode: this.lastErrorCode,
    };
  }

  private emitState(force: boolean): void {
    const view = this.getState();
    const prev = this.lastEmitted;
    const now = this.now();
    let changedKind = true;
    let changedNumbers = true;
    if (prev !== null) {
      changedKind = prev.ingest !== view.ingest || prev.lastErrorCode !== view.lastErrorCode;
      changedNumbers =
        prev.pendingEvents !== view.pendingEvents || prev.lastEventAt !== view.lastEventAt;
    }
    if (!changedKind && !changedNumbers) return;
    // Numbers alone (pending count, last event) are throttled; a change of state goes out at once.
    if (!force && !changedKind && now - this.lastEmitAt < 250) return;
    this.lastEmitted = view;
    this.lastEmitAt = now;
    this.host.state(view);
  }

  stats(): EngineStats {
    return {
      counters: Object.fromEntries(this.counters),
      batches: this.batches,
      inserted: this.inserted,
      duplicates: this.duplicates,
      trackedFiles: this.files.size,
    };
  }

  private count(code: string, by = 1): void {
    const before = this.counters.get(code) ?? 0;
    this.counters.set(code, before + by);
    // First occurrence of each code goes to the diagnostic sink; the counters keep the totals (no flood, no content).
    if (before === 0) this.host.warn(code);
  }
}
