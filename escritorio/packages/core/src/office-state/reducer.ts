/**
 * `office-state` reducer (O1-BE-02a.1): normalized, redacted events → state of every session and agent.
 *
 * Pure and deterministic: no clock, no randomness, no I/O, no locale ordering, no Map/Set iteration. The input
 * state is never mutated (each event copies only the session, the agents and the arrays it touches). No event
 * that is valid by the schema throws. Rules are documented in README.md (contract for the lead-frontend).
 */
import { dedupKey, resolveAgent, type ResolvedAgent } from '@escritorio/contracts';
import type { RedactedEvent } from '../ports.ts';
import { dedupAdd, dedupHas, emptyDedupSet } from './dedup.ts';
import { verifiedEvent } from '../redacted.ts';
import { getOwn, setOwn } from './records.ts';
import {
  addDistinct,
  appended,
  batchMemo,
  hasDistinct,
  inBatch,
  peekMemo,
  runBatch,
  withKey,
  writableRecord,
} from './transient.ts';
import { exitGroup, ownDeparture } from './timeline.ts';
import {
  DEFAULT_TIMING,
  MAIN_AGENT_KEY,
  OFFICE_STATE_VERSION,
  type AgentCall,
  type AgentCounters,
  type AgentState,
  type OfficeOptions,
  type OfficeState,
  type OfficeTiming,
  type ParentLink,
  type ParentSource,
  type PendingTool,
  type Place,
  type ResolvedOfficeOptions,
  type SessionState,
  type ToolMark,
} from './types.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type UserActionEvent = Extract<RedactedEvent, { kind: 'user_action' }>;

const DOOR: Place = { kind: 'door' };
const HIDDEN: Place = { kind: 'hidden' };
const TECHLEAD_ROOM: Place = { kind: 'techlead-room', seat: 'techlead' };
const UNKNOWN_PARENT: ParentLink = { key: null, source: 'unknown' };

const PARENT_RANK: Readonly<Record<ParentSource, number>> = {
  event: 4,
  spawned: 3,
  inferred: 2,
  catalog: 1,
  unknown: 0,
};

const WRITE_TOOLS: readonly string[] = ['Write', 'Edit', 'NotebookEdit', 'MultiEdit'];
const READ_TOOLS: readonly string[] = ['Read'];
const AGENT_TOOLS: readonly string[] = ['Agent', 'Task'];

const EMPTY_COUNTERS: AgentCounters = {
  toolCalls: 0,
  toolErrors: 0,
  messages: 0,
  tokens: null,
  filesWritten: [],
  filesRead: [],
};

const TECHLEAD_PROMPT = /^\/techlead(?:\s|$)/;

// ---------------------------------------------------------------------------------------------------------------
// Options and creation

function checkCount(name: string, value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 1000) {
    throw new RangeError(`office-state: ${name} must be an integer between 0 and 1000`);
  }
  return value;
}

/** Fills the defaults and validates the options (programmer input: invalid values throw `RangeError`). */
export function resolveOfficeOptions(options: OfficeOptions = {}): ResolvedOfficeOptions {
  const timing: Record<string, number> = { ...DEFAULT_TIMING, ...options.timing };
  for (const name of Object.keys(DEFAULT_TIMING)) {
    const value = timing[name];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new RangeError(`office-state: timing.${name} must be a finite number >= 0`);
    }
  }
  const resolvedTiming = Object.fromEntries(
    Object.keys(DEFAULT_TIMING).map((name) => [name, timing[name]]),
  ) as unknown as OfficeTiming;
  return {
    visitorSeats: checkCount('visitorSeats', options.visitorSeats ?? 6),
    visitorWaitSpots: checkCount('visitorWaitSpots', options.visitorWaitSpots ?? 6),
    timing: resolvedTiming,
  };
}

/** Empty state. */
export function createOfficeState(options?: OfficeOptions): OfficeState {
  return {
    version: OFFICE_STATE_VERSION,
    options: resolveOfficeOptions(options),
    sessions: {},
    sessionOrder: [],
    events: 0,
    duplicates: 0,
  };
}

