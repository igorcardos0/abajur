// Integration port of the ingestion/data front (O2-BE-03c). Written by lead-backend #6 as the seam between the fronts;
// implemented by `backend-dados-cache` (ingest/**), consumed by the IPC layer (`backend-api`, ipc/**) and by the
// runtime composition (`backend-async-integracoes`). Changing a signature here requires telling the lead: add optional
// members only.
//
// Shapes returned to the IPC layer are the ones of `@escritorio/db` (already field-for-field the IPC contract for
// projects, sessions, timeline and snapshots; snake_case `MetricsV1` for metrics). The IPC layer converts metrics to the
// camelCase contract schema and validates every output with the contract before it leaves the main.
import type { NormalizedEvent, Result, Unsubscribe } from '@escritorio/contracts';
import type { RedactedEvent } from '@escritorio/core';
import type {
  AgentSummary,
  MetricsV1 as DbMetricsV1,
  Page,
  ProjectSummary,
  ReplaySnapshot,
  SessionSummary,
} from '@escritorio/db';

/** Where a submitted event came from (the spool is read by the service itself). */
export type SubmitOrigin = 'sdk' | 'app' | 'transcript';

/** Session row plus the derived fields of contract v1.2 (L-01, L-17). */
export interface SessionRow extends SessionSummary {
  /** Events stored for the session (L-17). */
  readonly eventCount: number;
  /** `agent_type` of the agents active now, at most 33, without duplicates (L-01). */
  readonly activeAgentTypes: readonly string[];
}

/** What the reader of session documents and the IPC layer need to know about a session. */
export interface SessionContextRow {
  readonly sessionId: string;
  readonly projectId: string;
  readonly origin: 'external' | 'hosted';
  /** Absolute project folder (the session `cwd`/`CLAUDE_PROJECT_DIR`) or `null` when unknown. Never sent to the UI as-is. */
  readonly projectDir: string | null;
  readonly status: SessionSummary['status'];
}

/** Batch of events persisted for the first time (duplicates are never re-broadcast). Already masked. */
export interface IngestedBatch {
  /**
   * In ingestion order; every item passes `NormalizedEventSchema` and carries the current `redact_version`. SR-051:
   * typed `RedactedEvent` (masked by the engine; the worker facade re-marks them with `trustRedacted(e, 'store')`
   * after the thread hop), so the IPC push accepts nothing else.
   */
  readonly events: readonly RedactedEvent[];
  /** Sessions touched by the batch, in order of first new event. */
  readonly sessionIds: readonly string[];
}

export type IngestLiveState = 'live' | 'catching_up' | 'stopped';

export interface IngestStateView {
  readonly ingest: IngestLiveState;
  /** Spool lines known to be unread (best effort, L-03); 0 when live. */
  readonly pendingEvents: number;
  /** `ts` of the newest event persisted, ISO UTC; `null` before the first one. */
  readonly lastEventAt: string | null;
  /** Stable code of the last fatal problem (`disk_full`, `db_open_failed`, `worker_crashed`...), `null` when healthy. */
  readonly lastErrorCode: string | null;
}

/** A target that ended (SubagentStop -> its agent; SessionEnd -> the main thread `agentId: null`). */
export interface EndedTarget {
  readonly sessionId: string;
  readonly agentId: string | null;
}

/** Read side used by the IPC handlers. Every method resolves to a `Result` (never rejects, RFC 9457 problems). */
export interface DataQueries {
  listProjects(input: { cursor?: string; limit?: number }): Promise<Result<Page<ProjectSummary>>>;
  listSessions(input: {
    cursor?: string;
    limit?: number;
    projectId?: string;
    status?: SessionSummary['status'];
  }): Promise<Result<Page<SessionRow>>>;
  /** `SESSION_NOT_FOUND` when unknown. */
  getSession(input: { sessionId: string }): Promise<Result<SessionRow>>;
  getSessionContext(input: { sessionId: string }): Promise<Result<SessionContextRow>>;
  listAgents(input: { sessionId: string }): Promise<Result<readonly AgentSummary[]>>;
  getSessionTimeline(input: {
    sessionId: string;
    cursor?: string;
    limit?: number;
    from?: string;
    to?: string;
    kinds?: readonly string[];
    /** `undefined` = all, `null` = main thread. */
    agentId?: string | null;
  }): Promise<Result<Page<NormalizedEvent>>>;
  getReplaySnapshots(input: {
    sessionId: string;
    cursor?: string;
    limit?: number;
    from?: string;
    to?: string;
  }): Promise<Result<Page<ReplaySnapshot>>>;
  /** Reads with `refresh: 'none'` (aggregates are refreshed in idle time by the service). */
  getMetrics(
    input:
      | { scope: 'project'; projectId: string }
      | { scope: 'session'; sessionId: string }
      | { scope: 'agent'; sessionId: string; agentId: string | null },
  ): Promise<Result<DbMetricsV1>>;
  /** `last_assistant_message` of the agent's `SubagentStop` (main thread: of the last `Stop`), already masked. */
  getLastAssistantMessage(input: {
    sessionId: string;
    agentId: string | null;
  }): Promise<Result<{ readonly text: string; readonly ts: string } | null>>;
  /**
   * Task id (e.g. `O2-BE-03c.1`) the metrics extracted for the agent (`listTasks`), used to match its report file.
   * `null` when none. Optional: added after the first version of the port (O2-BE-03c.2).
   */
  getAgentTaskId?(input: { sessionId: string; agentId: string }): Promise<Result<string | null>>;
  /** What the native confirmation of `deleteProject` shows (REC-15). `NOT_FOUND` when unknown. */
  getProjectDeletionInfo(input: { projectId: string }): Promise<
    Result<{
      readonly name: string;
      readonly sessionCount: number;
      readonly eventCount: number;
      readonly databaseBytes: number;
    }>
  >;
  /** `secure_delete` + checkpoint TRUNCATE + VACUUM (REC-15). Only after the native confirmation. */
  deleteProject(input: { projectId: string }): Promise<Result<{ readonly outcome: 'deleted' }>>;
}

