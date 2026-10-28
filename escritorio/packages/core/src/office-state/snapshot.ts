/**
 * Snapshots and seek of the `office-state` (O1-BE-02a.1, RNF-05).
 * - `createSnapshot` / `restoreSnapshot`: pure JSON with a format version, for the database (`ReplaySnapshot`
 *   of the IPC contract carries it as `state` with `stateVersion` = {@link OFFICE_STATE_VERSION}).
 * - `buildSeekIndex` / `seek`: in-memory checkpoints every N events (states share structure, nothing is
 *   copied), so a seek reduces at most N events.
 */
import { AGENT_AREAS, AGENT_ROLES, VISITOR_REASONS } from '@escritorio/contracts';
import { z } from 'zod';
import type { RedactedEvent } from '../ports.ts';
import { markRedactedState } from '../redacted.ts';
import { isDedupSet } from './dedup.ts';
import { createOfficeState, reduceMany } from './reducer.ts';
import { getOwn } from './records.ts';
import {
  DEFAULT_TIMING,
  OFFICE_SNAPSHOT_FORMAT,
  OFFICE_STATE_VERSION,
  PARENT_SOURCES,
  SESSION_STATUSES,
  type OfficeOptions,
  type OfficeSnapshot,
  type OfficeState,
  type RedactedState,
  type SeekIndex,
} from './types.ts';

export const SNAPSHOT_ERROR_CODES = [
  'INVALID_SNAPSHOT',
  'UNKNOWN_FORMAT',
  'UNSUPPORTED_VERSION',
] as const;
export type SnapshotErrorCode = (typeof SNAPSHOT_ERROR_CODES)[number];

/** Thrown by {@link restoreSnapshot}. `UNSUPPORTED_VERSION` = rebuild from the events (replay "Versão antiga"). */
export class OfficeSnapshotError extends Error {
  readonly code: SnapshotErrorCode;

  constructor(code: SnapshotErrorCode, message: string) {
    super(message);
    this.name = 'OfficeSnapshotError';
    this.code = code;
  }
}

/** Default checkpoint interval of {@link buildSeekIndex}. */
export const DEFAULT_SEEK_EVERY = 500;

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Pure-JSON copy of `state` with the format version (equal to `JSON.parse(JSON.stringify(...))`). Branded
 * {@link RedactedState} (SR-129): the only producer of the type.
 */
export function createSnapshot(state: OfficeState): RedactedState {
  const snapshot: OfficeSnapshot = {
    format: OFFICE_SNAPSHOT_FORMAT,
    version: OFFICE_STATE_VERSION,
    position: state.events + state.duplicates,
    state: cloneJson(state),
  };
  // SR-129 runtime half (SEC-054): packages/db `saveSnapshot` checks `isRedactedState`.
  return markRedactedState(snapshot) as RedactedState;
}

// ---------------------------------------------------------------------------------------------------------------
// Structural validation of a restored state (a broken snapshot must fail here, not later in the reducer)

const count = z.int().nonnegative();
const ms = z.number().refine(Number.isFinite);
const msOrNull = ms.nullable();
const text = z.string();
const textOrNull = text.nullable();

const PlaceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('desk'), seat: text }),
  z.strictObject({ kind: z.literal('techlead-room'), seat: z.literal('techlead') }),
  z.strictObject({ kind: z.literal('visitor-seat'), index: count }),
  z.strictObject({ kind: z.literal('visitor-wait'), index: count }),
  z.strictObject({ kind: z.literal('visitor-overflow') }),
  z.strictObject({ kind: z.literal('deliver'), agentKey: text, seat: textOrNull }),
  z.strictObject({ kind: z.literal('door') }),
  z.strictObject({ kind: z.literal('outside') }),
  z.strictObject({ kind: z.literal('hidden') }),
]);

const IdentitySchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('team'),
    name: text,
    area: z.enum(AGENT_AREAS),
    role: z.enum(AGENT_ROLES),
    lead: textOrNull,
    label: text,
  }),
  z.strictObject({
    kind: z.literal('visitor'),
    name: textOrNull,
    reason: z.enum(VISITOR_REASONS),
    label: text,
  }),
]);

