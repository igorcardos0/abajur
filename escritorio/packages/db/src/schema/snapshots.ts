import { blob, index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { sessions } from './core.ts';
import type { PayloadEncoding } from './events.ts';

/**
 * Replay snapshots (seek). `anchor_seq` / `anchor_ts_ms` / `event_id` identify the last event included in the
 * state, in the canonical order (ts_ms, seq). A snapshot stops being valid if an event that sorts before its
 * anchor is ingested later: the ingestion must delete the snapshots of that session whose anchor is later.
 * `state` is encoded with payload-codec.ts (`enc`); its schema belongs to packages/core (`state_version`).
 */
export const replaySnapshots = sqliteTable(
  'replay_snapshots',
  {
    session_ref: integer('session_ref')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    anchor_seq: integer('anchor_seq').notNull(),
    anchor_ts_ms: integer('anchor_ts_ms').notNull(),
    event_id: text('event_id').notNull(),
    state_version: integer('state_version').notNull(),
    enc: integer('enc').$type<PayloadEncoding>().notNull(),
    state: blob('state', { mode: 'buffer' }).notNull(),
    created_ms: integer('created_ms').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.session_ref, t.anchor_seq] }),
    index('idx_replay_snapshots_anchor').on(t.session_ref, t.anchor_ts_ms, t.anchor_seq),
  ],
);

export type ReplaySnapshotRow = typeof replaySnapshots.$inferSelect;
