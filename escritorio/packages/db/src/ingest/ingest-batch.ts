import { NormalizedEventSchema, uuidv7, type NormalizedEvent } from '@escritorio/contracts';
import type { RedactedEvent } from '@escritorio/core';
import { isRedacted } from '@escritorio/core/trusted';
import type { EscritorioDb } from '../client.ts';
import { MappingError, agentColumnOf, agentRefOf, toEventRow } from '../mapping.ts';
import { PAYLOAD_STORE_MAX_BYTES, encodePayload, metadataOnlyPayload } from '../payload-codec.ts';
import {
  IngestError,
  constraintNameOf,
  isBusy,
  sqliteCodeOf,
  type IngestErrorDetails,
} from './errors.ts';
import {
  forgetAgent,
  promptTextOf,
  recomputeFirstPrompt,
  resolveAgent,
  resolveProject,
  resolveRedact,
} from './refs.ts';
import { withSecureDelete } from './secure-delete.ts';
import {
  clearStateCaches,
  handleState,
  rememberSession,
  type HandleState,
  type SessionRefCache,
} from './state.ts';

/*
 * ingestBatch: `RedactedEvent[]` -> database (SR-129: a raw `NormalizedEvent` does not compile and, if cast, is
 * refused at runtime with NOT_REDACTED before anything is written), one transaction per batch (BEGIN IMMEDIATE).
 * Semantics are written down in docs/dados/ingestao.md; the short version:
 *  - idempotent: ON CONFLICT DO NOTHING on `event_id` and on `dedup_key`; the first event to arrive wins;
 *  - atomic: any failure rolls the whole batch back and surfaces as an IngestError (`index` = offending event);
 *  - effects on sessions/agents/projects come only from events that were REALLY inserted, and use min/max, so the
 *    order of arrival inside or across batches never changes the result.
 */

export interface IngestOptions {
  /** Validate every event with NormalizedEventSchema before writing anything. Default `false`. */
  readonly validate?: boolean;
  /** Generator of `projects.project_id` (UUIDv7). Default: the process-wide generator of the contracts. */
  readonly newId?: () => string;
  /** Clock for `created_ms` columns. Default `Date.now`. */
  readonly now?: () => number;
  /**
   * Disk nearly full (`diskSpaceLevel(...).level === 'critical'`, SR-126): store the events but not their payloads
   * (a marker with the original size instead) nor the first-prompt text. Default `false`.
   */
  readonly metadataOnly?: boolean;
}

export interface IngestResult {
  /** Events given to the call. */
  readonly received: number;
  /** Events stored (new rows in `events`). */
  readonly inserted: number;
  /** Not stored: an event with the same `event_id` already existed (resent batch, spool replay). */
  readonly duplicate_event_id: number;
  /** Not stored: another event with the same cross-source identity (`dedupKey`) already existed (REC-07). */
  readonly duplicate_dedup_key: number;
  /** Sessions that received at least one new event. */
  readonly sessions_touched: number;
  readonly projects_created: number;
  readonly sessions_created: number;
  readonly agents_created: number;
  /** Snapshots deleted because a late event sorts before their anchor. */
  readonly snapshots_invalidated: number;
  /** `session_id` of the sessions touched, in order of first new event. */
  readonly session_ids_touched: readonly string[];
  /** `event_id` of the events stored, in batch order (what the app can broadcast to the UI as new). */
  readonly inserted_event_ids: readonly string[];
}

interface AgentBatch {
  readonly id: number;
  readonly agentId: string;
  readonly fresh: boolean;
  /** An event of this agent was stored in this batch. */
  used: boolean;
  minTs: number;
  maxTs: number;
  type: string | null;
}

interface PromptCandidate {
  ts: number;
  text: string;
}

interface SessionBatch {
  readonly sessionId: string;
  readonly ref: number;
  readonly projectRef: number;
  readonly created: boolean;
  /** Project row created for this session in this batch (removed again if the session ends up empty). */
  readonly createdProjectRef: number | null;
  /** `last_event_ms` before this batch (-1 for a session created in it). */
  readonly prevLast: number;
  /** `first_prompt IS NULL` before this batch. */
  readonly noPrompt: boolean;
  /** The session was already hosted (`origin = 'hosted'`) before this batch. */
  readonly wasHosted: boolean;
  /** `sessions.status_ms` before this batch (`null`: never set by a trusted source). */
  readonly prevStatusMs: number | null;
  readonly agents: Map<string, AgentBatch>;
  inserted: number;
  minTs: number;
  maxTs: number;
  hosted: boolean;
  status: string | null;
  statusTs: number;
  /** Same as `status`, but only from events of a source that may confirm state (`sdk`, `app`): SEC-046. */
  trustedStatus: string | null;
  trustedStatusTs: number;
  prompt: PromptCandidate | null;
}