const ToolMarkSchema = z.strictObject({ ms, tool: textOrNull, target: textOrNull });

const TokensSchema = z.strictObject({
  input: count,
  output: count,
  cacheCreation: count,
  cacheRead: count,
});

const AgentSchema = z.strictObject({
  key: text,
  agentId: textOrNull,
  agentType: textOrNull,
  identity: IdentitySchema,
  internal: z.boolean(),
  mainRole: z.enum(['pending', 'techlead', 'visitor']).nullable(),
  instance: z.int().positive(),
  parent: z.strictObject({ key: textOrNull, source: z.enum(PARENT_SOURCES) }),
  spawnToolUseId: textOrNull,
  lifecycle: z.enum(['running', 'ended']),
  startMs: msOrNull,
  startSource: z.enum(['agent_start', 'session_start', 'first_event']),
  endMs: msOrNull,
  firstEventMs: ms,
  lastEventMs: ms,
  home: PlaceSchema,
  arrivedMs: msOrNull,
  relocatedMs: msOrNull,
  leavesAfterEnd: z.boolean(),
  departedMs: msOrNull,
  exit: z.strictObject({ atMs: ms, order: count }).nullable(),
  pendingTools: z.array(
    z.strictObject({
      toolUseId: textOrNull,
      tool: textOrNull,
      target: textOrNull,
      kind: z.enum(['tool', 'question']),
      startMs: ms,
    }),
  ),
  closedEarly: z.array(text),
  deniedToolUseIds: z.array(text),
  lastToolEnd: ToolMarkSchema.nullable(),
  lastError: ToolMarkSchema.nullable(),
  permission: ToolMarkSchema.nullable(),
  needsYouMs: msOrNull,
  readingPromptMs: msOrNull,
  readingMessageMs: msOrNull,
  compactingMs: msOrNull,
  idleMs: msOrNull,
  pausedMs: msOrNull,
  stoppedMs: msOrNull,
  report: z.strictObject({ eventId: text }).nullable(),
  messagesQueued: count,
  messagesDelivered: count,
  counters: z.strictObject({
    toolCalls: count,
    toolErrors: count,
    messages: count,
    tokens: TokensSchema.nullable(),
    filesWritten: z.array(text),
    filesRead: z.array(text),
  }),
});

const SessionSchema = z.strictObject({
  id: text,
  projectDir: textOrNull,
  status: z.enum(SESSION_STATUSES),
  stopRequested: z.boolean(),
  startMs: msOrNull,
  endMs: msOrNull,
  firstEventMs: ms,
  lastEventMs: ms,
  lastObservedMs: msOrNull,
  agents: z.record(z.string(), AgentSchema),
  agentOrder: z.array(text),
  visitorSeats: z.array(textOrNull),
  visitorWait: z.array(textOrNull),
  visitorOverflow: z.array(text),
  agentCalls: z.array(
    z.strictObject({
      toolUseId: text,
      callerKey: text,
      subagentType: textOrNull,
      startMs: ms,
      childKey: textOrNull,
    }),
  ),
  seen: z.custom(isDedupSet),
  events: count,
  duplicates: count,
});

const duration = z.number().nonnegative().refine(Number.isFinite);
const timingShape = Object.fromEntries(Object.keys(DEFAULT_TIMING).map((name) => [name, duration]));

const StateSchema = z.strictObject({
  version: z.literal(OFFICE_STATE_VERSION),
  options: z.strictObject({
    visitorSeats: count,
    visitorWaitSpots: count,
    timing: z.strictObject(timingShape),
  }),
  sessions: z.record(z.string(), SessionSchema),
  sessionOrder: z.array(text),
  events: count,
  duplicates: count,
});

function invalid(message: string): OfficeSnapshotError {
  return new OfficeSnapshotError('INVALID_SNAPSHOT', message);
}

