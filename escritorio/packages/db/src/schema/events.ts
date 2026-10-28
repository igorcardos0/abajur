import {
  EVENT_KINDS,
  EVENT_SOURCES,
  USER_ACTIONS,
  USER_ACTION_OUTCOMES,
} from '@escritorio/contracts';
import { index, integer, blob, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { agents, redactVersions, sessions, type Flag } from './core.ts';

export const USER_ACTION_CONFIRMATIONS = ['none', 'card', 'native_dialog'] as const;

/** Storage format of `event_payloads.data` / `replay_snapshots.state` (payload-codec.ts). */
export type PayloadEncoding = 0 | 1 | 2;

export const events = sqliteTable(
  'events',
  {
    /** Order of ingestion, unique per installation (rowid). */
    seq: integer('seq').primaryKey(),
    event_id: text('event_id').notNull().unique(),
    /** Cross-source identity ({@link dedupKey}); NULL when it would be `event|<event_id>`. */
    dedup_key: text('dedup_key').unique(),
    session_ref: integer('session_ref')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    /** The main thread is the agent row with `agent_id = ''`. */
    agent_ref: integer('agent_ref')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: EVENT_KINDS }).notNull(),
    source: text('source', { enum: EVENT_SOURCES }).notNull(),
    ts_ms: integer('ts_ms').notNull(),
    hook_event_name: text('hook_event_name'),
    tool_use_id: text('tool_use_id'),
    message_id: text('message_id'),
    tool: text('tool'),
    target: text('target'),
    duration_ms: integer('duration_ms'),
    spawned_agent_id: text('spawned_agent_id'),
    parent_agent_id: text('parent_agent_id'),
    /** Only `tool_error`: payload.is_interrupt. NULL = not reported. */
    is_interrupt: integer('is_interrupt').$type<Flag>(),
    /** The four token columns are all NULL or all set, and only on `usage` events. */
    tok_input: integer('tok_input'),
    tok_output: integer('tok_output'),
    tok_cache_creation: integer('tok_cache_creation'),
    tok_cache_read: integer('tok_cache_read'),
    model: text('model'),
    schema_version: integer('schema_version').notNull(),
    redact_ref: integer('redact_ref')
      .notNull()
      .references(() => redactVersions.id),
  },
  (t) => [
    index('idx_events_session_ts').on(t.session_ref, t.ts_ms, t.seq),
    index('idx_events_agent_ts').on(t.agent_ref, t.ts_ms, t.seq),
    index('idx_events_redact').on(t.redact_ref, t.seq),
  ],
);

export const eventPayloads = sqliteTable('event_payloads', {
  seq: integer('seq')
    .primaryKey()
    .references(() => events.seq, { onDelete: 'cascade' }),
  enc: integer('enc').$type<PayloadEncoding>().notNull(),
  data: blob('data', { mode: 'buffer' }).notNull(),
});

export const userActions = sqliteTable('user_actions', {
  seq: integer('seq')
    .primaryKey()
    .references(() => events.seq, { onDelete: 'cascade' }),
  action: text('action', { enum: USER_ACTIONS }).notNull(),
  outcome: text('outcome', { enum: USER_ACTION_OUTCOMES }).notNull(),
  confirmation: text('confirmation', { enum: USER_ACTION_CONFIRMATIONS }).notNull(),
  content_sha256: text('content_sha256'),
});

export type EventRow = typeof events.$inferSelect;
export type EventPayloadRow = typeof eventPayloads.$inferSelect;
export type UserActionRow = typeof userActions.$inferSelect;
