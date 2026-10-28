import {
  NormalizedEventSchema,
  uuidv7,
  type NormalizedEvent,
  type UserActionEvent,
} from '@escritorio/contracts';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { openDatabase, type EscritorioDb } from '../../client.ts';
import * as schema from '../../schema/index.ts';
import { ingestForTest, readFixtureEvents, type FixtureName } from '../../test-support.ts';

/*
 * TEST-ONLY adapter (not exported by the package). Loads events through the minimal ingestion of
 * src/test-support.ts (dados-modelagem; dedup by event_id/dedupKey, first one wins, marks the session dirty).
 * The lead swaps `ingestForTest` for the real `ingestBatch` (dados-pipelines) at integration: keep this file thin.
 */

export function memoryDb(): EscritorioDb {
  return openDatabase({ path: ':memory:' });
}

/**
 * In-memory copy of a database (serialize + deserialize), with the same PRAGMAs that matter for the tests
 * (`foreign_keys`). Lets a suite load the fixtures once and give every test its own copy in milliseconds.
 */
export function cloneDb(source: EscritorioDb): EscritorioDb {
  const sqlite = new Database(source.sqlite.serialize());
  sqlite.pragma('foreign_keys = ON');
  let closed = false;
  return {
    sqlite,
    orm: drizzle({ client: sqlite, schema }),
    path: ':memory:',
    readOnly: false,
    close() {
      if (closed) return;
      closed = true;
      sqlite.close();
    },
  };
}

export interface LoadResult {
  readonly sessionIds: readonly string[];
  readonly inserted: number;
  readonly duplicates: number;
}

/** Stores events of any number of sessions (grouped by session, arrival order kept inside each session). */
export function loadEvents(db: EscritorioDb, events: readonly NormalizedEvent[]): LoadResult {
  const bySession = new Map<string, NormalizedEvent[]>();
  for (const e of events) {
    const list = bySession.get(e.session_id) ?? [];
    list.push(e);
    bySession.set(e.session_id, list);
  }
  let inserted = 0;
  let duplicates = 0;
  for (const list of bySession.values()) {
    const stats = ingestForTest(db, list);
    inserted += stats.inserted;
    duplicates += stats.duplicates;
  }
  return { sessionIds: [...bySession.keys()], inserted, duplicates };
}

export function loadFixture(db: EscritorioDb, name: FixtureName): LoadResult {
  return loadEvents(db, readFixtureEvents(name));
}

export function projectIdOf(db: EscritorioDb, sessionId: string): string {
  return db.sqlite
    .prepare(
      'SELECT p.project_id FROM sessions s JOIN projects p ON p.id = s.project_ref WHERE s.session_id = ?',
    )
    .pluck()
    .get(sessionId) as string;
}

// ------------------------------------------------------------------------------------ synthetic events

export const T0 = Date.parse('2026-10-01T10:00:00.000Z');

export interface Ev {
  /** Offset in ms from {@link T0}. */
  readonly at: number;
  readonly kind: NormalizedEvent['kind'];
  readonly source?: NormalizedEvent['source'];
  readonly agent?: string;
  readonly agentType?: string;
  readonly tool?: string;
  readonly target?: string;
  readonly toolUseId?: string;
  readonly hook?: string;
  readonly messageId?: string;
  readonly duration?: number;
  readonly spawned?: string;
  readonly parent?: string;
  readonly usage?: {
    readonly i: number;
    readonly o: number;
    readonly cc: number;
    readonly cr: number;
    readonly model?: string;
  };
  readonly payload?: Record<string, unknown>;
  readonly action?: UserActionEvent['action'];
  readonly outcome?: UserActionEvent['outcome'];
}

export interface SessionSpec {
  readonly sessionId?: string;
  readonly projectDir?: string | null;
}

const HOOK_OF: Partial<Record<NormalizedEvent['kind'], string>> = {
  session_start: 'SessionStart',
  session_end: 'SessionEnd',
  prompt: 'UserPromptSubmit',
  tool_start: 'PreToolUse',
  question: 'PreToolUse',
  tool_end: 'PostToolUse',
  tool_error: 'PostToolUseFailure',
  agent_start: 'SubagentStart',
  agent_end: 'SubagentStop',
  permission_request: 'PermissionRequest',
  notification: 'Notification',
  stop: 'Stop',
  compact: 'PreCompact',
};

/** Builds validated NormalizedEvents of one session from a compact description (ids are fresh UUIDv7). */
export function synth(spec: SessionSpec, evs: readonly Ev[]): NormalizedEvent[] {
  const sessionId = spec.sessionId ?? 'synthetic-session-0001';
  const projectDir =
    spec.projectDir === undefined ? 'C:\\Users\\usuario\\projetos\\demo' : spec.projectDir;
  return evs.map((ev) => {
    const source =
      ev.source ??
      (ev.kind === 'usage' ? 'transcript' : ev.kind === 'user_action' ? 'app' : 'hook');
    const raw: Record<string, unknown> = {
      event_id: uuidv7(),
      schema_version: 1,
      source,
      session_id: sessionId,
      project_dir: projectDir,
      ts: new Date(T0 + ev.at).toISOString(),
      redact_version: '0.0.0-test',
      kind: ev.kind,
      payload: ev.payload ?? {},
    };
    if (ev.agent !== undefined) raw.agent_id = ev.agent;
    if (ev.agentType !== undefined) raw.agent_type = ev.agentType;
    if (ev.tool !== undefined) raw.tool = ev.tool;
    if (ev.target !== undefined) raw.target = ev.target;
    if (ev.toolUseId !== undefined) raw.tool_use_id = ev.toolUseId;
    if (ev.messageId !== undefined) raw.message_id = ev.messageId;
    if (ev.duration !== undefined) raw.duration_ms = ev.duration;
    if (ev.spawned !== undefined) raw.spawned_agent_id = ev.spawned;
    if (ev.parent !== undefined) raw.parent_agent_id = ev.parent;
    const hook = ev.hook ?? (source === 'hook' ? HOOK_OF[ev.kind] : undefined);
    if (hook !== undefined) raw.hook_event_name = hook;
    if (ev.usage !== undefined) {
      const usage: Record<string, unknown> = {
        input_tokens: ev.usage.i,
        output_tokens: ev.usage.o,
        cache_creation_input_tokens: ev.usage.cc,
        cache_read_input_tokens: ev.usage.cr,
      };
      if (ev.usage.model !== undefined) usage.model = ev.usage.model;
      raw.usage = usage;
    }
    if (ev.kind === 'user_action') {
      raw.action = ev.action ?? 'message';
      raw.outcome = ev.outcome ?? 'applied';
      raw.confirmation = 'none';
    }
    return NormalizedEventSchema.parse(raw);
  });
}
