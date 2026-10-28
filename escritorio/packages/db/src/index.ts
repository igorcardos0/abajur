/**
 * @escritorio/db: SQLite (better-sqlite3 + Drizzle) storage of the whole history of the sessions.
 * Docs: docs/dados/{modelo,ingestao,metricas,qualidade}.md. Every function is synchronous and takes the
 * handle ({@link EscritorioDb}) as its first parameter; the app owns the path of the file.
 */
export * from './backup.ts';
export * from './client.ts';
export * from './disk.ts';
export * from './migrate.ts';
export * from './mapping.ts';
export * from './payload-codec.ts';
export * from './project-key.ts';
export * from './schema/index.ts';
export * from './ingest/index.ts';
export * from './repos/index.ts';
export * from './reprocess/index.ts';
export * from './metrics/index.ts';
export * from './quality/index.ts';

// Declared by both the schema and the repos types (same union); the schema one is the single public name.
export type { SessionOrigin, SessionStatus } from './schema/index.ts';