/** Status a stored event implies, or `null` (decision of the briefing: these three, nothing else). */
function statusOf(event: NormalizedEvent): string | null {
  if (event.kind === 'session_start') return 'active';
  if (event.kind === 'session_end') return 'ended';
  if (
    event.kind === 'user_action' &&
    event.action === 'stop_session' &&
    event.outcome === 'applied'
  ) {
    return 'stopped';
  }
  return null;
}

/** Fail-closed runtime half of SR-129: every event must be registered by `@escritorio/core` as masked. */
function requireRedacted(events: readonly unknown[]): void {
  for (let index = 0; index < events.length; index += 1) {
    if (isRedacted(events[index])) continue;
    throw new IngestError(
      'NOT_REDACTED',
      `event at index ${String(index)} was not masked by redact (RedactedEvent required); nothing was written`,
      { index },
    );
  }
}

function validateAll(events: readonly NormalizedEvent[]): void {
  for (let index = 0; index < events.length; index += 1) {
    const parsed = NormalizedEventSchema.safeParse(events[index]);
    if (parsed.success) continue;
    const fields = new Set<string>();
    for (const issue of parsed.error.issues) {
      if (issue.code === 'unrecognized_keys') {
        for (const key of issue.keys) fields.add(key);
      } else {
        fields.add(issue.path.map(String).join('.') || '(event)');
      }
      if (fields.size >= 20) break;
    }
    throw new IngestError(
      'INVALID_EVENT',
      `event at index ${String(index)} is not a valid NormalizedEvent`,
      {
        index,
        fields: [...fields],
      },
    );
  }
}

function openSession(
  state: HandleState,
  event: NormalizedEvent,
  ts: number,
  nowMs: number,
  newId: () => string,
  counters: Counters,
): SessionBatch {
  const stmts = state.stmts;
  const cached = state.sessions.get(event.session_id);
  let ref: SessionRefCache | undefined = cached;
  if (ref === undefined) {
    const row = stmts.selSession.get(event.session_id) as
      { id: number; project_ref: number } | undefined;
    if (row !== undefined) {
      ref = { id: row.id, projectRef: row.project_ref };
      rememberSession(state, event.session_id, ref);
    }
  }
  if (ref !== undefined) {
    const prev = stmts.selSessionState.get(ref.id) as { last_event_ms: number; no_prompt: number; was_hosted: number; status_ms: number | null };
    return {
      sessionId: event.session_id,
      ref: ref.id,
      projectRef: ref.projectRef,
      created: false,
      createdProjectRef: null,
      prevLast: prev.last_event_ms,
      noPrompt: prev.no_prompt === 1,
      wasHosted: prev.was_hosted === 1,
      prevStatusMs: prev.status_ms,
      agents: new Map(),
      inserted: 0,
      minTs: Number.POSITIVE_INFINITY,
      maxTs: Number.NEGATIVE_INFINITY,
      hosted: false,
      status: null,
      statusTs: Number.NEGATIVE_INFINITY,
      trustedStatus: null,
      trustedStatusTs: Number.NEGATIVE_INFINITY,
      prompt: null,
    };
  }
  const project = resolveProject(state, event.project_dir, ts, nowMs, newId);
  if (project.created) counters.projectsCreated += 1;
  const result = stmts.insSession.run(
    event.session_id,
    project.id,
    'external',
    'active',
    ts,
    ts,
    nowMs,
  );
  const id = Number(result.lastInsertRowid);
  rememberSession(state, event.session_id, { id, projectRef: project.id });
  counters.sessionsCreated += 1;
  return {
    sessionId: event.session_id,
    ref: id,
    projectRef: project.id,
    created: true,
    createdProjectRef: project.created ? project.id : null,
    prevLast: -1,
    noPrompt: true,
    wasHosted: false,
    prevStatusMs: null,
    agents: new Map(),
    inserted: 0,
    minTs: Number.POSITIVE_INFINITY,
    maxTs: Number.NEGATIVE_INFINITY,
    hosted: false,
    status: null,
    statusTs: Number.NEGATIVE_INFINITY,
    trustedStatus: null,
    trustedStatusTs: Number.NEGATIVE_INFINITY,
    prompt: null,
  };
}

