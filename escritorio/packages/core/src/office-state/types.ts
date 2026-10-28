/**
 * State shapes of the `office-state` reducer (O1-BE-02a.1). Everything here is plain JSON (no Map, Set, Date,
 * undefined or class instance), so a state survives `JSON.stringify` → `JSON.parse` unchanged and the same value
 * feeds the live scene, the replay and the snapshots stored by the database.
 *
 * Contract for the lead-frontend: see README.md in this folder. Pure module, safe for the renderer.
 */
import type { ResolvedAgent } from '@escritorio/contracts';
import type { AgentStatus, BalloonInput, BalloonOutput, BalloonPhase } from '../ports.ts';
import type { DedupSet } from './dedup.ts';

/** Version of the state/snapshot format (the replay calls it `stateVersion`). Bump on any incompatible change. */
export const OFFICE_STATE_VERSION = 1;
/** `format` field of {@link OfficeSnapshot}. */
export const OFFICE_SNAPSHOT_FORMAT = 'escritorio.office-state';

/** Agent key of the main thread of a session (event without `agent_id`). */
export const MAIN_AGENT_KEY = 'main';

/** Time constants (milliseconds) of the choreography (docs/design/ux/escritorio.md §5, baloes.md §3). */
export interface OfficeTiming {
  /** C8: `tool-error` lasts this long or until the next action. */
  readonly toolErrorMs: number;
  /** C7: after a `tool_end` the balloon keeps the tool this long, then `thinking`. */
  readonly toolLingerMs: number;
  /** C22: `reading-prompt` after a `prompt` of the main thread. */
  readonly readingPromptMs: number;
  /** C14: `reading-message` after a message delivered by the app. */
  readonly readingMessageMs: number;
  /** C15: walk with the report to the caller (`carrying`). The engine walks the real path; this is the budget. */
  readonly carryMs: number;
  /** C17: a visitor/2nd instance hands the report over for this long before walking to the door. */
  readonly handoverMs: number;
  /** C15: `delivered` after the handover, then idle. */
  readonly deliveredMs: number;
  /** C19: `sleeping` after this long without events of the agent (and no open tool). */
  readonly sleepAfterMs: number;
  /** C18 / §5: a session without events for this long empties the office (everyone leaves). */
  readonly sessionIdleMs: number;
  /** C18: delay between two agents leaving (subs → leads → TechLead). */
  readonly exitStaggerMs: number;
  /** C1–C4: walking from the door to the seat. */
  readonly arriveMs: number;
  /** C15: walking back to the desk after the handover. */
  readonly returnMs: number;
  /** C17/C18: walking to the door. */
  readonly leaveMs: number;
  /** Visitor promoted from a waiting spot to a seat (or from "+N" to a waiting spot). */
  readonly relocateMs: number;
}

export const DEFAULT_TIMING: OfficeTiming = Object.freeze({
  toolErrorMs: 6_000,
  toolLingerMs: 1_500,
  readingPromptMs: 2_000,
  readingMessageMs: 2_000,
  carryMs: 8_000,
  handoverMs: 1_500,
  deliveredMs: 10_000,
  sleepAfterMs: 5 * 60_000,
  sessionIdleMs: 10 * 60_000,
  exitStaggerMs: 300,
  arriveMs: 8_000,
  returnMs: 8_000,
  leaveMs: 8_000,
  relocateMs: 4_000,
});

export interface OfficeOptions {
  /** Seats of the visitor area (`visitors.seats` of the layout). Default 6. */
  readonly visitorSeats?: number;
  /** Standing spots of the visitor area (`visitors.wait` of the layout). Default 6. */
  readonly visitorWaitSpots?: number;
  /** Overrides of {@link DEFAULT_TIMING}. */
  readonly timing?: Partial<OfficeTiming>;
}

export interface ResolvedOfficeOptions {
  readonly visitorSeats: number;
  readonly visitorWaitSpots: number;
  readonly timing: OfficeTiming;
}

/**
 * Logical place of an agent. The `office-engine` turns it into tiles of `office-default.json` and walks the A*
 * path; the reducer only gives the destination and the intent.
 * - `desk.seat` / `techlead-room.seat`: key of `seats` in the layout (= catalog name);
 * - `visitor-seat.index` / `visitor-wait.index`: index in `visitors.seats` / `visitors.wait`;
 * - `visitor-overflow`: beyond seats and spots (the "+N" sign);
 * - `deliver`: next to the agent that receives the report (`seat` = key of `deliver` in the layout when the
 *   receiver sits at its own desk or in the TechLead room; `null` = walk to the receiver wherever it is);
 * - `door` / `outside`: leaving / gone; `hidden`: internal agent, never drawn.
 */
