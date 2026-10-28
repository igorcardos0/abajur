import { readFileSync } from 'node:fs';
import { NormalizedEventSchema, uuidv7, type NormalizedEvent } from '@escritorio/contracts';
import type { EscritorioDb } from './client.ts';
import { agentRefOf, toEventRow, type AgentRef } from './mapping.ts';
import { encodePayload } from './payload-codec.ts';
import { projectKey, projectName } from './project-key.ts';

/*
 * Test-only helpers (not exported by the package): fixtures loader and a MINIMAL ingestion, just enough to put
 * the contract fixtures into a database and prove the model. The real ingestion (batches, quarantine, counters,
 * idempotent retries) is packages/db/src/ingest, owned by dados-pipelines.
 */

export const FIXTURE_NAMES = ['landing-pequena', 'com-erro-e-correcao', 'produto-medio'] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];

const FIXTURE_DIR = new URL('../../../tests/fixtures/events/', import.meta.url);

/** Events of a fixture file, validated against the contract. */
export function readFixtureEvents(name: FixtureName): NormalizedEvent[] {
  const text = readFileSync(new URL(`${name}.jsonl`, FIXTURE_DIR), 'utf8');
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => NormalizedEventSchema.parse(JSON.parse(line)));
}

function hex(value: number, width: number): string {
  return value.toString(16).padStart(width, '0');
}

/**
 * Copy `copy` (>= 1) of a fixture session with fresh ids, so the same fixture can be loaded many times:
 * new `session_id` and `event_id`, one of `projects` project folders, and `ts` shifted by whole days.
 * Everything else (tool_use_id, agent ids, payload) is kept, which is fine: identity is per session.
 */
export function cloneSession(
  events: readonly NormalizedEvent[],
  copy: number,
  projects = 8,
): NormalizedEvent[] {
  const sessionId = `${hex(copy, 8)}-0000-4000-8000-${hex(copy, 12)}`;
  const dir = `C:\\Users\\usuario\\projetos\\app-${String(copy % projects)}`;
  const shift = copy * 86_400_000;
  return events.map((e) => {
    const clone: NormalizedEvent = {
      ...e,
      event_id: `${e.event_id.slice(0, 24)}${hex(copy, 12)}`,
      session_id: sessionId,
      project_dir: e.project_dir === null ? null : dir,
      ts: new Date(Date.parse(e.ts) + shift).toISOString(),
    };
    return clone;
  });
}

export interface IngestStats {
  readonly inserted: number;
  /** Events dropped because their `event_id` or `dedup_key` was already stored. */
  readonly duplicates: number;
  /** `event_id` of the events that were stored, in file order. */
  readonly storedIds: readonly string[];
}

interface AgentState {
  id: number;
  type: string | null;
  first: number;
  last: number;
}

const INSERT_EVENT = `INSERT INTO events (
  event_id, dedup_key, session_ref, agent_ref, kind, source, ts_ms, hook_event_name, tool_use_id, message_id,
  tool, target, duration_ms, spawned_agent_id, parent_agent_id, is_interrupt, tok_input, tok_output,
  tok_cache_creation, tok_cache_read, model, schema_version, redact_ref
) VALUES (
  @event_id, @dedup_key, @session_ref, @agent_ref, @kind, @source, @ts_ms, @hook_event_name, @tool_use_id,
  @message_id, @tool, @target, @duration_ms, @spawned_agent_id, @parent_agent_id, @is_interrupt, @tok_input,
  @tok_output, @tok_cache_creation, @tok_cache_read, @model, @schema_version, @redact_ref
) ON CONFLICT DO NOTHING`;

/**
 * Stores events of ONE session (the first event decides project and session). Creates redact version,
 * project, session and agents on demand; drops duplicates by `event_id` and `dedup_key`; keeps counters and
 * `agents` first/last instants right. Runs in a single transaction.
 */