interface Counters {
  projectsCreated: number;
  sessionsCreated: number;
  agentsCreated: number;
  snapshotsInvalidated: number;
}

function runBatch(
  state: HandleState,
  events: readonly RedactedEvent[],
  options: IngestOptions,
): IngestResult {
  const stmts = state.stmts;
  const newId = options.newId ?? uuidv7;
  const nowMs = (options.now ?? Date.now)();

  // Under the write lock nobody else can commit: if data_version moved since our last batch, another connection
  // changed the file and the cached ids may be stale.
  const dataVersion = stmts.dataVersion.get() as number;
  if (state.dataVersion !== dataVersion) {
    clearStateCaches(state);
    state.dataVersion = dataVersion;
  }

  const counters: Counters = {
    projectsCreated: 0,
    sessionsCreated: 0,
    agentsCreated: 0,
    snapshotsInvalidated: 0,
  };
  const sessions = new Map<string, SessionBatch>();
  const insertedIds: string[] = [];
  let duplicateEventId = 0;
  let duplicateDedupKey = 0;

  let index = 0;
  try {
    for (; index < events.length; index += 1) {
      const event = events[index];
      if (event === undefined) continue;
      const ts = Date.parse(event.ts);
      if (!Number.isFinite(ts) || ts < 0) {
        throw new MappingError('INVALID_TIMESTAMP', `event ${event.event_id} has an invalid ts`);
      }
      let sb = sessions.get(event.session_id);
      if (sb === undefined) {
        sb = openSession(state, event, ts, nowMs, newId, counters);
        sessions.set(event.session_id, sb);
      }

      const agentRef = agentRefOf(event);
      let ab = sb.agents.get(agentRef.agent_id);
      if (ab === undefined) {
        const resolved = resolveAgent(state, sb.ref, agentRef.agent_id, agentRef.agent_type, ts);
        ab = {
          id: resolved.id,
          agentId: agentRef.agent_id,
          fresh: resolved.fresh,
          used: false,
          minTs: Number.POSITIVE_INFINITY,
          maxTs: Number.NEGATIVE_INFINITY,
          type: null,
        };
        sb.agents.set(agentRef.agent_id, ab);
        if (resolved.fresh) counters.agentsCreated += 1;
      }

      const mapping = toEventRow(event, {
        session_ref: sb.ref,
        agent_ref: ab.id,
        redact_ref: resolveRedact(state, event.redact_version),
      });
      const r = mapping.row;
      const result = stmts.insEvent.run(
        r.event_id,
        r.dedup_key,
        r.session_ref,
        r.agent_ref,
        r.kind,
        r.source,
        r.ts_ms,
        r.hook_event_name,
        r.tool_use_id,
        r.message_id,
        r.tool,
        r.target,
        r.duration_ms,
        r.spawned_agent_id,
        r.parent_agent_id,
        r.is_interrupt,
        r.tok_input,
        r.tok_output,
        r.tok_cache_creation,
        r.tok_cache_read,
        r.model,
        r.schema_version,
        r.redact_ref,
      );
      if (result.changes === 0) {
        // Which identity collided: `event_id` is one covering-index lookup; otherwise it was the dedup_key.
        if (stmts.eventIdExists.get(r.event_id) !== undefined) duplicateEventId += 1;
        else duplicateDedupKey += 1;
        continue;
      }

      const seq = result.lastInsertRowid;
      const metadataOnly = options.metadataOnly === true;
      const encoded = encodePayload(
        metadataOnly
          ? metadataOnlyPayload(Buffer.byteLength(JSON.stringify(mapping.payload), 'utf8'))
          : mapping.payload,
        { maxBytes: PAYLOAD_STORE_MAX_BYTES },
      );
      stmts.insPayload.run(seq, encoded.enc, encoded.data);
      const ua = mapping.userAction;
      if (ua !== null) {
        stmts.insUserAction.run(seq, ua.action, ua.outcome, ua.confirmation, ua.content_sha256);
      }
      insertedIds.push(r.event_id);

      sb.inserted += 1;
      if (ts < sb.minTs) sb.minTs = ts;
      if (ts > sb.maxTs) sb.maxTs = ts;
      ab.used = true;
      if (ts < ab.minTs) ab.minTs = ts;
      if (ts > ab.maxTs) ab.maxTs = ts;
      ab.type ??= agentRef.agent_type;
      if (
        event.source === 'sdk' ||
        (event.kind === 'user_action' && event.action === 'create_session')
      ) {
        sb.hosted = true;
      }
      const status = statusOf(event);
      if (status !== null && ts >= sb.statusTs) {
        sb.status = status;
        sb.statusTs = ts;
      }
      if (status !== null && (event.source === 'sdk' || event.source === 'app') && ts >= sb.trustedStatusTs) {
        sb.trustedStatus = status;
        sb.trustedStatusTs = ts;
      }
      if (!metadataOnly && event.kind === 'prompt' && agentColumnOf(event.agent_id) === '') {
        const text = promptTextOf(event.payload);
        if (text !== null && (sb.prompt === null || ts < sb.prompt.ts)) sb.prompt = { ts, text };
      }
    }
    index = -1; // what follows is not about one event

    const projectLast = new Map<number, number>();
    const touched: string[] = [];
    let projectsRemoved = 0;
    for (const sb of sessions.values()) {
      if (sb.inserted === 0) {
        discardEmpty(state, sb, counters);
        if (!sb.created) {
          // Agents opened for events that all turned out to be duplicates.
          for (const ab of sb.agents.values()) {
            if (ab.fresh && !ab.used) {
              forgetAgent(state, sb.ref, ab.agentId, ab.id);
              counters.agentsCreated -= 1;
            }
          }
        }
        if (sb.createdProjectRef !== null) {
          const gone = stmts.delProjectIfEmpty.run(sb.createdProjectRef).changes;
          if (gone > 0) {
            projectsRemoved += 1;
            for (const [key, id] of state.projects) {
              if (id === sb.createdProjectRef) state.projects.delete(key);
            }
          }
        }
        continue;
      }
      touched.push(sb.sessionId);
      for (const ab of sb.agents.values()) {
        // A row created in this batch is set from the events that were stored, not from the event that opened it
        // (which may have turned out to be a duplicate).
        if (ab.used && ab.fresh) stmts.updFreshAgent.run(ab.minTs, ab.maxTs, ab.type, ab.id);
        else if (ab.used) stmts.updAgent.run(ab.minTs, ab.maxTs, ab.type, ab.id);
        else if (ab.fresh) {
          forgetAgent(state, sb.ref, ab.agentId, ab.id);
          counters.agentsCreated -= 1;
        }
      }
      if (!sb.created) {
        // A late event (ts before a snapshot's anchor) makes that snapshot a wrong prefix: drop it.
        const dropped = withSecureDelete(state.sqlite, () =>
          stmts.delSnapshotsAfter.run(sb.ref, sb.minTs),
        ).changes;
        counters.snapshotsInvalidated += dropped;
      }
      // A status event counts only when it is not older than what the session already knows.
      // SEC-046 / SR-049: in a hosted session only `sdk` and `app` events move the status; what the spool (or the
      // control http) says about it is kept as events (`source`) but never decides the state.
      const hostedNow = sb.wasHosted || sb.hosted;
      const status = hostedNow ? sb.trustedStatus : sb.status;
      const statusTs = hostedNow ? sb.trustedStatusTs : sb.statusTs;
      // The reference is `status_ms` for a hosted session: `last_event_ms` can be pushed into the future by any
      // source, which would freeze the status for sdk events (SEC-046 follow-up).
      const applyStatus =
        status !== null &&
        (sb.created ||
          (hostedNow ? statusTs >= (sb.prevStatusMs ?? Number.NEGATIVE_INFINITY) : statusTs >= sb.prevLast));
      // Only a status that a trusted source set moves `status_ms`.
      const trustedApplied =
        applyStatus && (hostedNow || (sb.trustedStatus === status && sb.trustedStatusTs === statusTs));
      stmts.updSession.run({
        id: sb.ref,
        created: sb.created ? 1 : 0,
        count: sb.inserted,
        min_ts: sb.minTs,
        max_ts: sb.maxTs,
        status: applyStatus ? status : null,
        status_ms: trustedApplied ? statusTs : null,
        hosted: sb.hosted ? 1 : 0,
        first_prompt: sb.prompt?.text ?? null,
      });
      // A prompt older than the session's last event may precede the stored first prompt: look it up.
      if (sb.prompt !== null && !sb.noPrompt && !sb.created && sb.prompt.ts < sb.prevLast) {
        recomputeFirstPrompt(state, sb.ref);
      }
      projectLast.set(sb.projectRef, Math.max(projectLast.get(sb.projectRef) ?? 0, sb.maxTs));
    }
    for (const [projectRef, maxTs] of projectLast) stmts.updProject.run(maxTs, projectRef);

    return {
      received: events.length,
      inserted: insertedIds.length,
      duplicate_event_id: duplicateEventId,
      duplicate_dedup_key: duplicateDedupKey,
      sessions_touched: touched.length,
      projects_created: counters.projectsCreated - projectsRemoved,
      sessions_created: counters.sessionsCreated,
      agents_created: counters.agentsCreated,
      snapshots_invalidated: counters.snapshotsInvalidated,
      session_ids_touched: touched,
      inserted_event_ids: insertedIds,
    };
  } catch (error) {
    throw toIngestError(error, index >= 0 ? index : null);
  }
}