/** A value the redact must always mask (SR-060/SR-065): the API key today. Never logged, never persisted. */
export interface KnownSecret {
  readonly value: string;
  /** Marker type, `[a-z0-9_]{1,40}` (e.g. `chave_api`). */
  readonly type: string;
}

export interface IngestService {
  /** Creates `%LOCALAPPDATA%\Escritorio\spool` (and the data dirs) first, opens the database, starts tailing. Idempotent. */
  start(): Promise<void>;
  /**
   * Events from the other sources. Validated with zod, masked again with the core `redact` (defence in depth) and
   * ingested in the next batch. Never throws; invalid items are counted and dropped (no content in logs).
   */
  submit(events: readonly unknown[], origin: SubmitOrigin): void;
  /**
   * QA-240: `submit`, and resolves `true` once every event of the call was committed to the database (or dropped as
   * invalid, which a retry would not change), `false` when the service could not store them (stopped or stopping,
   * back-pressure overflow, worker given up). Never rejects. The transcript reader moves its checkpoint only after
   * `true`. Optional: added after the first version of the port.
   */
  submitAndConfirm?(events: readonly unknown[], origin: SubmitOrigin): Promise<boolean>;
  /**
   * QA-230 (RF-19): writes the "needs you" flag of a session (`setSessionLiveState` of @escritorio/db). `applied:
   * false` = the session has no row yet (its first event is still in the batch window): the caller writes again once
   * `onIngested` reports the session. Never rejects. Optional (added after the first version of the port).
   */
  setNeedsAttention?(input: {
    readonly sessionId: string;
    readonly needsAttention: boolean;
  }): Promise<Result<{ readonly applied: boolean }>>;
  /** QA-230: clears the flag of every hosted session (none survives a restart; a crash may have left one on). */
  clearHostedAttention?(): Promise<Result<{ readonly cleared: number }>>;
  readonly queries: DataQueries;
  /**
   * Replaces the set of known secrets of the ingestion `redact` (SR-065). The worker_thread has its own copy of the
   * redact registry, so the main must hand the values over; they are re-sent on every worker (re)start, before the
   * first batch. Optional: added by the lead's correction of O2-BE-03c (finding of the .3 E2E).
   */
  setKnownSecrets?(secrets: readonly KnownSecret[]): void;
  onIngested(listener: (batch: IngestedBatch) => void): Unsubscribe;
  onState(listener: (state: IngestStateView) => void): Unsubscribe;
  getState(): IngestStateView;
  /**
   * Stops the tail and the idle jobs, flushes what was read, persists the checkpoint and closes the database
   * (`PRAGMA optimize` inside `close()`): call it outside the critical path of closing the window. Idempotent.
   */
  stop(): Promise<void>;
}

export interface IngestServiceOptions {
  /**
   * `%LOCALAPPDATA%\Escritorio` (or a temporary folder in tests): database, checkpoints, quarantine. Without `hooksDir`
   * the spool is `<dataDir>\spool`.
   */
  readonly dataDir: string;
  /**
   * USO-01: `%USERPROFILE%\.abajur`, where the native hooks write now (`<hooksDir>\spool`, outside the AppData that
   * MSIX virtualises). When set, `<hooksDir>\spool` is the main spool and `<dataDir>\spool` (the folder of the versions
   * before USO-01) is still read, and cleaned, with the checkpoint keys it always had (no key prefix), so nothing left
   * there is lost or read twice. The hooks folder must be a real directory (no junction/symbolic link, SEC-016): when it
   * is not, it is not read and the code `hooks_dir_unsafe` is reported. Absent (tests) = `<dataDir>\spool` only.
   */
  readonly hooksDir?: string;
  /**
   * USO-01: `%LOCALAPPDATA%\Packages`. A spool a hook left inside an MSIX package before USO-01
   * (`<packagesDir>\<package>\LocalCache\Local\Escritorio\spool`) is imported: read like any spool, never renamed nor
   * deleted (it is another app's storage), its checkpoints keep it from being read twice. Absent = no import.
   */
  readonly packagesDir?: string;
  /** SQLite file, e.g. `<dataDir>\escritorio.db`. */
  readonly databasePath: string;
  /** Folder of `packages/db/migrations/*.sql` (the bundle copies it; see the request to infra). */
  readonly migrationsDir?: string;
  /** Called after an `agent_end`/`session_end` is persisted (control `targetEnded`, pedido O2-BE-03b §4). */
  readonly onTargetEnded?: (target: EndedTarget) => void;
  /** `worker` (production, REC-02/SR-047) or `inline` (tests, and fallback when the worker bundle is missing). */
  readonly mode?: 'worker' | 'inline';
  /** Absolute path of the worker entry when `mode = 'worker'` (`dist/main/ingest-worker.mjs`). */
  readonly workerPath?: string;
  /** Diagnostic sink: stable codes only, never data. Default `console.warn`. */
  readonly warn?: (code: string) => void;
  /**
   * Boot timing, no data: `worker_ready +123ms` (the worker answered `ready` that long after it was spawned; once per
   * spawn, restarts included). Default `console.warn('[ingest] <line>')` (the lint allows only warn and error). O3-CORR-2.3 (QA-214).
   */
  readonly info?: (line: string) => void;
  readonly now?: () => number;
}
