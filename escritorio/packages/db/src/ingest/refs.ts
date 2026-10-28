import { decodePayload } from '../payload-codec.ts';
import { projectKey, projectName } from '../project-key.ts';
import type { HandleState } from './state.ts';

/*
 * Resolution (find or create) of the rows an event hangs from: project, session, agent, redact version. Shared by
 * ingestBatch and by registerSession (the app creates a hosted session before its first event).
 * All functions must run inside the caller's write transaction.
 */

/** Longest `sessions.first_prompt` (ck_sessions_first_prompt). */
export const FIRST_PROMPT_MAX_CHARS = 200;

/** `redact_versions.id` of a version string, creating the row on first sight. */
export function resolveRedact(state: HandleState, version: string): number {
  const cached = state.redact.get(version);
  if (cached !== undefined) return cached;
  state.stmts.insRedact.run(version);
  const id = state.stmts.selRedact.get(version) as number;
  state.redact.set(version, id);
  return id;
}

export interface ProjectResolution {
  readonly id: number;
  readonly created: boolean;
}

/**
 * The project of a directory (by `projectKey`). The spelling of the first event that creates the project is kept in
 * `projects.dir`; later spellings of the same folder resolve to it.
 */
export function resolveProject(
  state: HandleState,
  dir: string | null,
  firstEventMs: number,
  createdMs: number,
  newId: () => string,
): ProjectResolution {
  const key = projectKey(dir);
  const cached = state.projects.get(key);
  if (cached !== undefined) return { id: cached, created: false };
  const found = state.stmts.selProject.get(key) as number | undefined;
  if (found !== undefined) {
    state.projects.set(key, found);
    return { id: found, created: false };
  }
  const stored = key === '' ? null : dir;
  const result = state.stmts.insProject.run(
    newId(),
    key,
    stored,
    projectName(dir),
    createdMs,
    firstEventMs,
  );
  const id = Number(result.lastInsertRowid);
  state.projects.set(key, id);
  return { id, created: true };
}

/** `agents.id` of `(session, agent_id)`; `fresh` when this call created the row. */
export function resolveAgent(
  state: HandleState,
  sessionRef: number,
  agentId: string,
  agentType: string | null,
  ts: number,
): { id: number; fresh: boolean } {
  let byAgent = state.agents.get(sessionRef);
  if (byAgent === undefined) {
    byAgent = new Map();
    state.agents.set(sessionRef, byAgent);
  }
  const cached = byAgent.get(agentId);
  if (cached !== undefined) return { id: cached, fresh: false };
  const found = state.stmts.selAgent.get(sessionRef, agentId) as number | undefined;
  if (found !== undefined) {
    byAgent.set(agentId, found);
    return { id: found, fresh: false };
  }
  const result = state.stmts.insAgent.run(sessionRef, agentId, agentType, ts, ts);
  const id = Number(result.lastInsertRowid);
  byAgent.set(agentId, id);
  return { id, fresh: true };
}

/** Removes an agent created by an event that turned out to be a duplicate (nothing references it yet). */
export function forgetAgent(
  state: HandleState,
  sessionRef: number,
  agentId: string,
  id: number,
): void {
  state.stmts.delAgent.run(id);
  state.agents.get(sessionRef)?.delete(agentId);
}

/** First `max` characters (Unicode code points) of `text`, never splitting a surrogate pair. */
export function truncateChars(text: string, max: number): string {
  if (text.length <= max) return text;
  let count = 0;
  let end = 0;
  for (const char of text) {
    if (count === max) break;
    count += 1;
    end += char.length;
  }
  return text.slice(0, end);
}

/**
 * Text usable as `first_prompt` out of a prompt payload: `payload.prompt` when it is a string with something other
 * than whitespace, cut to {@link FIRST_PROMPT_MAX_CHARS}. Anything else (absent, not a string, blank) is skipped.
 */
export function promptTextOf(payload: Readonly<Record<string, unknown>>): string | null {
  const prompt = payload.prompt;
  if (typeof prompt !== 'string' || prompt.trim() === '') return null;
  return truncateChars(prompt, FIRST_PROMPT_MAX_CHARS);
}

/**
 * Recomputes `sessions.first_prompt` from the stored events: the earliest (`ts_ms`, `seq`) main-thread `prompt`
 * with usable text. Stops at the first usable one, so it reads a handful of rows in practice. Returns the text it
 * stored. When the session has no usable prompt the column is left alone, or set to NULL if `authoritative`
 * (reprocessing: old text must not outlive the events it came from).
 */
export function recomputeFirstPrompt(
  state: HandleState,
  sessionRef: number,
  authoritative = false,
): string | null {
  let found: string | null = null;
  // The loop ends (and closes the iterator) before the UPDATE: one statement at a time on the connection.
  for (const row of state.stmts.mainPrompts.iterate(sessionRef) as IterableIterator<{
    enc: number;
    data: Buffer;
  }>) {
    found = promptTextOf(decodePayload(row.enc, row.data));
    if (found !== null) break;
  }
  if (found !== null || authoritative) state.stmts.setFirstPrompt.run(found, sessionRef);
  return found;
}