/** A session created by this batch whose events were all duplicates: remove it again (nothing references it). */
function discardEmpty(state: HandleState, sb: SessionBatch, counters: Counters): void {
  if (!sb.created) return;
  state.stmts.delSession.run(sb.ref);
  state.sessions.delete(sb.sessionId);
  state.agents.delete(sb.ref);
  counters.sessionsCreated -= 1;
  counters.agentsCreated -= [...sb.agents.values()].filter((a) => a.fresh).length;
}

function toIngestError(error: unknown, index: number | null): IngestError {
  if (error instanceof IngestError) return error;
  const sqliteCode = sqliteCodeOf(error);
  const base: IngestErrorDetails = {
    cause: error,
    ...(index === null ? {} : { index }),
    ...(sqliteCode === null ? {} : { sqliteCode }),
  };
  if (isBusy(error)) {
    return new IngestError(
      'BUSY',
      'the database is locked by another connection (busy_timeout elapsed); nothing was written',
      base,
    );
  }
  const at = index === null ? '' : ` at index ${String(index)}`;
  if (error instanceof MappingError) {
    return new IngestError('REJECTED_EVENT', `event${at} rejected: ${error.code}`, base);
  }
  if (sqliteCode?.startsWith('SQLITE_CONSTRAINT') === true) {
    const constraint = constraintNameOf(error);
    return new IngestError('REJECTED_EVENT', `event${at} violates ${constraint ?? sqliteCode}`, {
      ...base,
      ...(constraint === null ? {} : { constraint }),
    });
  }
  return new IngestError(
    'FAILED',
    `ingestion failed${at}${sqliteCode === null ? '' : ` (${sqliteCode})`}`,
    base,
  );
}

