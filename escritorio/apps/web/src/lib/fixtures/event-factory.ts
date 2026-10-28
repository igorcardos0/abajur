// Builds the events the adapter itself emits (user actions, the hosted-session script). Every event is checked with
// `NormalizedEventSchema` when it is built: an adapter bug becomes an exception here, never a malformed event on screen.
import {
  NormalizedEventSchema,
  TARGET_MAX_LENGTH,
  type JsonObject,
  type NormalizedEvent,
  type UserAction,
} from '@escritorio/contracts';

import { FIXTURE_REDACT_VERSION } from './types';
import type { SessionRecord } from './world';

export type EventSourceKind = 'sdk' | 'hook' | 'app';

export interface EventSpec {
  readonly kind: Exclude<NormalizedEvent['kind'], 'user_action'>;
  readonly source?: EventSourceKind;
  readonly agentId?: string;
  readonly agentType?: string;
  readonly toolUseId?: string;
  readonly tool?: string;
  readonly target?: string;
  readonly spawnedAgentId?: string;
  readonly hookEventName?: string;
  readonly payload?: JsonObject;
  readonly durationMs?: number;
  readonly usage?: {
    readonly input: number;
    readonly output: number;
    readonly cacheCreation: number;
    readonly cacheRead: number;
    readonly model?: string;
  };
  readonly messageId?: string;
}

export interface UserActionSpec {
  readonly action: UserAction;
  readonly outcome:
    'queued' | 'delivered' | 'unconfirmed' | 'failed' | 'applied' | 'cancelled' | 'rejected';
  readonly confirmation: 'none' | 'card' | 'native_dialog';
  /** Agent the action targets (`null`/absent = the main thread). */
  readonly agentId?: string | null;
  readonly contentSha256?: string;
  readonly payload?: JsonObject;
}

export interface EventContext {
  readonly newId: () => string;
  readonly projectDir: (session: SessionRecord) => string | null;
  readonly nowIso: (session: SessionRecord) => string;
}

export function buildObservedEvent(
  ctx: EventContext,
  session: SessionRecord,
  spec: EventSpec,
  ts: string = ctx.nowIso(session),
): NormalizedEvent {
  const candidate: Record<string, unknown> = {
    event_id: ctx.newId(),
    schema_version: 1,
    source: spec.source ?? 'sdk',
    session_id: session.id,
    project_dir: ctx.projectDir(session),
    ts,
    redact_version: FIXTURE_REDACT_VERSION,
    payload: spec.payload ?? {},
    kind: spec.kind,
  };
  if (spec.agentId !== undefined) candidate.agent_id = spec.agentId;
  if (spec.agentType !== undefined) candidate.agent_type = spec.agentType;
  if (spec.toolUseId !== undefined) candidate.tool_use_id = spec.toolUseId;
  if (spec.tool !== undefined) candidate.tool = spec.tool;
  if (spec.target !== undefined) candidate.target = spec.target.slice(0, TARGET_MAX_LENGTH);
  if (spec.spawnedAgentId !== undefined) candidate.spawned_agent_id = spec.spawnedAgentId;
  if (spec.hookEventName !== undefined) candidate.hook_event_name = spec.hookEventName;
  if (spec.durationMs !== undefined) candidate.duration_ms = spec.durationMs;
  if (spec.messageId !== undefined) candidate.message_id = spec.messageId;
  if (spec.usage !== undefined) {
    candidate.usage = {
      input_tokens: spec.usage.input,
      output_tokens: spec.usage.output,
      cache_creation_input_tokens: spec.usage.cacheCreation,
      cache_read_input_tokens: spec.usage.cacheRead,
      ...(spec.usage.model === undefined ? {} : { model: spec.usage.model }),
    };
  }
  return NormalizedEventSchema.parse(candidate);
}

export function buildUserActionEvent(
  ctx: EventContext,
  session: SessionRecord,
  spec: UserActionSpec,
  ts: string = ctx.nowIso(session),
): NormalizedEvent {
  const candidate: Record<string, unknown> = {
    event_id: ctx.newId(),
    schema_version: 1,
    source: 'app',
    session_id: session.id,
    project_dir: ctx.projectDir(session),
    ts,
    redact_version: FIXTURE_REDACT_VERSION,
    payload: spec.payload ?? {},
    kind: 'user_action',
    action: spec.action,
    outcome: spec.outcome,
    confirmation: spec.confirmation,
  };
  if (spec.agentId !== undefined && spec.agentId !== null) {
    candidate.agent_id = spec.agentId;
    const type = session.agentTypes.get(spec.agentId);
    if (type !== undefined) candidate.agent_type = type;
  }
  if (spec.contentSha256 !== undefined) candidate.content_sha256 = spec.contentSha256;
  return NormalizedEventSchema.parse(candidate);
}
