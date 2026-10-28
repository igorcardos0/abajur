import type { JsonObject, NormalizedEvent } from '@escritorio/contracts';

/*
 * Shapes returned by the repositories. They are field-for-field the shapes of docs/contratos/ipc.md
 * (ProjectSummary, SessionSummary, ReplaySnapshot) so the main can hand them to the IPC layer unchanged; the tests
 * parse every one of them with the contract's own zod schema.
 */

export interface Page<T> {
  readonly items: T[];
  /** Opaque cursor of the next page, `null` on the last one. */
  readonly nextCursor: string | null;
}

export type SessionStatus = 'active' | 'idle' | 'waiting_user' | 'stopping' | 'stopped' | 'ended';
export type SessionOrigin = 'external' | 'hosted';

export interface ProjectSummary {
  readonly projectId: string;
  readonly name: string;
  /** Display path as it came on the first event; `''` for the project without a folder. */
  readonly dir: string;
  readonly lastActivityAt: string | null;
  readonly sessionCount: number;
  /** Sessions whose status is not `stopped` or `ended`. */
  readonly activeSessionCount: number;
}

export interface SessionSummary {
  readonly sessionId: string;
  readonly projectId: string;
  readonly origin: SessionOrigin;
  readonly status: SessionStatus;
  /** `COALESCE(title, first_prompt)`. */
  readonly title: string | null;
  readonly startedAt: string;
  readonly lastEventAt: string;
  /** Agents with an `agent_start` and no `agent_end` in the database; 0 once the session stopped or ended. */
  readonly activeAgents: number;
  readonly needsAttention: boolean;
}

export interface AgentSummary {
  /** `null` = main thread. */
  readonly agentId: string | null;
  readonly agentType: string | null;
  readonly firstAt: string;
  readonly lastAt: string;
}

/** Replay snapshot as the IPC returns it. `seq` is `events.seq` of the last event applied to `state`. */
export interface ReplaySnapshot {
  readonly seq: number;
  readonly ts: string;
  readonly eventId: string;
  readonly stateVersion: number;
  readonly state: JsonObject;
}

/** A snapshot without its (large) state. */
export type SnapshotInfo = Omit<ReplaySnapshot, 'state'>;

export interface UserActionRecord {
  readonly eventId: string;
  readonly ts: string;
  /** Agent the action was aimed at; `null` = main thread / the whole session. */
  readonly agentId: string | null;
  readonly action: string;
  readonly outcome: string;
  readonly confirmation: string;
  /** SHA-256 of the content (message text, displayed tool input); never the content. */
  readonly contentSha256: string | null;
}

/** What {@link NormalizedEvent} is when `withPayload` is `false`: `payload` is `{}`. */
export type EventWithoutPayload = NormalizedEvent;
