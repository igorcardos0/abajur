// Transcript reader (spike O0-BE-01 §(h), SR-044, SR-046, SR-050). Read-only: it never writes in the Claude config
// folder. It learns the transcript paths from the ingested events (`transcript_path`, `agent_transcript_path`), follows
// only files whose real path is a regular `.jsonl` inside `<claudeConfigDir>\projects\`, and extracts ONLY the
// allowlist: token usage per model message (`assistant.message.usage`, deduplicated by `message.id`) and the parent of
// a subagent (`agent-<id>.meta.json` -> `parentAgentId`). The text of messages, tools, `api-request-blob`,
// `attachment` and every other line type is never kept: the event payload is a fresh object built from the allowlist.
import { mkdirSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  AGENT_ID_PATTERN,
  MESSAGE_ID_PATTERN,
  SESSION_ID_PATTERN,
  normalizeTranscriptLine,
  type JsonObject,
  type NormalizedEvent,
  type Unsubscribe,
} from '@escritorio/contracts';
import { REDACT_VERSION, redactNormalizedEvent } from '@escritorio/core/redact';

import { loadCheckpoints, saveCheckpoints, type FilePosition } from '../ingest/checkpoint-store.ts';
import { TailCursor, type LineUnit } from '../ingest/line-tail.ts';
import { checkFile, realPolicyFs, type PolicyFs } from './path-policy.ts';
import type { TranscriptReader, TranscriptReaderOptions } from './ports.ts';

/** SR-044: a transcript is followed up to this size; beyond it the reader stops at that file. */
export const TRANSCRIPT_MAX_BYTES = 512 * 1024 * 1024;
const LINE_MAX_BYTES = 8 * 1024 * 1024;
const META_MAX_BYTES = 64 * 1024;
const POLL_MS = 1_000;
const READ_PER_TICK_BYTES = 4 * 1024 * 1024;
const MAX_FOLLOWED = 256;
const MAX_POSITIONS = 5_000;
/** An ended session/agent file is dropped after this long without growth. */
const ENDED_IDLE_MS = 30_000;
/** A file of a session that never ended is dropped after this long without growth (it is re-added if seen again). */
const STALE_MS = 2 * 60 * 60 * 1000;
/** A subagent file is read once its meta.json exists, or after its end + this grace, or this long after first sight. */
const META_GRACE_AFTER_END_MS = 5_000;
const META_WAIT_MAX_MS = 60_000;
/** The checkpoint is written this long after the last submit (the ingestor commits within ~100 ms). */
const CHECKPOINT_DELAY_MS = 2_000;

interface Followed {
  readonly key: string;
  readonly path: string;
  readonly sessionId: string;
  /** `null` = main transcript. */
  readonly agentId: string | null;
  projectDir: string | null;
  readonly cursor: TailCursor;
  size: number;
  lastGrowthAt: number;
  readonly firstSeenAt: number;
  endedAt: number | null;
  /** `undefined` = not known yet; `null` = parent is the main thread. */
  parent: string | null | undefined;
}

export interface TranscriptReaderInternals {
  readonly fs?: PolicyFs;
  readonly pollMs?: number;
}