function createSession(
  id: string,
  projectDir: string | null,
  ms: number,
  options: ResolvedOfficeOptions,
): SessionState {
  return {
    id,
    projectDir,
    status: 'active',
    stopRequested: false,
    startMs: null,
    endMs: null,
    firstEventMs: ms,
    lastEventMs: ms,
    lastObservedMs: null,
    agents: {},
    agentOrder: [],
    visitorSeats: new Array<string | null>(options.visitorSeats).fill(null),
    visitorWait: new Array<string | null>(options.visitorWaitSpots).fill(null),
    visitorOverflow: [],
    agentCalls: [],
    seen: emptyDedupSet(),
    events: 0,
    duplicates: 0,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Draft: copy-on-write view of one session while one event is applied

interface Draft {
  readonly s: Mutable<SessionState>;
  agents: Record<string, AgentState> | null;
  readonly opts: ResolvedOfficeOptions;
  readonly ms: number;
}

function agentOf(d: Draft, key: string): AgentState | undefined {
  return getOwn(d.agents ?? d.s.agents, key);
}

/**
 * Batch-local index of a session's agents (SEC-006), keyed by its `agentOrder` array: team agents by catalog name in
 * arrival order, and the running agents waiting for a permission. Built lazily from the draft, then kept in sync by
 * `put`, so instance numbering, supersede, the catalog parent and the permission alert look only at the agents that
 * matter instead of scanning every agent of the session on every event.
 */
interface AgentIndex {
  readonly byName: Map<string, string[]>;
  readonly order: Map<string, number>;
  readonly waiting: Set<string>;
  /** Running team agents: name → instance → how many. */
  readonly running: Map<string, Instances>;
  /** Ended first instances still at their desk (what `supersede` sends away): name → keys. */
  readonly seated: Map<string, Set<string>>;
}

function isSeated(agent: AgentState): boolean {
  return (
    agent.instance === 1 &&
    agent.lifecycle === 'ended' &&
    agent.departedMs === null &&
    agent.exit === null &&
    !agent.leavesAfterEnd
  );
}

function trackSeated(index: AgentIndex, agent: AgentState, present: boolean): void {
  const name = teamName(agent);
  if (name === null) return;
  let keys = index.seated.get(name);
  if (present && isSeated(agent)) {
    if (keys === undefined) {
      keys = new Set();
      index.seated.set(name, keys);
    }
    keys.add(agent.key);
  } else keys?.delete(agent.key);
}

/**
 * Instance numbers of the running agents of one name: how many hold each number, the next never-used number and a
 * min-heap (lazy deletion) of the numbers below it that became free, so the smallest free one is O(log k).
 */
interface Instances {
  readonly counts: Map<number, number>;
  top: number;
  readonly free: number[];
}

function heapPush(heap: number[], value: number): void {
  heap.push(value);
  let i = heap.length - 1;
  while (i > 0) {
    const parent = (i - 1) >>> 1;
    const up = heap[parent] ?? 0;
    if (up <= value) break;
    heap[i] = up;
    i = parent;
  }
  heap[i] = value;
}

function heapPop(heap: number[]): void {
  const last = heap.pop();
  if (last === undefined || heap.length === 0) return;
  let i = 0;
  for (;;) {
    const left = 2 * i + 1;
    if (left >= heap.length) break;
    const right = left + 1;
    const child = right < heap.length && (heap[right] ?? 0) < (heap[left] ?? 0) ? right : left;
    const value = heap[child] ?? 0;
    if (value >= last) break;
    heap[i] = value;
    i = child;
  }
  heap[i] = last;
}

/** Smallest number not held by any running agent of the name (after dropping stale heap entries). */
function smallestFree(slot: Instances | undefined): number {
  if (slot === undefined) return 1;
  for (;;) {
    const head = slot.free[0];
    if (head === undefined) return slot.top;
    if ((slot.counts.get(head) ?? 0) === 0) return head;
    heapPop(slot.free);
  }
}

function countRunning(index: AgentIndex, agent: AgentState, delta: number): void {
  const name = teamName(agent);
  if (name === null || !isRunning(agent)) return;
  let slot = index.running.get(name);
  if (slot === undefined) {
    slot = { counts: new Map(), top: 1, free: [] };
    index.running.set(name, slot);
  }
  const instance = agent.instance;
  const next = (slot.counts.get(instance) ?? 0) + delta;
  if (next > 0) slot.counts.set(instance, next);
  else slot.counts.delete(instance);
  if (delta > 0 && instance >= slot.top) {
    // Numbers jumped over (an instance restored from elsewhere) are free.
    for (let i = slot.top; i < instance; i += 1) heapPush(slot.free, i);
    slot.top = instance + 1;
  }
  if (next <= 0 && instance < slot.top) heapPush(slot.free, instance);
}

function isWaiting(agent: AgentState): boolean {
  return isRunning(agent) && agent.permission !== null;
}

function buildIndex(d: Draft): AgentIndex {
  const index: AgentIndex = {
    byName: new Map(),
    order: new Map(),
    waiting: new Set(),
    running: new Map(),
    seated: new Map(),
  };
  d.s.agentOrder.forEach((key, position) => {
    index.order.set(key, position);
    const agent = agentOf(d, key);
    if (agent === undefined) return;
    const name = teamName(agent);
    if (name !== null) {
      const list = index.byName.get(name);
      if (list === undefined) index.byName.set(name, [key]);
      else list.push(key);
    }
    if (isWaiting(agent)) index.waiting.add(key);
    countRunning(index, agent, 1);
    trackSeated(index, agent, true);
  });
  return index;
}

function indexOf(d: Draft): AgentIndex {
  return batchMemo(d.s.agentOrder, () => buildIndex(d));
}

/** Keys of the team agents named `name`, in arrival order (live list: copy before calling `put` in a loop). */
function sameName(d: Draft, name: string): readonly string[] {
  return indexOf(d).byName.get(name) ?? [];
}

function insertInOrder(index: AgentIndex, list: string[], key: string, position: number): void {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const other = list[mid];
    if (other !== undefined && (index.order.get(other) ?? 0) < position) lo = mid + 1;
    else hi = mid;
  }
  list.splice(lo, 0, key);
}

function reindex(index: AgentIndex, old: AgentState | undefined, agent: AgentState): void {
  const key = agent.key;
  let position = index.order.get(key);
  if (position === undefined) {
    position = index.order.size;
    index.order.set(key, position);
  }
  const before = old === undefined ? null : teamName(old);
  const after = teamName(agent);
  if (before !== after) {
    const previous = before === null ? undefined : index.byName.get(before);
    const at = previous?.indexOf(key) ?? -1;
    if (previous !== undefined && at >= 0) previous.splice(at, 1);
    if (after !== null) {
      let list = index.byName.get(after);
      if (list === undefined) {
        list = [];
        index.byName.set(after, list);
      }
      insertInOrder(index, list, key, position);
    }
  }
  if (isWaiting(agent)) index.waiting.add(key);
  else index.waiting.delete(key);
  if (old !== undefined) {
    countRunning(index, old, -1);
    trackSeated(index, old, false);
  }
  countRunning(index, agent, 1);
  trackSeated(index, agent, true);
}

function put(d: Draft, agent: AgentState): void {
  d.agents ??= writableRecord(d.s.agents);
  const old = getOwn(d.agents, agent.key);
  setOwn(d.agents, agent.key, agent);
  const index = peekMemo(d.s.agentOrder) as AgentIndex | undefined;
  if (index !== undefined) reindex(index, old, agent);
}

function agentsInOrder(d: Draft): AgentState[] {
  const out: AgentState[] = [];
  for (const key of d.s.agentOrder) {
    const agent = agentOf(d, key);
    if (agent !== undefined) out.push(agent);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Payload helpers (the payload is redacted, tolerant JSON: read defensively, never copy text into the state)

function payloadValue(e: RedactedEvent, field: string): unknown {
  return getOwn(e.payload, field);
}

function payloadString(e: RedactedEvent, field: string): string | null {
  const value = payloadValue(e, field);
  return typeof value === 'string' ? value : null;
}

function isTechleadPrompt(e: RedactedEvent): boolean {
  const prompt = payloadString(e, 'prompt');
  return prompt !== null && TECHLEAD_PROMPT.test(prompt.trimStart());
}

function hasReport(e: RedactedEvent): boolean {
  const message = payloadString(e, 'last_assistant_message');
  return message !== null && message.trim().length > 0;
}

function toolResponseStatus(e: RedactedEvent): string | null {
  const response = payloadValue(e, 'tool_response');
  if (typeof response !== 'object' || response === null || Array.isArray(response)) return null;
  const status = getOwn(response as Record<string, unknown>, 'status');
  return typeof status === 'string' ? status : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Identity, instances and places

function identityOf(agentType: string | null): ResolvedAgent {
  if (agentType === null)
    return { kind: 'visitor', name: null, reason: 'unknown', label: 'Visitante' };
  return resolveAgent(agentType);
}

function teamName(agent: AgentState): string | null {
  return agent.identity.kind === 'team' ? agent.identity.name : null;
}

/** Between its start and its end, and still in the office (not replaced, no C18 exit scheduled). */
function isRunning(agent: AgentState): boolean {
  return agent.lifecycle === 'running' && agent.departedMs === null && agent.exit === null;
}

/** Smallest instance number not used by a running agent with the same catalog name. */
function nextInstance(d: Draft, name: string, selfKey: string): number {
  const slot = indexOf(d).running.get(name);
  const free = smallestFree(slot);
  // The agent being placed does not hold its own number: it is free when nobody else holds it.
  const self = agentOf(d, selfKey);
  if (self !== undefined && isRunning(self) && teamName(self) === name && self.instance < free) {
    if ((slot?.counts.get(self.instance) ?? 0) <= 1) return self.instance;
  }
  return free;
}

/** A new first instance takes the desk: an earlier run of the same agent, idle there, leaves the scene. */
function supersede(d: Draft, name: string, selfKey: string): void {
  for (const key of [...(indexOf(d).seated.get(name) ?? [])]) {
    const other = agentOf(d, key);
    if (other !== undefined && other.key !== selfKey && isSeated(other)) {
      put(d, { ...other, departedMs: d.ms });
    }
  }
}

function isVisitorPlace(place: Place): boolean {
  return (
    place.kind === 'visitor-seat' ||
    place.kind === 'visitor-wait' ||
    place.kind === 'visitor-overflow'
  );
}

function allocVisitor(d: Draft, key: string): Place {
  const seat = d.s.visitorSeats.indexOf(null);
  if (seat >= 0) {
    const seats = [...d.s.visitorSeats];
    seats[seat] = key;
    d.s.visitorSeats = seats;
    return { kind: 'visitor-seat', index: seat };
  }
  const spot = d.s.visitorWait.indexOf(null);
  if (spot >= 0) {
    const wait = [...d.s.visitorWait];
    wait[spot] = key;
    d.s.visitorWait = wait;
    return { kind: 'visitor-wait', index: spot };
  }
  d.s.visitorOverflow = appended(d.s.visitorOverflow, key);
  return { kind: 'visitor-overflow' };
}

/** Frees the visitor slot of `key` and promotes the next ones (waiting → seat, "+N" → waiting). */
function releaseVisitor(d: Draft, key: string): void {
  const seats = [...d.s.visitorSeats];
  const wait = [...d.s.visitorWait];
  let overflow = d.s.visitorOverflow.filter((k) => k !== key);
  const moves: [string, Place][] = [];
  let freeSeat = seats.indexOf(key);
  let freeSpot = -1;
  if (freeSeat >= 0) seats[freeSeat] = null;
  else {
    freeSpot = wait.indexOf(key);
    if (freeSpot >= 0) wait[freeSpot] = null;
  }
  if (freeSeat >= 0) {
    for (let i = 0; i < wait.length && freeSeat >= 0; i += 1) {
      const waiting = wait[i];
      if (typeof waiting === 'string') {
        seats[freeSeat] = waiting;
        wait[i] = null;
        moves.push([waiting, { kind: 'visitor-seat', index: freeSeat }]);
        freeSeat = -1;
        freeSpot = i;
      }
    }
    const next = overflow[0];
    if (freeSeat >= 0 && next !== undefined) {
      seats[freeSeat] = next;
      overflow = overflow.slice(1);
      moves.push([next, { kind: 'visitor-seat', index: freeSeat }]);
    }
  }
  const next = overflow[0];
  if (freeSpot >= 0 && next !== undefined) {
    wait[freeSpot] = next;
    overflow = overflow.slice(1);
    moves.push([next, { kind: 'visitor-wait', index: freeSpot }]);
  }
  d.s.visitorSeats = seats;
  d.s.visitorWait = wait;
  d.s.visitorOverflow = overflow;
  for (const [movedKey, home] of moves) {
    const moved = agentOf(d, movedKey);
    if (moved !== undefined) put(d, { ...moved, home, relocatedMs: d.ms });
  }
}

/** Instance and home of a non-main agent from its identity (C2–C4, §8). */
function place(d: Draft, agent: AgentState): AgentState {
  if (agent.internal) return { ...agent, instance: 1, home: HIDDEN };
  const name = teamName(agent);
  if (name !== null) {
    const instance = nextInstance(d, name, agent.key);
    if (instance === 1) {
      supersede(d, name, agent.key);
      const home: Place = name === 'techlead' ? TECHLEAD_ROOM : { kind: 'desk', seat: name };
      return { ...agent, instance, home };
    }
    return { ...agent, instance, home: allocVisitor(d, agent.key) };
  }
  return { ...agent, instance: 1, home: allocVisitor(d, agent.key) };
}

function createAgent(d: Draft, key: string, agentType: string | null): AgentState {
  const isMain = key === MAIN_AGENT_KEY;
  const type = isMain ? null : agentType;
  const agent: AgentState = {
    key,
    agentId: isMain ? null : key,
    agentType: type,
    identity: isMain ? resolveAgent(undefined) : identityOf(type),
    internal: type === '',
    mainRole: isMain ? 'pending' : null,
    instance: 1,
    parent: UNKNOWN_PARENT,
    spawnToolUseId: null,
    lifecycle: 'running',
    startMs: null,
    startSource: 'first_event',
    endMs: null,
    firstEventMs: d.ms,
    lastEventMs: d.ms,
    home: isMain ? DOOR : HIDDEN,
    arrivedMs: null,
    relocatedMs: null,
    leavesAfterEnd: false,
    departedMs: null,
    exit: null,
    pendingTools: [],
    closedEarly: [],
    deniedToolUseIds: [],
    lastToolEnd: null,
    lastError: null,
    permission: null,
    needsYouMs: null,
    readingPromptMs: null,
    readingMessageMs: null,
    compactingMs: null,
    idleMs: null,
    pausedMs: null,
    stoppedMs: null,
    report: null,
    messagesQueued: 0,
    messagesDelivered: 0,
    counters: EMPTY_COUNTERS,
  };
  d.s.agentOrder = appended(d.s.agentOrder, key);
  const placed = isMain ? agent : place(d, agent);
  put(d, placed);
  return placed;
}

/** The first `agent_type` seen for an agent created without it (e.g. by a `usage`) fixes its identity. */
function learnType(d: Draft, agent: AgentState, agentType: string | undefined): AgentState {
  if (agent.mainRole !== null || agent.agentType !== null || agentType === undefined) return agent;
  const identity = resolveAgent(agentType);
  const updated: AgentState = { ...agent, agentType, identity, internal: agentType === '' };
  if (identity.kind === 'visitor' && agentType !== '') {
    put(d, updated);
    return updated;
  }
  if (isVisitorPlace(agent.home)) releaseVisitor(d, agent.key);
  const placed = place(d, updated);
  put(d, placed);
  return placed;
}

/** Decides the main thread: techlead when its first prompt starts with `/techlead`, else visitor `main`. */
function resolveMain(d: Draft, main: AgentState, techlead: boolean): AgentState {
  const arrivedMs = main.arrivedMs === null ? null : d.ms;
  if (techlead) {
    const identity = resolveAgent('techlead');
    const instance = nextInstance(d, 'techlead', main.key);
    const home = instance === 1 ? TECHLEAD_ROOM : allocVisitor(d, main.key);
    return { ...main, identity, mainRole: 'techlead', instance, home, arrivedMs };
  }
  return { ...main, mainRole: 'visitor', home: allocVisitor(d, main.key), arrivedMs };
}

// ---------------------------------------------------------------------------------------------------------------
// Parent in the hierarchy

function upgradeParent(
  agent: AgentState,
  link: ParentLink,
  spawnToolUseId?: string | null,
): AgentState {
  const current = PARENT_RANK[agent.parent.source];
  const next = PARENT_RANK[link.source];
  if (next < current) return agent;
  if (next === current && agent.parent.key === link.key) return agent;
  if (next === current && link.source !== 'event' && link.source !== 'spawned') return agent;
  const updated: AgentState = { ...agent, parent: link };
  return spawnToolUseId === undefined ? updated : { ...updated, spawnToolUseId };
}

/** Catalog fallback: sub → running instance of its lead (first in arrival order); lead → main. */
function catalogParent(d: Draft, agent: AgentState): ParentLink | null {
  if (agent.identity.kind !== 'team') return null;
  if (agent.identity.role === 'lead') return { key: MAIN_AGENT_KEY, source: 'catalog' };
  const lead = agent.identity.lead;
  if (agent.identity.role !== 'sub' || lead === null) return null;
  for (const key of sameName(d, lead)) {
    const other = agentOf(d, key);
    if (other !== undefined && other.key !== agent.key && isRunning(other)) {
      return { key: other.key, source: 'catalog' };
    }
  }
  return null;
}

function linkCall(d: Draft, toolUseId: string, childKey: string): void {
  d.s.agentCalls = d.s.agentCalls.map((c) => (c.toolUseId === toolUseId ? { ...c, childKey } : c));
}

/**
 * At `agent_start` (and when an agent is first seen): the `tool_use_id` of the event (SDK `task_started`), else
 * the oldest open, unlinked `Agent`/`Task` call whose `target` is the child's `agent_type`, else the catalog.
 */
function linkAtStart(d: Draft, agent: AgentState, e: RedactedEvent): AgentState {
  if (agent.mainRole !== null || agent.internal) return agent;
  let linked = agent;
  const byId =
    e.kind === 'agent_start' && e.tool_use_id !== undefined
      ? d.s.agentCalls.find((c) => c.toolUseId === e.tool_use_id && c.callerKey !== agent.key)
      : undefined;
  if (byId !== undefined && (byId.childKey === null || byId.childKey === agent.key)) {
    const next = upgradeParent(linked, { key: byId.callerKey, source: 'spawned' }, byId.toolUseId);
    if (next !== linked) linkCall(d, byId.toolUseId, agent.key);
    linked = next;
  }
  if (PARENT_RANK[linked.parent.source] < PARENT_RANK.inferred && linked.agentType !== null) {
    const call = d.s.agentCalls.find(
      (c) =>
        c.childKey === null && c.subagentType === linked.agentType && c.callerKey !== linked.key,
    );
    if (call !== undefined) {
      linked = upgradeParent(linked, { key: call.callerKey, source: 'inferred' }, call.toolUseId);
      linkCall(d, call.toolUseId, linked.key);
    }
  }
  if (PARENT_RANK[linked.parent.source] < PARENT_RANK.catalog) {
    const fallback = catalogParent(d, linked);
    if (fallback !== null) linked = upgradeParent(linked, fallback);
  }
  return linked;
}

/** `tool_end` of `Agent`/`Task` with `spawned_agent_id`: confirms the child and fixes a wrong inference. */
function onSpawned(d: Draft, callerKey: string, e: RedactedEvent): void {
  const childKey = e.spawned_agent_id;
  if (childKey === undefined || childKey === callerKey || childKey === MAIN_AGENT_KEY) return;
  const toolUseId = e.tool_use_id ?? null;
  const call =
    toolUseId === null ? undefined : d.s.agentCalls.find((c) => c.toolUseId === toolUseId);
  if (call !== undefined && call.childKey !== null && call.childKey !== childKey) {
    const wrong = agentOf(d, call.childKey);
    if (wrong?.parent.source === 'inferred' && wrong.spawnToolUseId === toolUseId) {
      put(d, { ...wrong, parent: catalogParent(d, wrong) ?? UNKNOWN_PARENT, spawnToolUseId: null });
    }
  }
  let child = agentOf(d, childKey);
  if (child === undefined) {
    // The child was never seen (its events were missed): create it from the call, ended when the call says so.
    child = createAgent(d, childKey, e.target ?? call?.subagentType ?? null);
    child = upgradeParent(child, { key: callerKey, source: 'spawned' }, toolUseId);
    put(d, child);
    if (toolResponseStatus(e) === 'completed') endAgent(d, child, null);
    return;
  }
  put(d, upgradeParent(child, { key: callerKey, source: 'spawned' }, toolUseId));
}

function removeCall(d: Draft, toolUseId: string | null): void {
  if (toolUseId === null) return;
  if (d.s.agentCalls.some((c) => c.toolUseId === toolUseId)) {
    d.s.agentCalls = d.s.agentCalls.filter((c) => c.toolUseId !== toolUseId);
  }
}

function removeCallsOf(d: Draft, callerKey: string): void {
  if (d.s.agentCalls.some((c) => c.callerKey === callerKey)) {
    d.s.agentCalls = d.s.agentCalls.filter((c) => c.callerKey !== callerKey);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Agent transitions

/** A new step of the agent: ends the transient overlays (error, reading, compacting, idle, needs-you). */
function beginAction(agent: AgentState): AgentState {
  return {
    ...agent,
    lastError: null,
    readingPromptMs: null,
    readingMessageMs: null,
    compactingMs: null,
    idleMs: null,
    permission: null,
    needsYouMs: null,
  };
}

function mark(e: RedactedEvent, ms: number): ToolMark {
  return { ms, tool: e.tool ?? null, target: e.target ?? null };
}

function without(list: readonly string[], value: string): readonly string[] {
  return hasDistinct(list, value) ? list.filter((v) => v !== value) : list;
}

/** Closes the pending tool with `toolUseId` (or, without id, the latest one of the same tool without id). */
function closeTool(
  agent: AgentState,
  toolUseId: string | null,
  tool: string | null,
): { agent: AgentState; found: boolean } {
  let index = -1;
  for (let i = agent.pendingTools.length - 1; i >= 0; i -= 1) {
    const p = agent.pendingTools[i];
    if (p === undefined) continue;
    if (toolUseId !== null ? p.toolUseId === toolUseId : p.toolUseId === null && p.tool === tool) {
      index = i;
      break;
    }
  }
  if (index < 0) return { agent, found: false };
  return {
    agent: { ...agent, pendingTools: agent.pendingTools.filter((_, i) => i !== index) },
    found: true,
  };
}

/** `stop_agent` / `stop_session` applied: stopped for good; open tools become denied (C13). */
function stopAgent(d: Draft, agent: AgentState): AgentState {
  let denied = agent.deniedToolUseIds;
  for (const p of agent.pendingTools)
    if (p.toolUseId !== null) denied = addDistinct(denied, p.toolUseId);
  removeCallsOf(d, agent.key);
  return {
    ...agent,
    stoppedMs: agent.stoppedMs ?? d.ms,
    pausedMs: null,
    permission: null,
    needsYouMs: null,
    pendingTools: [],
    deniedToolUseIds: denied,
  };
}

function wakeSession(d: Draft, key: string): void {
  if (key === MAIN_AGENT_KEY && d.s.status === 'turn-ended') d.s.status = 'active';
}

function onToolStart(d: Draft, agent: AgentState, e: RedactedEvent): AgentState {
  wakeSession(d, agent.key);
  let a = beginAction(agent);
  a = { ...a, counters: { ...a.counters, toolCalls: a.counters.toolCalls + 1 } };
  const id = e.tool_use_id ?? null;
  if (id !== null && hasDistinct(a.closedEarly, id))
    return { ...a, closedEarly: without(a.closedEarly, id) };
  if (a.stoppedMs !== null) {
    return id === null ? a : { ...a, deniedToolUseIds: addDistinct(a.deniedToolUseIds, id) };
  }
  const pending: PendingTool = {
    toolUseId: id,
    tool: e.tool ?? null,
    target: e.target ?? null,
    kind: e.kind === 'question' ? 'question' : 'tool',
    startMs: d.ms,
  };
  if (id !== null && e.tool !== undefined && AGENT_TOOLS.includes(e.tool)) {
    const call: AgentCall = {
      toolUseId: id,
      callerKey: a.key,
      subagentType: e.target ?? null,
      startMs: d.ms,
      childKey: null,
    };
    d.s.agentCalls = appended(d.s.agentCalls, call);
  }
  return { ...a, pendingTools: [...a.pendingTools, pending] };
}

function onToolClose(d: Draft, agent: AgentState, e: RedactedEvent): AgentState {
  const id = e.tool_use_id ?? null;
  const closed = closeTool(agent, id, e.tool ?? null);
  let a = closed.agent;
  if (!closed.found && id !== null) {
    if (hasDistinct(a.deniedToolUseIds, id))
      a = { ...a, deniedToolUseIds: without(a.deniedToolUseIds, id) };
    else a = { ...a, closedEarly: addDistinct(a.closedEarly, id) };
  }
  a = { ...a, permission: null, needsYouMs: null };
  const isError = e.kind === 'tool_error';
  if (isError) {
    a = {
      ...a,
      lastError: mark(e, d.ms),
      counters: { ...a.counters, toolErrors: a.counters.toolErrors + 1 },
    };
  } else {
    a = { ...a, lastToolEnd: mark(e, d.ms) };
    const target = e.target;
    if (target !== undefined && e.tool !== undefined) {
      if (WRITE_TOOLS.includes(e.tool)) {
        a = {
          ...a,
          counters: { ...a.counters, filesWritten: addDistinct(a.counters.filesWritten, target) },
        };
      } else if (READ_TOOLS.includes(e.tool)) {
        a = {
          ...a,
          counters: { ...a.counters, filesRead: addDistinct(a.counters.filesRead, target) },
        };
      }
    }
  }
  return a;
}

function onUsage(agent: AgentState, e: RedactedEvent): AgentState {
  const usage = e.usage;
  const current = agent.counters.tokens;
  const tokens =
    usage === undefined
      ? current
      : {
          input: (current?.input ?? 0) + usage.input_tokens,
          output: (current?.output ?? 0) + usage.output_tokens,
          cacheCreation: (current?.cacheCreation ?? 0) + usage.cache_creation_input_tokens,
          cacheRead: (current?.cacheRead ?? 0) + usage.cache_read_input_tokens,
        };
  return {
    ...agent,
    counters: { ...agent.counters, messages: agent.counters.messages + 1, tokens },
  };
}

/**
 * End of a subagent (C15–C17): stores whether there is a report, frees the visitor slot of a visitor / 2nd
 * instance (it walks out after the handover) and forgets its open `Agent` calls. Puts the agent in the draft.
 */
function endAgent(d: Draft, agent: AgentState, reportEventId: string | null): AgentState {
  const leaves =
    agent.mainRole === null &&
    !agent.internal &&
    (agent.identity.kind === 'visitor' || agent.instance > 1);
  const ended: AgentState = {
    ...beginAction(agent),
    lifecycle: 'ended',
    endMs: d.ms,
    pausedMs: null,
    report: reportEventId === null ? null : { eventId: reportEventId },
    leavesAfterEnd: leaves,
  };
  put(d, ended);
  if (leaves && isVisitorPlace(ended.home)) releaseVisitor(d, ended.key);
  removeCallsOf(d, ended.key);
  return ended;
}

/** C18: at `session_end` everyone present walks out, subs/visitors → leads → main, `exitStaggerMs` apart. */
function scheduleExits(d: Draft): void {
  const timing = d.opts.timing;
  const leaving = agentsInOrder(d)
    .map((agent, index) => ({ agent, index }))
    .filter(({ agent }) => {
      if (agent.internal || agent.exit !== null) return false;
      const own = ownDeparture(agent, timing);
      return own === null || own.leaveStartMs > d.ms;
    })
    .sort((x, y) => exitGroup(x.agent) - exitGroup(y.agent) || x.index - y.index);
  leaving.forEach(({ agent }, order) => {
    put(d, { ...agent, exit: { atMs: d.ms + order * timing.exitStaggerMs, order } });
  });
}

function onNotification(d: Draft, agent: AgentState, e: RedactedEvent): AgentState {
  const type = payloadString(e, 'notification_type') ?? e.target ?? null;
  if (type === 'idle_prompt') return { ...agent, idleMs: d.ms };
  if (type !== 'permission_prompt') return agent;
  if (e.agent_id === undefined) {
    // The main thread's hook announces any pending permission of the session: if an agent already waits for
    // one, the alert is that agent's (no second "precisa de você" on the main thread).
    const { waiting: others } = indexOf(d);
    const waiting = others.size > (others.has(agent.key) ? 1 : 0);
    if (waiting) return agent;
  }
  return { ...agent, needsYouMs: d.ms };
}

function applyUserAction(d: Draft, e: UserActionEvent): void {
  const key = e.agent_id ?? MAIN_AGENT_KEY;
  const existing = agentOf(d, key);
  let agent = existing ?? createAgent(d, key, e.agent_type ?? null);
  if (existing !== undefined) agent = learnType(d, agent, e.agent_type);
  else agent = linkAtStart(d, agent, e);
  const applied = e.outcome === 'applied';
  switch (e.action) {
    case 'message':
      if (e.outcome === 'queued') agent = { ...agent, messagesQueued: agent.messagesQueued + 1 };
      else if (e.outcome === 'delivered') {
        agent = {
          ...agent,
          readingMessageMs: d.ms,
          messagesQueued: Math.max(0, agent.messagesQueued - 1),
          messagesDelivered: agent.messagesDelivered + 1,
        };
      } else if (e.outcome === 'failed' || e.outcome === 'cancelled' || e.outcome === 'rejected') {
        agent = { ...agent, messagesQueued: Math.max(0, agent.messagesQueued - 1) };
      }
      break;
    case 'pause':
      if (applied && agent.stoppedMs === null)
        agent = { ...agent, pausedMs: agent.pausedMs ?? d.ms };
      break;
    case 'resume':
      if (applied) agent = { ...agent, pausedMs: null };
      break;
    case 'stop_agent':
      if (applied) agent = stopAgent(d, agent);
      break;
    case 'approve_once':
    case 'approve_session':
    case 'deny':
      if (applied || e.outcome === 'delivered')
        agent = { ...agent, permission: null, needsYouMs: null };
      break;
    case 'stop_session':
      if (applied) {
        put(d, agent);
        for (const other of agentsInOrder(d)) {
          if (!other.internal && isRunning(other)) put(d, stopAgent(d, other));
        }
        d.s.status = 'stopped';
        d.s.stopRequested = false;
        return;
      }
      d.s.stopRequested =
        e.outcome === 'queued' || e.outcome === 'delivered' || e.outcome === 'unconfirmed';
      break;
    default:
      // answer_question (the tool_end closes the question), session/app settings: no change in the scene.
      break;
  }
  put(d, agent);
}

function applyObserved(d: Draft, e: RedactedEvent): void {
  const key = e.kind === 'session_end' ? MAIN_AGENT_KEY : (e.agent_id ?? MAIN_AGENT_KEY);
  const existing = agentOf(d, key);
  let agent =
    existing === undefined
      ? createAgent(d, key, e.agent_type ?? null)
      : learnType(d, existing, e.agent_type);
  agent = { ...agent, lastEventMs: Math.max(agent.lastEventMs, d.ms) };
  if (e.parent_agent_id !== undefined && e.parent_agent_id !== key && agent.mainRole === null) {
    agent = upgradeParent(agent, { key: e.parent_agent_id, source: 'event' });
  }
  if (existing === undefined || e.kind === 'agent_start') {
    put(d, agent);
    agent = linkAtStart(d, agent, e);
  }
  if (agent.mainRole === 'pending' && e.kind !== 'session_start' && e.kind !== 'notification') {
    agent = resolveMain(d, agent, e.kind === 'prompt' && isTechleadPrompt(e));
  }
  switch (e.kind) {
    case 'session_start':
      if (agent.startMs === null) agent = { ...agent, startMs: d.ms, startSource: 'session_start' };
      if (agent.mainRole === 'pending' && agent.arrivedMs === null)
        agent = { ...agent, arrivedMs: d.ms };
      d.s.startMs ??= d.ms;
      if (d.s.status === 'ended' || d.s.status === 'stopped') {
        // Resumed session: the office opens again (agents that walked out stay out).
        d.s.status = 'active';
        d.s.endMs = null;
        if (agent.mainRole !== null)
          agent = { ...agent, lifecycle: 'running', exit: null, departedMs: null };
      }
      break;
    case 'prompt':
      agent = { ...beginAction(agent), readingPromptMs: d.ms };
      wakeSession(d, key);
      break;
    case 'tool_start':
    case 'question':
      agent = onToolStart(d, agent, e);
      break;
    case 'tool_end':
    case 'tool_error':
      agent = onToolClose(d, agent, e);
      put(d, agent);
      if (e.tool !== undefined && AGENT_TOOLS.includes(e.tool)) {
        if (e.kind === 'tool_end') onSpawned(d, key, e);
        removeCall(d, e.tool_use_id ?? null);
      }
      return;
    case 'agent_start':
      agent = { ...agent, startMs: d.ms, startSource: 'agent_start' };
      if (agent.lifecycle === 'running' && !agent.internal) agent = { ...agent, arrivedMs: d.ms };
      break;
    case 'agent_end':
      endAgent(d, agent, hasReport(e) ? e.event_id : null);
      return;
    case 'notification':
      agent = onNotification(d, agent, e);
      break;
    case 'permission_request':
      agent = {
        ...agent,
        lastError: null,
        readingPromptMs: null,
        readingMessageMs: null,
        permission: mark(e, d.ms),
      };
      break;
    case 'stop':
      agent = { ...beginAction(agent), idleMs: d.ms };
      if (key === MAIN_AGENT_KEY && d.s.status === 'active') d.s.status = 'turn-ended';
      break;
    case 'compact':
      agent =
        e.hook_event_name === 'PostCompact'
          ? { ...agent, compactingMs: null }
          : { ...beginAction(agent), compactingMs: d.ms };
      break;
    case 'session_end':
      agent = { ...beginAction(agent), lifecycle: 'ended', endMs: d.ms, pausedMs: null };
      put(d, agent);
      d.s.status = d.s.status === 'stopped' ? 'stopped' : 'ended';
      d.s.endMs = d.ms;
      d.s.stopRequested = false;
      scheduleExits(d);
      return;
    case 'usage':
      agent = onUsage(agent, e);
      break;
  }
  put(d, agent);
}

// ---------------------------------------------------------------------------------------------------------------
// Public API

/** `dedupKey` of the contract without the session id (the set already lives in the session). */
function localKey(e: RedactedEvent): string {
  const key = dedupKey(e);
  const marker = `|${e.session_id}`;
  const at = key.indexOf(marker);
  return at < 0 ? key : key.slice(0, at) + key.slice(at + marker.length);
}

function toMs(ts: string, fallback: number): number {
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : fallback;
}

/**
 * Applies one event. Pure: returns a new state and never mutates `state` (deep-frozen input works). A duplicate
 * (same `dedupKey`: exact repeat of `event_id`, the same tool phase / agent lifecycle / `usage` message from
 * another source) only increments `duplicates`.
 */
export function reduceOffice(state: OfficeState, event: RedactedEvent): OfficeState {
  return inBatch() ? applyEvent(state, event) : runBatch(() => applyEvent(state, event));
}

/** One event inside a batch (transient.ts): objects the batch created may be updated in place. */
function applyEvent(state: OfficeState, input: RedactedEvent): OfficeState {
  // SEC-009: an event not produced by redact (nor trusted explicitly) loses its free text before anything reads it.
  const event = verifiedEvent(input);
  const sid = event.session_id;
  const previous = getOwn(state.sessions, sid);
  const ms = toMs(event.ts, previous?.lastEventMs ?? 0);
  const base = previous ?? createSession(sid, event.project_dir, ms, state.options);
  const key = localKey(event);
  if (dedupHas(base.seen, key)) {
    const session: SessionState = { ...base, duplicates: base.duplicates + 1 };
    return {
      ...state,
      sessions: withKey(state.sessions, sid, session),
      sessionOrder: previous === undefined ? appended(state.sessionOrder, sid) : state.sessionOrder,
      duplicates: state.duplicates + 1,
    };
  }
  const observed = event.source !== 'app';
  const d: Draft = {
    s: {
      ...base,
      seen: dedupAdd(base.seen, key),
      events: base.events + 1,
      projectDir: base.projectDir ?? event.project_dir,
      firstEventMs: Math.min(base.firstEventMs, ms),
      lastEventMs: Math.max(base.lastEventMs, ms),
      lastObservedMs: observed ? Math.max(base.lastObservedMs ?? ms, ms) : base.lastObservedMs,
    },
    agents: null,
    opts: state.options,
    ms,
  };
  if (event.kind === 'user_action') applyUserAction(d, event);
  else applyObserved(d, event);
  if (d.agents !== null) d.s.agents = d.agents;
  return {
    ...state,
    sessions: withKey(state.sessions, sid, d.s),
    sessionOrder: previous === undefined ? appended(state.sessionOrder, sid) : state.sessionOrder,
    events: state.events + 1,
  };
}

/**
 * Applies `events` in order, starting from `state`, as one transient batch (transient.ts): linear in the number of
 * events (SEC-006), never mutating `state`. Prefer it to a loop of `reduceOffice`, which copies per event.
 */
export function reduceMany(state: OfficeState, events: Iterable<RedactedEvent>): OfficeState {
  return runBatch(() => {
    let current = state;
    for (const event of events) current = applyEvent(current, event);
    return current;
  });
}

/** `reduceMany(createOfficeState(options), events)`. */
export function reduceAll(events: Iterable<RedactedEvent>, options?: OfficeOptions): OfficeState {
  return reduceMany(createOfficeState(options), events);
}