export type Place =
  | { readonly kind: 'desk'; readonly seat: string }
  | { readonly kind: 'techlead-room'; readonly seat: 'techlead' }
  | { readonly kind: 'visitor-seat'; readonly index: number }
  | { readonly kind: 'visitor-wait'; readonly index: number }
  | { readonly kind: 'visitor-overflow' }
  | { readonly kind: 'deliver'; readonly agentKey: string; readonly seat: string | null }
  | { readonly kind: 'door' }
  | { readonly kind: 'outside' }
  | { readonly kind: 'hidden' };

export const MOVEMENT_KINDS = [
  'none',
  'arriving',
  'carrying',
  'returning',
  'leaving',
  'relocating',
] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];

/** Movement intent at `nowMs`. `none` = already at `place` (also when a history is reduced: no old arrivals). */
export type Movement =
  | { readonly kind: 'none' }
  | {
      readonly kind: Exclude<MovementKind, 'none'>;
      readonly sinceMs: number;
      /** End of the budget of this movement (the engine may arrive earlier or later). */
      readonly untilMs: number;
      readonly to: Place;
    };

/** Where the parent link came from, in decreasing authority (README "Pai na hierarquia"). */
export const PARENT_SOURCES = ['event', 'spawned', 'inferred', 'catalog', 'unknown'] as const;
export type ParentSource = (typeof PARENT_SOURCES)[number];

export interface ParentLink {
  /** Agent key of the parent (`"main"` or an `agent_id`); null for the main thread or when unknown. */
  readonly key: string | null;
  readonly source: ParentSource;
}

/** A tool call still open (`tool_start`/`question` without `tool_end`/`tool_error`). */
export interface PendingTool {
  readonly toolUseId: string | null;
  readonly tool: string | null;
  readonly target: string | null;
  readonly kind: 'tool' | 'question';
  readonly startMs: number;
}

/** Time stamp of a tool event (`tool_end`, `tool_error`, `permission_request`). */
export interface ToolMark {
  readonly ms: number;
  readonly tool: string | null;
  readonly target: string | null;
}

export interface OfficeTokens {
  readonly input: number;
  readonly output: number;
  readonly cacheCreation: number;
  readonly cacheRead: number;
}

export interface AgentCounters {
  /** `tool_start` + `question`. */
  readonly toolCalls: number;
  /** `tool_error`. */
  readonly toolErrors: number;
  /** Distinct `message_id` of `usage` (a `usage` without `message_id` counts as one message). */
  readonly messages: number;
  /** Sum of `usage` deduplicated by `message_id`; null = unavailable (no `usage` at all), never an invented 0. */
  readonly tokens: OfficeTokens | null;
  /** Distinct `target` of `tool_end` of Write/Edit/NotebookEdit/MultiEdit, in order of first write. */
  readonly filesWritten: readonly string[];
  /** Distinct `target` of `tool_end` of Read, in order of first read. */
  readonly filesRead: readonly string[];
}

export type MainRole = 'pending' | 'techlead' | 'visitor';