function stringOf(obj: unknown, key: string): string | undefined {
  if (typeof obj !== 'object' || obj === null || !Object.hasOwn(obj, key)) return undefined;
  const v = (obj as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : undefined;
}

function objectOf(obj: unknown, key: string): Record<string, unknown> | undefined {
  if (typeof obj !== 'object' || obj === null || !Object.hasOwn(obj, key)) return undefined;
  const v = (obj as Record<string, unknown>)[key];
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
}

function intOf(obj: Record<string, unknown> | undefined, key: string): number | undefined {
  if (obj === undefined || !Object.hasOwn(obj, key)) return undefined;
  const v = obj[key];
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined;
}

/**
 * Allowlist (SR-046): from an `assistant` line keep only the ids, the timestamp, the model and the four token
 * counters. Returns `null` for every other line or when a required field is missing.
 */
export function allowlistedUsageLine(raw: unknown): JsonObject | null {
  if (stringOf(raw, 'type') !== 'assistant') return null;
  const sessionId = stringOf(raw, 'sessionId');
  const message = objectOf(raw, 'message');
  const usage = objectOf(message, 'usage');
  const id = stringOf(message, 'id');
  const input = intOf(usage, 'input_tokens');
  const output = intOf(usage, 'output_tokens');
  if (sessionId === undefined || id === undefined || input === undefined || output === undefined)
    return null;
  if (!SESSION_ID_PATTERN.test(sessionId) || !MESSAGE_ID_PATTERN.test(id)) return null;
  const usageOut: JsonObject = {
    input_tokens: input,
    output_tokens: output,
    cache_creation_input_tokens: intOf(usage, 'cache_creation_input_tokens') ?? 0,
    cache_read_input_tokens: intOf(usage, 'cache_read_input_tokens') ?? 0,
  };
  const messageOut: JsonObject = { id, usage: usageOut };
  const model = stringOf(message, 'model');
  if (model !== undefined && model.length > 0 && model.length <= 128) messageOut.model = model;
  const out: JsonObject = { type: 'assistant', sessionId, message: messageOut };
  const agentId = stringOf(raw, 'agentId');
  if (agentId !== undefined && AGENT_ID_PATTERN.test(agentId)) out.agentId = agentId;
  const timestamp = stringOf(raw, 'timestamp');
  if (timestamp !== undefined && timestamp.length <= 40) out.timestamp = timestamp;
  return out;
}

export function createTranscriptReader(
  options: TranscriptReaderOptions,
  internals: TranscriptReaderInternals = {},
): TranscriptReader {
  const fsx = internals.fs ?? realPolicyFs;
  const pollMs = internals.pollMs ?? POLL_MS;
  const now = options.now ?? Date.now;
  const projectsRoot = path.win32.join(options.claudeConfigDir, 'projects');
  const checkpointFile = path.join(options.dataDir, 'transcripts', 'checkpoints.json');
  const errorListeners = new Set<(code: string) => void>();
  const followed = new Map<string, Followed>();
  /** sessionId -> main transcript path (to derive the subagent files). */
  const mainPathOf = new Map<string, string>();
  const endedSessions = new Set<string>();
  let positions = new Map<string, FilePosition>();
  let positionsDirty = false;
  let checkpointTimer: NodeJS.Timeout | null = null;
  let timer: NodeJS.Timeout | null = null;
  let running = false;
  let ticking = false;
  const warned = new Set<string>();
  const isRunning = (): boolean => running;

  function report(code: string): void {
    if (!warned.has(code)) {
      warned.add(code);
      options.warn?.(code);
    }
    for (const listener of errorListeners) {
      try {
        listener(code);
      } catch {
        // A listener failure must not stop the reader.
      }
    }
  }

  function follow(
    candidate: string,
    sessionId: string,
    agentId: string | null,
    projectDir: string | null,
  ): void {
    const key = candidate.toLowerCase();
    const existing = followed.get(key);
    if (existing !== undefined) {
      existing.projectDir ??= projectDir;
      return;
    }
    if (followed.size >= MAX_FOLLOWED) {
      report('transcript_follow_limit');
      return;
    }
    const checked = checkFile(projectsRoot, candidate, ['.jsonl'], fsx);
    if (!checked.ok) {
      // A missing file may appear later (the transcript is created lazily); everything else is refused for good.
      if (checked.reason !== 'missing') report(`transcript_path_${checked.reason}`);
      return;
    }
    const saved = positions.get(key);
    const offset = saved !== undefined && saved.offset <= checked.size ? saved.offset : 0;
    followed.set(key, {
      key,
      path: checked.path,
      sessionId,
      agentId,
      projectDir,
      cursor: new TailCursor(offset, { maxLineBytes: LINE_MAX_BYTES }),
      size: checked.size,
      lastGrowthAt: now(),
      firstSeenAt: now(),
      endedAt: endedSessions.has(sessionId) ? now() : null,
      parent: agentId === null ? null : undefined,
    });
  }

  function observe(events: readonly NormalizedEvent[]): void {
    for (const e of events) {
      const payload = e.payload;
      const main =
        typeof payload.transcript_path === 'string' ? payload.transcript_path : undefined;
      if (main !== undefined) {
        mainPathOf.set(e.session_id, main);
        follow(main, e.session_id, null, e.project_dir);
      }
      const agentId = e.kind === 'agent_start' || e.kind === 'agent_end' ? e.agent_id : undefined;
      if (agentId !== undefined) {
        let agentPath =
          typeof payload.agent_transcript_path === 'string'
            ? payload.agent_transcript_path
            : undefined;
        const mainPath = mainPathOf.get(e.session_id);
        if (agentPath === undefined && mainPath?.toLowerCase().endsWith('.jsonl') === true) {
          agentPath = path.win32.join(
            mainPath.slice(0, -'.jsonl'.length),
            'subagents',
            `agent-${agentId}.jsonl`,
          );
        }
        if (agentPath !== undefined) {
          follow(agentPath, e.session_id, agentId, e.project_dir);
          if (e.kind === 'agent_end') {
            const f = followed.get(agentPath.toLowerCase());
            if (f !== undefined) f.endedAt ??= now();
          }
        }
      }
      if (e.kind === 'session_end') {
        endedSessions.add(e.session_id);
        if (endedSessions.size > 10_000) endedSessions.clear();
        for (const f of followed.values()) if (f.sessionId === e.session_id) f.endedAt ??= now();
      }
    }
  }

  async function resolveParent(f: Followed): Promise<void> {
    if (f.parent !== undefined || f.agentId === null) return;
    const metaPath = `${f.path.slice(0, -'.jsonl'.length)}.meta.json`;
    const checked = checkFile(projectsRoot, metaPath, ['.meta.json'], fsx);
    if (!checked.ok || checked.size > META_MAX_BYTES) return;
    try {
      const raw: unknown = JSON.parse(await readFile(checked.path, 'utf8'));
      const parent = stringOf(raw, 'parentAgentId');
      // meta.json without parentAgentId: the parent is the main thread (spike §(h)).
      f.parent = parent !== undefined && AGENT_ID_PATTERN.test(parent) ? parent : null;
    } catch {
      // Being written: retried at the next tick.
    }
  }

  function readyToRead(f: Followed, t: number): boolean {
    if (f.agentId === null || f.parent !== undefined) return true;
    if (f.endedAt !== null && t - f.endedAt >= META_GRACE_AFTER_END_MS) return true;
    return t - f.firstSeenAt >= META_WAIT_MAX_MS;
  }

  function toEvents(f: Followed, units: readonly LineUnit[]): NormalizedEvent[] {
    const out: NormalizedEvent[] = [];
    for (const unit of units) {
      if (unit.text === null) {
        report('transcript_line_too_big');
        continue;
      }
      // Cheap filter before parsing: only `assistant` lines can carry usage.
      if (!unit.text.includes('"type":"assistant"')) continue;
      let raw: unknown;
      try {
        raw = JSON.parse(unit.text);
      } catch {
        report('transcript_line_invalid');
        continue;
      }
      const line = allowlistedUsageLine(raw);
      if (line === null) continue;
      if (line.sessionId !== f.sessionId) {
        report('transcript_session_mismatch');
        continue;
      }
      // The identity of the file wins over what the line claims.
      if (f.agentId === null) delete line.agentId;
      else line.agentId = f.agentId;
      const result = normalizeTranscriptLine(line, {
        ts: new Date(now()).toISOString(),
        redact_version: REDACT_VERSION,
        project_dir: f.projectDir,
        ...(typeof f.parent === 'string' ? { parent_agent_id: f.parent } : {}),
      });
      if (!result.ok) {
        report(`transcript_${result.code.toLowerCase()}`);
        continue;
      }
      for (const event of result.events) {
        if (event.message_id === undefined) continue;
        out.push(redactNormalizedEvent(event));
      }
    }
    return out;
  }

  async function readFollowed(f: Followed, t: number): Promise<number> {
    const checked = checkFile(projectsRoot, f.path, ['.jsonl'], fsx);
    if (!checked.ok) {
      if (checked.reason !== 'missing') report(`transcript_path_${checked.reason}`);
      followed.delete(f.key);
      return 0;
    }
    if (checked.size < f.cursor.readPosition) {
      f.cursor.reset(0);
    }
    if (checked.size !== f.size) f.lastGrowthAt = t;
    f.size = checked.size;
    if (f.cursor.offset >= TRANSCRIPT_MAX_BYTES) {
      report('transcript_too_big');
      return 0;
    }
    await resolveParent(f);
    if (!readyToRead(f, t)) return 0;
    const limit = Math.min(f.size, TRANSCRIPT_MAX_BYTES);
    const position = f.cursor.readPosition;
    if (position >= limit) return 0;
    const length = Math.min(READ_PER_TICK_BYTES, limit - position);
    const buffer = Buffer.alloc(length);
    const handle = await open(checked.path, 'r');
    let read: number;
    try {
      read = (await handle.read(buffer, 0, length, position)).bytesRead;
    } finally {
      await handle.close();
    }
    if (read <= 0) return 0;
    const units: LineUnit[] = [];
    f.cursor.feed(buffer.subarray(0, read), units, Number.MAX_SAFE_INTEGER);
    const events = toEvents(f, units);
    if (events.length > 0) options.submit(events, 'transcript');
    if (units.length > 0) {
      positions.set(f.key, { offset: f.cursor.offset, birth: 0 });
      positionsDirty = true;
      scheduleCheckpoint();
    }
    return read;
  }

  function scheduleCheckpoint(): void {
    if (checkpointTimer !== null) return;
    checkpointTimer = setTimeout(() => {
      checkpointTimer = null;
      persist();
    }, CHECKPOINT_DELAY_MS);
    checkpointTimer.unref();
  }

  function persist(): void {
    if (!positionsDirty) return;
    if (positions.size > MAX_POSITIONS) {
      positions = new Map([...positions].slice(-MAX_POSITIONS));
    }
    try {
      saveCheckpoints(checkpointFile, positions);
      positionsDirty = false;
    } catch {
      report('transcript_checkpoint_write_failed');
    }
  }

  async function tick(): Promise<void> {
    if (!running || ticking) return;
    ticking = true;
    try {
      const t = now();
      for (const f of [...followed.values()]) {
        if (!isRunning()) break;
        try {
          const read = await readFollowed(f, t);
          if (read > 0) continue;
        } catch {
          report('transcript_read_failed');
        }
        const idle = t - f.lastGrowthAt;
        const drained = f.cursor.readPosition >= f.size;
        if ((f.endedAt !== null && idle >= ENDED_IDLE_MS && drained) || idle >= STALE_MS)
          followed.delete(f.key);
      }
    } finally {
      ticking = false;
    }
  }

  function loop(): void {
    timer = setTimeout(() => {
      void tick().finally(() => {
        if (running) loop();
      });
    }, pollMs);
    timer.unref();
  }

  return {
    observe(events) {
      try {
        observe(events);
      } catch {
        report('transcript_observe_failed');
      }
    },
    start() {
      if (running) return Promise.resolve();
      running = true;
      try {
        mkdirSync(path.dirname(checkpointFile), { recursive: true });
      } catch {
        report('transcript_checkpoint_dir_failed');
      }
      const loaded = loadCheckpoints(checkpointFile);
      positions = loaded.positions;
      if (loaded.status === 'corrupt') report('transcript_checkpoint_corrupt');
      loop();
      return Promise.resolve();
    },
    async stop() {
      running = false;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      while (ticking) await new Promise((resolve) => setTimeout(resolve, 10));
      if (checkpointTimer !== null) clearTimeout(checkpointTimer);
      checkpointTimer = null;
      persist();
    },
    onError(listener) {
      errorListeners.add(listener);
      return (() => {
        errorListeners.delete(listener);
      }) satisfies Unsubscribe;
    },
  };
}
