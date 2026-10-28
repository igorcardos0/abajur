// Persisted follow set of the transcript reader (QA-240). The reader learns a transcript path only from events the
// ingestor stores for the FIRST time (duplicates are never re-broadcast), so after a restart a file whose hook events
// were all stored in a previous run is never announced again: whatever the reader had not read of it before the app
// closed was lost for good (F1-B2: two subagents started and ended before the restart, 51 `usage` events). The set of
// followed files is therefore written next to the checkpoints and followed again at start.
//
// One small JSON file written atomically (writeFileAtomic). It holds the identity the reader needs to rebuild a file's
// state: path, session, agent, project folder and whether its session/agent ended. Every entry is validated on load
// and the path goes through the same policy as a path from an event (SR-044) before anything is read; a corrupt file
// is moved aside and means "nothing to resume" (the next events announce the live files again).
import fs from 'node:fs';

import { z } from 'zod';

import { AGENT_ID_PATTERN, SESSION_ID_PATTERN, toSafeJson } from '@escritorio/contracts';

import { writeFileAtomic } from '../ingest/checkpoint-store.ts';

/** One followed transcript, as the reader needs it to follow the file again. */
export interface FollowedEntry {
  readonly path: string;
  readonly sessionId: string;
  /** `null` = main transcript of the session. */
  readonly agentId: string | null;
  readonly projectDir: string | null;
  /** The session (main file) or the agent (subagent file) had ended when the entry was written. */
  readonly ended: boolean;
}

/** Entries kept at most (the reader follows at most this many files at a time). */
export const MAX_FOLLOWED_ENTRIES = 256;

const EntrySchema = z.strictObject({
  p: z.string().min(1).max(4096),
  s: z.string().regex(SESSION_ID_PATTERN),
  a: z.string().regex(AGENT_ID_PATTERN).nullable(),
  d: z.string().min(1).max(4096).nullable(),
  e: z.boolean(),
});
const FileSchema = z.strictObject({
  version: z.literal(1),
  files: z.array(EntrySchema).max(MAX_FOLLOWED_ENTRIES),
});

export type FollowedLoadStatus = 'ok' | 'missing' | 'corrupt' | 'unreadable';

export interface FollowedLoad {
  readonly entries: readonly FollowedEntry[];
  readonly status: FollowedLoadStatus;
}

function errnoOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/** Reads the follow set. Never throws. */
export function loadFollowed(file: string): FollowedLoad {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return { entries: [], status: errnoOf(error) === 'ENOENT' ? 'missing' : 'unreadable' };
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
    return { entries: [], status: 'corrupt' };
  }
  return {
    entries: parsed.data.files.map((f) => ({
      path: f.p,
      sessionId: f.s,
      agentId: f.a,
      projectDir: f.d,
      ended: f.e,
    })),
    status: 'ok',
  };
}

/** Writes the follow set atomically. Throws on failure (the caller tries again later; the old file stays valid). */
export function saveFollowed(file: string, entries: readonly FollowedEntry[]): void {
  const files = entries.slice(-MAX_FOLLOWED_ENTRIES).map((entry) => ({
    p: entry.path,
    s: entry.sessionId,
    a: entry.agentId,
    d: entry.projectDir,
    e: entry.ended,
  }));
  writeFileAtomic(file, JSON.stringify({ version: 1, files }));
}