export interface AgentState {
  /** `"main"` or the `agent_id`. */
  readonly key: string;
  readonly agentId: string | null;
  /** `agent_type` of the events; `""` = internal agent; null = not seen yet (main thread or unknown). */
  readonly agentType: string | null;
  /** `resolveAgent(agent_type)` (main thread: techlead or visitor `main`). */
  readonly identity: ResolvedAgent;
  /** `agent_type: ""` (e.g. the `/compact` summarizer): kept in the state, never in the scene. */
  readonly internal: boolean;
  /** Only for the main thread: decided by the first `prompt` (`/techlead…` → techlead). */
  readonly mainRole: MainRole | null;
  /** 1 = first instance of its catalog name in the session; 2, 3… = simultaneous instances (badge `·2`). */
  readonly instance: number;
  readonly parent: ParentLink;
  /** `tool_use_id` of the `Agent`/`Task` call that launched this agent (when linked). */
  readonly spawnToolUseId: string | null;
  readonly lifecycle: 'running' | 'ended';
  readonly startMs: number | null;
  readonly startSource: 'agent_start' | 'session_start' | 'first_event';
  readonly endMs: number | null;
  readonly firstEventMs: number;
  /** Last observed (non-app) event of the agent; drives `sleeping`. */
  readonly lastEventMs: number;
  /** Own place while present: desk, TechLead room, visitor slot, door (main not decided yet) or hidden. */
  readonly home: Place;
  /** Start of the walk to `home` (C1–C4); null = no arrival seen (opened mid-way). */
  readonly arrivedMs: number | null;
  /** Start of a visitor promotion to a better slot. */
  readonly relocatedMs: number | null;
  /** Visitor or 2nd+ instance: walks out after `agent_end` (C17). */
  readonly leavesAfterEnd: boolean;
  /** Removed from the scene at this instant without walking (a later run of the same agent took the desk). */
  readonly departedMs: number | null;
  /** C18 schedule decided at `session_end`. */
  readonly exit: { readonly atMs: number; readonly order: number } | null;
  /** Open tools in start order; the shown action is the last one. */
  readonly pendingTools: readonly PendingTool[];
  /** `tool_use_id` closed before its start arrived (out-of-order events). */
  readonly closedEarly: readonly string[];
  /** Tools denied by a `stop_agent`/`stop_session` applied (never closed; fixtures `pending_tool_uses`). */
  readonly deniedToolUseIds: readonly string[];
  readonly lastToolEnd: ToolMark | null;
  /** Cleared by the next action (README). */
  readonly lastError: ToolMark | null;
  /** Pending `permission_request` (no `tool_use_id`): cleared by the next step of the agent (README). */
  readonly permission: ToolMark | null;
  /** `notification` `permission_prompt` attributed to this agent. */
  readonly needsYouMs: number | null;
  readonly readingPromptMs: number | null;
  readonly readingMessageMs: number | null;
  readonly compactingMs: number | null;
  /** End of turn (`stop`) or `idle_prompt`: idle until the next action. */
  readonly idleMs: number | null;
  readonly pausedMs: number | null;
  readonly stoppedMs: number | null;
  /** `agent_end` with a non-empty `last_assistant_message`: only the event id (the panel fetches the text). */
  readonly report: { readonly eventId: string } | null;
  readonly messagesQueued: number;
  readonly messagesDelivered: number;
  readonly counters: AgentCounters;
}

/** An `Agent`/`Task` call still open, used to infer the parent of the next `agent_start` (README). */
export interface AgentCall {
  readonly toolUseId: string;
  readonly callerKey: string;
  /** `target` of the call (= `subagent_type`). */
  readonly subagentType: string | null;
  readonly startMs: number;
  /** Child linked by inference/spawn; null = not linked yet. */
  readonly childKey: string | null;
}

/** Stored status; the view adds `stopping` (a `stop_session` waiting to be applied). */
export const SESSION_STATUSES = ['active', 'turn-ended', 'stopped', 'ended'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];
export type SessionViewStatus = SessionStatus | 'stopping';

export interface SessionState {
  readonly id: string;
  readonly projectDir: string | null;
  readonly status: SessionStatus;
  /** A `stop_session` queued/delivered/unconfirmed and not applied yet. */
  readonly stopRequested: boolean;
  /** First `session_start`. */
  readonly startMs: number | null;
  /** `session_end`. */
  readonly endMs: number | null;
  readonly firstEventMs: number;
  readonly lastEventMs: number;
  /** Last event that did not come from the app (drives the 10-minute idle exit). */
  readonly lastObservedMs: number | null;
  readonly agents: Readonly<Record<string, AgentState>>;
  /** Agent keys in order of creation (deterministic iteration). */
  readonly agentOrder: readonly string[];
  /** Agent key per visitor seat / waiting spot (null = free). */
  readonly visitorSeats: readonly (string | null)[];
  readonly visitorWait: readonly (string | null)[];
  /** Visitors beyond seats and spots, in arrival order ("+N"). */
  readonly visitorOverflow: readonly string[];
  readonly agentCalls: readonly AgentCall[];
  /** Deduplication keys already applied (`dedupKey` without the session id). */
  readonly seen: DedupSet;
  readonly events: number;
  readonly duplicates: number;
}

export interface OfficeState {
  readonly version: typeof OFFICE_STATE_VERSION;
  readonly options: ResolvedOfficeOptions;
  readonly sessions: Readonly<Record<string, SessionState>>;
  /** Session ids in order of creation. */
  readonly sessionOrder: readonly string[];
  /** Events applied (duplicates excluded). */
  readonly events: number;
  /** Duplicates ignored (same `dedupKey`). */
  readonly duplicates: number;
}

/** Badge of the scene (name, catalog label, instance suffix `·2`). */
export interface AgentBadge {
  /** Catalog name (team) or the raw `agent_type` (visitor; untrusted text, escape before display). */
  readonly name: string | null;
  /** Catalog label (`AgentEntry.label`) or the visitor label. */
  readonly label: string;
  readonly instance: number;
  /** `""` for the first instance, `"·2"`, `"·3"`… for the next ones. */
  readonly suffix: string;
}

