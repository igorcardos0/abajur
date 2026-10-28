// Persisted read positions (spool and transcripts). One small JSON file written atomically: temporary file, fsync,
// rename over the old one. A missing file means "start from the beginning"; a corrupt one is moved aside and also
// means "start from the beginning" — safe because every reader feeds an idempotent store (event_id / dedupKey), so
// reading a line twice never stores it twice (at least once + idempotent).
import fs from 'node:fs';

import { z } from 'zod';

import { toSafeJson } from '@escritorio/contracts';

/** Position of one file: byte offset just after the last line confirmed, and the file creation time seen. */
export interface FilePosition {
  readonly offset: number;
  /** `birthtimeMs` of the file when the offset was taken; a different value means another file with the same name. */
  readonly birth: number;
}

const PositionSchema = z.strictObject({
  o: z.int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  b: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER),
});
const FileSchema = z.strictObject({
  version: z.literal(1),
  files: z.record(z.string().min(1).max(4096), PositionSchema),
});

export type CheckpointLoadStatus = 'ok' | 'missing' | 'corrupt' | 'unreadable';

export interface CheckpointLoad {
  readonly positions: Map<string, FilePosition>;
  readonly status: CheckpointLoadStatus;
}

function errnoOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/** Reads the checkpoint file. Never throws. */
export function loadCheckpoints(file: string): CheckpointLoad {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return {
      positions: new Map(),
      status: errnoOf(error) === 'ENOENT' ? 'missing' : 'unreadable',
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = undefined;
  }
  const safe = raw === undefined ? null : toSafeJson(raw);
  const parsed = safe?.ok === true ? FileSchema.safeParse(safe.value) : null;
  if (parsed?.success !== true) {
    try {
      fs.renameSync(file, `${file}.corrupt`);
    } catch {
      // Keeping the corrupt file in place is harmless: the next save replaces it.
    }
    return { positions: new Map(), status: 'corrupt' };
  }
  const positions = new Map<string, FilePosition>();
  for (const [key, value] of Object.entries(parsed.data.files)) {
    positions.set(key, { offset: value.o, birth: value.b });
  }
  return { positions, status: 'ok' };
}

const RENAME_RETRIES = 5;

/**
 * Writes the positions atomically (tmp + fsync + rename). Throws on failure (disk full, permission): the caller keeps
 * its in-memory positions and tries again later; the old file stays valid.
 */
export function saveCheckpoints(file: string, positions: ReadonlyMap<string, FilePosition>): void {
  const files: Record<string, { o: number; b: number }> = Object.create(null) as Record<
    string,
    { o: number; b: number }
  >;
  for (const [key, value] of positions) files[key] = { o: value.offset, b: value.birth };
  writeFileAtomic(file, JSON.stringify({ version: 1, files }));
}

/**
 * Replaces `file` with `body` atomically: temporary file, fsync, rename over the old one (retried while Windows holds
 * the target). Throws on failure; the old file stays valid.
 */
export function writeFileAtomic(file: string, body: string): void {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, body);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (error) {
      // Windows: an antivirus or indexer holding the target briefly makes MoveFileEx fail with EPERM/EBUSY.
      const code = errnoOf(error);
      if (
        attempt >= RENAME_RETRIES ||
        (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')
      ) {
        throw error;
      }
    }
  }
}
