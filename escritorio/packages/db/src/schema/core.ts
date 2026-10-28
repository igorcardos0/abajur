import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';

/*
 * Drizzle mirror of migrations/0001_init (docs/dados/modelo.md). The DDL in `up.sql` is the source of truth:
 * it carries STRICT / WITHOUT ROWID and every CHECK, none of which drizzle-orm 0.45 can express. The test
 * schema.test.ts proves that tables, columns, types, NOT NULL, defaults, primary keys, unique keys, foreign keys
 * and indexes below match the migrated database. Property names equal the column names (snake_case), so a row
 * read with raw SQL has the same shape as a row read through Drizzle.
 */

export const SESSION_ORIGINS = ['external', 'hosted'] as const;
export type SessionOrigin = (typeof SESSION_ORIGINS)[number];

export const SESSION_STATUSES = [
  'active',
  'idle',
  'waiting_user',
  'stopping',
  'stopped',
  'ended',
] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const AGG_STATES = ['fresh', 'dirty'] as const;
export type AggState = (typeof AGG_STATES)[number];

/** 0/1 flag stored in an INTEGER column (guarded by a CHECK in the DDL). */
export type Flag = 0 | 1;

export const redactVersions = sqliteTable('redact_versions', {
  id: integer('id').primaryKey(),
  version: text('version').notNull().unique(),
});

export const projects = sqliteTable('projects', {
  id: integer('id').primaryKey(),
  /** UUIDv7 exposed by the IPC. */
  project_id: text('project_id').notNull().unique(),
  /** Normalized directory ({@link projectKey}); '' = session without a folder. */
  dir_key: text('dir_key').notNull().unique(),
  /** Directory as it came in the first event; NULL exactly when `dir_key` is ''. */
  dir: text('dir'),
  name: text('name').notNull(),
  created_ms: integer('created_ms').notNull(),
  last_event_ms: integer('last_event_ms').notNull(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: integer('id').primaryKey(),
    /** Public id (Claude Code `session_id`). */
    session_id: text('session_id').notNull().unique(),
    project_ref: integer('project_ref')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    origin: text('origin', { enum: SESSION_ORIGINS }).notNull(),
    status: text('status', { enum: SESSION_STATUSES }).notNull(),
    needs_attention: integer('needs_attention').$type<Flag>().notNull().default(0),
    title: text('title'),
    first_prompt: text('first_prompt'),
    started_ms: integer('started_ms').notNull(),
    last_event_ms: integer('last_event_ms').notNull(),
    event_count: integer('event_count').notNull().default(0),
    agg_state: text('agg_state', { enum: AGG_STATES }).notNull().default('dirty'),
    created_ms: integer('created_ms').notNull(),
    /** `ts` of the last status set by a trusted source (sdk, app); NULL = never (0003). */
    status_ms: integer('status_ms'),
  },
  (t) => [
    index('idx_sessions_project_last').on(t.project_ref, sql`${t.last_event_ms} DESC`),
    index('idx_sessions_last').on(sql`${t.last_event_ms} DESC`),
  ],
);

export const agents = sqliteTable(
  'agents',
  {
    id: integer('id').primaryKey(),
    session_ref: integer('session_ref')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    /** '' = main thread of the session. */
    agent_id: text('agent_id').notNull(),
    agent_type: text('agent_type'),
    first_ms: integer('first_ms').notNull(),
    last_ms: integer('last_ms').notNull(),
  },
  (t) => [unique('uq_agents_session_agent').on(t.session_ref, t.agent_id)],
);

export type RedactVersionRow = typeof redactVersions.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type AgentRow = typeof agents.$inferSelect;