/** Balloon phrase of an agent in the two budgets of baloes.md (28 code points in the scene, 60 in the list/panel). */
export interface AgentPhrase {
  readonly scene: BalloonOutput;
  readonly panel: BalloonOutput;
}

export interface AgentView {
  readonly sessionId: string;
  readonly key: string;
  readonly agentId: string | null;
  readonly agentType: string | null;
  readonly identity: ResolvedAgent;
  readonly internal: boolean;
  readonly badge: AgentBadge;
  /** False for internal agents and for agents that already left. */
  readonly inScene: boolean;
  /** False after leaving the office (walked out or replaced). */
  readonly present: boolean;
  readonly status: AgentStatus;
  readonly phase: BalloonPhase;
  /** When the current phase began (for "No estado há"). */
  readonly phaseSinceMs: number;
  /** Input of `balloonFor` (src/balloon). */
  readonly balloon: BalloonInput;
  /**
   * `balloonFor(balloon, 28)` (scene balloon) and `balloonFor(balloon, 60)` (accessible list and agent panel). Texts come
   * only from the design dictionary: never command arguments, URL paths or `[REDACTED:` markers (baloes.md §2).
   */
  readonly phrase: AgentPhrase;
  readonly needsYou: boolean;
  readonly place: Place;
  readonly movement: Movement;
  readonly parent: ParentLink & { readonly name: string | null };
  readonly lifecycle: 'running' | 'ended';
  readonly startMs: number | null;
  readonly endMs: number | null;
  /** `endMs - startMs` when both exist. */
  readonly durationMs: number | null;
  readonly lastEventMs: number;
  readonly report: { readonly eventId: string } | null;
  readonly pendingToolUseIds: readonly string[];
  readonly deniedToolUseIds: readonly string[];
  readonly messagesQueued: number;
  readonly messagesDelivered: number;
  readonly counters: AgentCounters;
}

export interface SessionViewTotals {
  /** Non-internal agents (team + visitors). */
  readonly agents: number;
  readonly teamAgents: number;
  readonly visitors: number;
  readonly toolCalls: number;
  readonly toolErrors: number;
  readonly messages: number;
  /** null when no agent has any `usage`. */
  readonly tokens: OfficeTokens | null;
}

export interface SessionView {
  readonly sessionId: string;
  readonly projectDir: string | null;
  readonly status: SessionViewStatus;
  /** No observed event for `sessionIdleMs` (C18: everyone left), while not ended. */
  readonly inactive: boolean;
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly lastEventMs: number;
  /** Non-internal agents in hierarchy order (TechLead, areas in catalog order, visitors last). */
  readonly agents: readonly AgentView[];
  /** Internal agents (timeline only). */
  readonly internalAgents: readonly AgentView[];
  /** Keys of the agents drawn in the scene now. */
  readonly inScene: readonly string[];
  /** Running agents in the scene. */
  readonly activeAgents: number;
  /** "Precisa de você": agents in the scene with status `needs-you`. */
  readonly needsYou: { readonly count: number; readonly agentKeys: readonly string[] };
  /** Per status, over the agents in the scene (HUD chips). */
  readonly statusCounts: Readonly<Record<AgentStatus, number>>;
  /** Agents in the "+N" overflow of the visitor area. */
  readonly visitorOverflow: number;
  readonly messagesQueued: number;
  readonly totals: SessionViewTotals;
}

/** Serialized state (pure JSON) with the format version. */
export interface OfficeSnapshot {
  readonly format: typeof OFFICE_SNAPSHOT_FORMAT;
  readonly version: typeof OFFICE_STATE_VERSION;
  /** Number of events applied when the snapshot was taken (`state.events + state.duplicates`). */
  readonly position: number;
  readonly state: OfficeState;
}

declare const REDACTED_STATE: unique symbol;

/**
 * SR-129 (O3-CORR ciclo 1, pedido O3-CORR-1-dados): a snapshot made by `createSnapshot`. Its state can only come from
 * the reducer, which accepts only `RedactedEvent` (SR-066), so it holds no unmasked text. A type brand plus a runtime
 * registry (SEC-054, ciclo 2: `isRedactedState` of `@escritorio/core/trusted`): packages/db `saveSnapshot` requires the
 * type and refuses at runtime a state that `createSnapshot` did not produce (a cast fails closed).
 */
export type RedactedState = OfficeSnapshot & { readonly [REDACTED_STATE]: true };

/** Checkpoints of a stream for the replay seek (state after `i * every` events). */
export interface SeekIndex {
  readonly every: number;
  /** Number of events the index was built from. */
  readonly length: number;
  readonly options: ResolvedOfficeOptions;
  readonly checkpoints: readonly OfficeState[];
}