export function ingestForTest(db: EscritorioDb, events: readonly NormalizedEvent[]): IngestStats {
  const first = events[0];
  if (first === undefined) return { inserted: 0, duplicates: 0, storedIds: [] };
  const sqlite = db.sqlite;
  const insertEvent = sqlite.prepare(INSERT_EVENT);
  const insertPayload = sqlite.prepare(
    'INSERT INTO event_payloads (seq, enc, data) VALUES (?, ?, ?)',
  );
  const insertUserAction = sqlite.prepare(
    'INSERT INTO user_actions (seq, action, outcome, confirmation, content_sha256) VALUES (?, ?, ?, ?, ?)',
  );
  const insertAgent = sqlite.prepare(
    'INSERT INTO agents (session_ref, agent_id, agent_type, first_ms, last_ms) VALUES (?, ?, ?, ?, ?)',
  );

  const run = sqlite.transaction((): IngestStats => {
    const firstMs = Date.parse(first.ts);
    const redactIds = new Map<string, number>();
    const redactRef = (version: string): number => {
      let id = redactIds.get(version);
      if (id === undefined) {
        sqlite.prepare('INSERT OR IGNORE INTO redact_versions (version) VALUES (?)').run(version);
        id = sqlite
          .prepare('SELECT id FROM redact_versions WHERE version = ?')
          .pluck()
          .get(version) as number;
        redactIds.set(version, id);
      }
      return id;
    };

    const key = projectKey(first.project_dir);
    let projectRef = sqlite
      .prepare('SELECT id FROM projects WHERE dir_key = ?')
      .pluck()
      .get(key) as number | undefined;
    projectRef ??= Number(
      sqlite
        .prepare(
          'INSERT INTO projects (project_id, dir_key, dir, name, created_ms, last_event_ms) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(uuidv7(), key, first.project_dir, projectName(first.project_dir), firstMs, firstMs)
        .lastInsertRowid,
    );
    let sessionRef = sqlite
      .prepare('SELECT id FROM sessions WHERE session_id = ?')
      .pluck()
      .get(first.session_id) as number | undefined;
    sessionRef ??= Number(
      sqlite
        .prepare(
          `INSERT INTO sessions (session_id, project_ref, origin, status, started_ms, last_event_ms, created_ms)
             VALUES (?, ?, 'external', 'active', ?, ?, ?)`,
        )
        .run(first.session_id, projectRef, firstMs, firstMs, firstMs).lastInsertRowid,
    );

    const agentStates = new Map<string, AgentState>();
    const agentState = (ref: AgentRef, ts: number): AgentState => {
      let state = agentStates.get(ref.agent_id);
      if (state === undefined) {
        const existing = sqlite
          .prepare(
            'SELECT id, agent_type, first_ms, last_ms FROM agents WHERE session_ref = ? AND agent_id = ?',
          )
          .get(sessionRef, ref.agent_id) as
          { id: number; agent_type: string | null; first_ms: number; last_ms: number } | undefined;
        state = existing
          ? {
              id: existing.id,
              type: existing.agent_type,
              first: existing.first_ms,
              last: existing.last_ms,
            }
          : {
              id: Number(
                insertAgent.run(sessionRef, ref.agent_id, ref.agent_type, ts, ts).lastInsertRowid,
              ),
              type: ref.agent_type,
              first: ts,
              last: ts,
            };
        agentStates.set(ref.agent_id, state);
      }
      return state;
    };

    let inserted = 0;
    let duplicates = 0;
    let minTs = Number.POSITIVE_INFINITY;
    let maxTs = 0;
    let ended = false;
    const storedIds: string[] = [];
    for (const event of events) {
      const ref = agentRefOf(event);
      const ts = Date.parse(event.ts);
      const agent = agentState(ref, ts);
      const mapping = toEventRow(event, {
        session_ref: sessionRef,
        agent_ref: agent.id,
        redact_ref: redactRef(event.redact_version),
      });
      const result = insertEvent.run(mapping.row);
      if (result.changes === 0) {
        duplicates += 1;
        continue;
      }
      const seq = result.lastInsertRowid;
      const encoded = encodePayload(mapping.payload);
      insertPayload.run(seq, encoded.enc, encoded.data);
      if (mapping.userAction) {
        const ua = mapping.userAction;
        insertUserAction.run(seq, ua.action, ua.outcome, ua.confirmation, ua.content_sha256);
      }
      inserted += 1;
      storedIds.push(event.event_id);
      agent.type ??= ref.agent_type;
      agent.first = Math.min(agent.first, ts);
      agent.last = Math.max(agent.last, ts);
      minTs = Math.min(minTs, ts);
      maxTs = Math.max(maxTs, ts);
      if (event.kind === 'session_end') ended = true;
    }
    const updateAgent = sqlite.prepare(
      'UPDATE agents SET agent_type = ?, first_ms = ?, last_ms = ? WHERE id = ?',
    );
    for (const state of agentStates.values())
      updateAgent.run(state.type, state.first, state.last, state.id);
    if (inserted > 0) {
      sqlite
        .prepare(
          `UPDATE sessions SET event_count = event_count + ?, started_ms = min(started_ms, ?),
             last_event_ms = max(last_event_ms, ?), status = ?, agg_state = 'dirty' WHERE id = ?`,
        )
        .run(inserted, minTs, maxTs, ended ? 'ended' : 'active', sessionRef);
      sqlite
        .prepare('UPDATE projects SET last_event_ms = max(last_event_ms, ?) WHERE id = ?')
        .run(maxTs, projectRef);
    }
    return { inserted, duplicates, storedIds };
  });
  return run();
}
