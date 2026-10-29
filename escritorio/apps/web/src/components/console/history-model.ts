// USO-13: the console of a hosted session after the app was closed and opened again. The cards of the requests that were
// already answered are not pending anymore, so `listPendingInteractions` does not know them; what the database keeps are the
// events of the timeline: the `question` / `permission_request` that showed the card, and the `user_action` the audit trail
// wrote when the user answered (`approve_once`, `approve_session`, `deny`, `answer_question`; SD-10 binds it to the tool, the tool
// use and the agent the MAIN stored for the request). This module turns those events into the cards in their final state
// ("Aprovado uma vez às…", "Plano aprovado às…", "Respondido às…") and into a note per message the user sent.
//
// What is NOT in the timeline, on purpose: the text of the answers and of the messages (the trail carries only ids, enums and
// the SHA-256). A rebuilt question card says "Respondido às…" without the chosen labels, and a message is a line "Você mandou
// uma mensagem às…" without its words; the words of the user never leave memory (control-store.ts).
//
// Pure functions: the same events give the same cards.
import {
  QuestionSchema,
  type JsonObject,
  type NormalizedEvent,
  type UserActionEvent,
} from '@escritorio/contracts';
import { z } from 'zod';

import { PLAN_TOOL, type PendingInteraction, type Resolution, type ThreadInteraction } from './interaction-model';

/** Events the history reads. */
export const HISTORY_KINDS = ['permission_request', 'question', 'user_action'] as const;

/** A request from the timeline and a real one (pending list, push) are the same when the tool use is, or the tool, agent and instant are. */
export const SAME_REQUEST_WINDOW_MS = 3_000;

const DECISIONS = new Set<UserActionEvent['action']>([
  'approve_once',
  'approve_session',
  'deny',
  'answer_question',
]);
/** An action the user did and the app carried out; `cancelled`, `rejected` and `failed` left the request as it was. */
const DONE = new Set<UserActionEvent['outcome']>(['applied', 'delivered', 'queued', 'unconfirmed']);

export interface HistoryNote {
  readonly id: string;
  readonly atMs: number;
}

export interface History {
  readonly items: readonly ThreadInteraction[];
  /** One line per message the user sent to the TechLead. */
  readonly notes: readonly HistoryNote[];
}

const QuestionsSchema = z.array(QuestionSchema).min(1).max(4);

function sanitizedId(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);
}

function asJsonObject(value: unknown): JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

interface Draft {
  readonly interaction: PendingInteraction;
  readonly tooluse: string | undefined;
  readonly createdMs: number;
  resolution: Resolution | null;
  sha: string | null;
}

function draftOf(event: NormalizedEvent): Draft | null {
  if (event.kind !== 'permission_request' && event.kind !== 'question') return null;
  if (event.tool === undefined) return null;
  const createdMs = Date.parse(event.ts);
  if (!Number.isFinite(createdMs)) return null;
  const input = asJsonObject(event.payload.tool_input);
  const parsed = event.kind === 'question' ? QuestionsSchema.safeParse(input.questions) : null;
  const createdAt = new Date(createdMs).toISOString();
  const interaction: PendingInteraction = {
    requestId: `historico-${sanitizedId(event.event_id)}`,
    toolUseId: sanitizedId(event.tool_use_id ?? `historico-${event.event_id}`),
    sessionId: event.session_id,
    agentId: event.agent_id ?? null,
    kind: event.kind === 'question' ? 'question' : 'permission',
    toolName: event.tool,
    input,
    inputSha256: '0'.repeat(64),
    ...(parsed?.success === true ? { questions: parsed.data } : {}),
    createdAt,
    // Already expired: a request of the past is never offered for an answer.
    expiresAt: createdAt,
  };
  return { interaction, tooluse: event.tool_use_id, createdMs, resolution: null, sha: null };
}

function resolutionOf(action: UserActionEvent, tool: string): Resolution {
  const atMs = Date.parse(action.ts);
  const plan = tool === PLAN_TOOL;
  switch (action.action) {
    case 'approve_once':
      return plan ? { kind: 'plan-approved', atMs } : { kind: 'allow-once', atMs };
    case 'approve_session':
      return plan ? { kind: 'plan-approved', atMs } : { kind: 'allow-session', atMs, rule: null };
    case 'deny':
      return plan ? { kind: 'plan-changes', atMs } : { kind: 'deny', atMs };
    default:
      return { kind: 'answered', atMs, summary: [] };
  }
}

/** The oldest request still without an answer that this action answers. */
function targetOf(drafts: readonly Draft[], action: UserActionEvent): Draft | undefined {
  const question = action.action === 'answer_question';
  const agent = action.agent_id ?? null;
  const open = drafts.filter(
    (draft) =>
      draft.resolution === null &&
      (draft.interaction.kind === 'question') === question &&
      draft.createdMs <= Date.parse(action.ts),
  );
  if (action.tool_use_id !== undefined) {
    const exact = open.find((draft) => draft.tooluse === action.tool_use_id);
    if (exact !== undefined) return exact;
  }
  return open.find(
    (draft) =>
      draft.interaction.agentId === agent &&
      (action.tool === undefined || draft.interaction.toolName === action.tool),
  );
}

export function buildHistory(events: readonly NormalizedEvent[]): History {
  const ordered = events
    .map((event, index) => ({ event, index, ms: Date.parse(event.ts) }))
    .filter((entry) => Number.isFinite(entry.ms))
    .sort((a, b) => a.ms - b.ms || a.index - b.index);

  const drafts: Draft[] = [];
  const messages = new Map<string, number>();
  for (const { event } of ordered) {
    const draft = draftOf(event);
    if (draft !== null) {
      drafts.push(draft);
      continue;
    }
    if (event.kind !== 'user_action' || !DONE.has(event.outcome)) continue;
    if (event.action === 'message') {
      // The TechLead's thread only: a message to a sub-agent has its own panel. The delivery confirmation repeats the line
      // of the same message (same hash): one note per message.
      if (event.agent_id !== undefined) continue;
      const key = event.content_sha256 ?? event.event_id;
      if (!messages.has(key)) messages.set(key, Date.parse(event.ts));
      continue;
    }
    if (!DECISIONS.has(event.action)) continue;
    const target = targetOf(drafts, event);
    if (target === undefined) continue;
    target.resolution = resolutionOf(event, target.interaction.toolName);
    target.sha = event.content_sha256 ?? null;
  }

  const items = drafts.map<ThreadInteraction>((draft) => ({
    interaction: draft.sha === null ? draft.interaction : { ...draft.interaction, inputSha256: draft.sha },
    resolution: draft.resolution,
    arrivedAtMs: draft.createdMs,
    epoch: 0,
    changed: false,
    historic: true,
  }));
  const notes = [...messages.entries()].map(([key, atMs]) => ({ id: `msg-${key}`, atMs }));
  return { items, notes: notes.sort((a, b) => a.atMs - b.atMs) };
}

/** Is `historic` (from the timeline) the same request as `real` (from the pending list or a push)? */
export function sameRequest(real: PendingInteraction, historic: PendingInteraction): boolean {
  if (real.toolUseId === historic.toolUseId) return true;
  return (
    real.kind === historic.kind &&
    real.toolName === historic.toolName &&
    real.agentId === historic.agentId &&
    Math.abs(Date.parse(real.createdAt) - Date.parse(historic.createdAt)) <= SAME_REQUEST_WINDOW_MS
  );
}