/** Cross-references the schema cannot express (keys, orders, slot sizes). */
function checkReferences(state: OfficeState): void {
  const sessionIds = Object.keys(state.sessions);
  if (sessionIds.length !== state.sessionOrder.length)
    throw invalid('sessionOrder does not match sessions');
  for (const sid of state.sessionOrder) {
    const session = getOwn(state.sessions, sid);
    if (session?.id !== sid) throw invalid('session id does not match its key');
    if (session.visitorSeats.length !== state.options.visitorSeats)
      throw invalid('visitorSeats size');
    if (session.visitorWait.length !== state.options.visitorWaitSpots)
      throw invalid('visitorWait size');
    if (Object.keys(session.agents).length !== session.agentOrder.length) {
      throw invalid('agentOrder does not match agents');
    }
    for (const key of session.agentOrder) {
      if (getOwn(session.agents, key)?.key !== key)
        throw invalid('agent key does not match its key');
    }
  }
}

/**
 * Validates a snapshot (object or the result of `JSON.parse`) and returns an independent state.
 * Throws {@link OfficeSnapshotError}: `UNKNOWN_FORMAT`, `UNSUPPORTED_VERSION` (rebuild from the events) or
 * `INVALID_SNAPSHOT`.
 */
export function restoreSnapshot(snapshot: unknown): OfficeState {
  if (typeof snapshot !== 'object' || snapshot === null) throw invalid('snapshot is not an object');
  const s = snapshot as { format?: unknown; version?: unknown; state?: unknown };
  if (s.format !== OFFICE_SNAPSHOT_FORMAT) {
    throw new OfficeSnapshotError('UNKNOWN_FORMAT', 'not an office-state snapshot');
  }
  if (s.version !== OFFICE_STATE_VERSION) {
    throw new OfficeSnapshotError(
      'UNSUPPORTED_VERSION',
      'unsupported office-state snapshot version',
    );
  }
  // JSON copy first: own `__proto__` keys stay own data properties, and the result shares nothing with the input.
  let copy: unknown;
  try {
    copy = cloneJson(s.state);
  } catch {
    throw invalid('state is not JSON');
  }
  if (!StateSchema.safeParse(copy).success)
    throw invalid('state does not match the office-state schema');
  const state = copy as OfficeState;
  checkReferences(state);
  return state;
}

// ---------------------------------------------------------------------------------------------------------------
// Seek

export interface SeekIndexOptions {
  /** Checkpoint interval (events). Default {@link DEFAULT_SEEK_EVERY}. */
  readonly every?: number;
  readonly options?: OfficeOptions;
}

/** Reduces `events` once, keeping the state after every `every` events. */
export function buildSeekIndex(
  events: readonly RedactedEvent[],
  options: SeekIndexOptions = {},
): SeekIndex {
  const every = options.every ?? DEFAULT_SEEK_EVERY;
  if (!Number.isInteger(every) || every < 1)
    throw new RangeError('office-state: every must be an integer >= 1');
  let state = createOfficeState(options.options);
  const checkpoints: OfficeState[] = [state];
  // One transient batch per checkpoint interval: a checkpoint is never touched by the next batch (SEC-006).
  for (let start = 0; start < events.length; start += every) {
    state = reduceMany(state, events.slice(start, start + every));
    if (start + every <= events.length) checkpoints.push(state);
  }
  return { every, length: events.length, options: state.options, checkpoints };
}

/**
 * State after the first `position` events: equal (deep) to `reduceAll(events.slice(0, position), options)`,
 * starting from the closest checkpoint at or before `position`. `position` is clamped to `[0, events.length]`.
 * `events` must start with the events the index was built from (it may have more: live sessions grow).
 */
export function seek(
  index: SeekIndex,
  events: readonly RedactedEvent[],
  position: number,
): OfficeState {
  const target = Number.isFinite(position)
    ? Math.min(Math.max(Math.trunc(position), 0), events.length)
    : 0;
  const checkpoint = Math.max(
    0,
    Math.min(Math.floor(target / index.every), index.checkpoints.length - 1),
  );
  const state = index.checkpoints[checkpoint] ?? createOfficeState(index.options);
  return reduceMany(state, events.slice(checkpoint * index.every, target));
}