/** `inTransaction` read through a function so control-flow narrowing from earlier checks does not apply. */
function stillOpen(sqlite: { readonly inTransaction: boolean }): boolean {
  return sqlite.inTransaction;
}

/**
 * Stores a batch of normalized events in ONE transaction (`BEGIN IMMEDIATE`). Safe to call again with the same
 * events (idempotent), with overlapping batches, or after a crash: duplicates are counted, never an error.
 *
 * Throws {@link IngestError} (and leaves nothing written, no transaction open) when:
 * an event is not a verified `RedactedEvent` (`NOT_REDACTED`), `validate` finds an invalid event, an event cannot be mapped or violates a CHECK (poison event: the caller can
 * bisect on `error.index`), the write lock is not obtained within `busy_timeout` (`BUSY`), or SQLite fails.
 */
export function ingestBatch(
  db: EscritorioDb,
  events: readonly RedactedEvent[],
  options: IngestOptions = {},
): IngestResult {
  if (db.readOnly) throw new IngestError('READ_ONLY', 'cannot ingest through a read-only handle');
  requireRedacted(events);
  if (options.validate === true) validateAll(events);
  if (events.length === 0) {
    return {
      received: 0,
      inserted: 0,
      duplicate_event_id: 0,
      duplicate_dedup_key: 0,
      sessions_touched: 0,
      projects_created: 0,
      sessions_created: 0,
      agents_created: 0,
      snapshots_invalidated: 0,
      session_ids_touched: [],
      inserted_event_ids: [],
    };
  }
  const state = handleState(db);
  const sqlite = db.sqlite;
  if (sqlite.inTransaction) {
    throw new IngestError(
      'NESTED_TRANSACTION',
      'ingestBatch owns its transaction and cannot run inside another one',
    );
  }
  try {
    state.stmts.begin.run();
  } catch (error) {
    throw toIngestError(error, null);
  }
  try {
    const result = runBatch(state, events, options);
    state.stmts.commit.run();
    return result;
  } catch (error) {
    // The caches may hold ids created by the batch that is being undone.
    clearStateCaches(state);
    if (stillOpen(sqlite)) {
      try {
        state.stmts.rollback.run();
      } catch {
        // The connection is unusable; the original error is the one worth reporting.
      }
    }
    throw error instanceof IngestError ? error : toIngestError(error, null);
  }
}
