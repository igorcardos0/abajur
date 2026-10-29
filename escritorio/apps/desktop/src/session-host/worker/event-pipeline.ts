// SDK stream -> normalized events (comum §11): `normalizeSdkMessage` / `normalizeSdkPermissionRequest` /
// `normalizeSdkSessionEnd` (source "sdk", UUIDv7 `event_id`, `usage` with tokens) -> `redactNormalizedEvent` ->
// `NormalizedEventSchema.parse`. Invalid input is dropped with a `log` that carries only a code, never content.
//
// End of session (O2-BE-03e.2, P-7): the SDK stream has no end-of-session message, so the host core calls
// `processSessionEnd` once per session when it ends (stopped, forced, iterator end/error, crash). It goes through the
// same normalize -> link -> dedup -> redact -> schema -> emit path as every other event; the payload is `{ reason }`.
//
// Deduplication by `dedupKey` in a bounded FIFO set (~10 000 keys): the SDK repeats `usage` once per content block
// and `system/init` once per turn (spike g4/g7). Keys of the form `event|<event_id>` are unique by construction and
// are not stored.
//
// Hierarchy (spike g7): the stream has no `parent_agent_id`. The owner of an `Agent`/`Task` tool call (the agent
// whose assistant message carried the `tool_use`, or the main thread) is remembered by `tool_use_id` (bounded map);
// when an `agent_start` (system/task_started) comes without `parent_agent_id`, it gets the owner's agent id. A
// subagent started from the main thread keeps no parent (the main thread has no agent id).
//
// C-18: the call that launched a subagent. The `agent_start` of the SDK names the `tool_use_id` of its `Agent` call;
// the result of that call (`tool_end`/`tool_error`, which the SDK reports without the tool name) then gets
// `spawned_agent_id` = the subagent, as the `PostToolUse` of the hooks does. With it (and the `tool_input` of the SDK
// `tool_start`, contracts normalize.ts) the panel of a lead finds its description and briefing.
//
// USO-04: `processUserPrompt` turns a user prompt the host handed to the SDK into a `prompt` event (main thread).
import {
  dedupKey,
  NormalizedEventSchema,
  normalizeSdkMessage,
  normalizeSdkPermissionRequest,
  normalizeSdkSessionEnd,
  normalizeSdkUserPrompt,
  type NormalizedEvent,
  type NormalizeResult,
  type SdkSessionEndReason,
} from '@escritorio/contracts';
import { REDACT_VERSION, redactNormalizedEvent } from '@escritorio/core/redact';

import type { Logger } from '../logger.ts';
import type { PermissionRequestInfo } from './interactions.ts';

export const DEFAULT_DEDUP_LIMIT = 10_000;
export const DEFAULT_HIERARCHY_LIMIT = 5_000;
const AGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);

export interface EventPipelineDeps {
  readonly now: () => number;
  /** UUIDv7 factory for `event_id`. */
  readonly uuid: () => string;
  /** `project_dir` of every event: the session folder. */
  readonly projectDir: string;
  readonly emit: (event: NormalizedEvent) => void;
  readonly log: Logger;
  readonly dedupLimit?: number;
  readonly hierarchyLimit?: number;
}

/** What the host core knows when a hosted session ends. */
export interface SessionEndInfo {
  readonly session_id: string;
  readonly reason: SdkSessionEndReason;
  /** USO-08: stable problem code when the session ended because of it (`AUTH_REQUIRED`). */
  readonly error_code?: string;
}

export interface EventPipeline {
  /** One SDK stream message. Returns how many events were emitted. Never throws. */
  process(message: unknown): number;
  /** A `canUseTool` request that became a card. Never throws. */
  processPermissionRequest(request: PermissionRequestInfo): number;
  /** The end of the hosted session (`session_end`, main thread). Never throws. */
  processSessionEnd(info: SessionEndInfo): number;
  /** USO-04: a user prompt handed to the SDK (`prompt`, main thread). Never throws. */
  processUserPrompt(info: { readonly session_id: string; readonly prompt: string }): number;
  /** Keys currently remembered (for tests). */
  readonly dedupSize: number;
}

/** Bounded FIFO set. */
class BoundedSet {
  private readonly items = new Set<string>();
  private readonly limit: number;

  constructor(limit: number) {
    this.limit = Math.max(1, limit);
  }

  has(key: string): boolean {
    return this.items.has(key);
  }

  add(key: string): void {
    this.items.add(key);
    while (this.items.size > this.limit) {
      const oldest = this.items.values().next();
      if (oldest.done === true) break;
      this.items.delete(oldest.value);
    }
  }

  get size(): number {
    return this.items.size;
  }
}

export function createEventPipeline(deps: EventPipelineDeps): EventPipeline {
  const seen = new BoundedSet(deps.dedupLimit ?? DEFAULT_DEDUP_LIMIT);
  /** `tool_use_id` of an Agent/Task call -> agent id of its owner (`null` = main thread). */
  const owners = new Map<string, string | null>();
  /** C-18: `tool_use_id` of an Agent/Task call -> agent id of the subagent it launched (from its `agent_start`). */
  const spawned = new Map<string, string>();
  const ownersLimit = Math.max(1, deps.hierarchyLimit ?? DEFAULT_HIERARCHY_LIMIT);

  const meta = () => ({
    ts: new Date(deps.now()).toISOString(),
    redact_version: REDACT_VERSION,
    project_dir: deps.projectDir,
    newEventId: deps.uuid,
  });

  const bounded = <V>(map: Map<string, V>, key: string, value: V): void => {
    map.delete(key);
    map.set(key, value);
    while (map.size > ownersLimit) {
      const oldest = map.keys().next();
      if (oldest.done === true) break;
      map.delete(oldest.value);
    }
  };
  const rememberOwner = (toolUseId: string, owner: string | null): void => {
    bounded(owners, toolUseId, owner);
  };

  const link = (event: NormalizedEvent): NormalizedEvent => {
    if (
      event.kind === 'tool_start' &&
      event.tool !== undefined &&
      AGENT_TOOLS.has(event.tool) &&
      event.tool_use_id !== undefined
    ) {
      rememberOwner(event.tool_use_id, event.agent_id ?? null);
    }
    if (
      event.kind === 'agent_start' &&
      event.tool_use_id !== undefined &&
      event.agent_id !== undefined &&
      owners.has(event.tool_use_id)
    ) {
      bounded(spawned, event.tool_use_id, event.agent_id);
    }
    if (
      (event.kind === 'tool_end' || event.kind === 'tool_error') &&
      event.spawned_agent_id === undefined &&
      event.tool_use_id !== undefined
    ) {
      const child = spawned.get(event.tool_use_id);
      if (child !== undefined) return { ...event, spawned_agent_id: child };
    }
    if (
      event.kind === 'agent_start' &&
      event.parent_agent_id === undefined &&
      event.tool_use_id !== undefined
    ) {
      const owner = owners.get(event.tool_use_id);
      if (owner !== undefined && owner !== null && owner !== event.agent_id) {
        return { ...event, parent_agent_id: owner };
      }
    }
    return event;
  };

  const handle = (result: NormalizeResult, source: string): number => {
    if (!result.ok) {
      deps.log.warn('event_invalid', { kind: source, code: result.code });
      return 0;
    }
    let emitted = 0;
    for (const raw of result.events) {
      const event = link(raw);
      const key = dedupKey(event);
      const unique = key.startsWith('event|');
      if (!unique && seen.has(key)) continue;
      let parsed: NormalizedEvent;
      try {
        const masked = redactNormalizedEvent(event);
        const checked = NormalizedEventSchema.safeParse(masked);
        if (!checked.success) {
          deps.log.warn('event_invalid', { kind: source, code: 'SCHEMA' });
          continue;
        }
        parsed = checked.data;
      } catch {
        deps.log.warn('event_invalid', { kind: source, code: 'REDACT' });
        continue;
      }
      if (!unique) seen.add(key);
      try {
        deps.emit(parsed);
        emitted += 1;
      } catch {
        deps.log.warn('event_emit_failed', { kind: source });
      }
    }
    return emitted;
  };

  return {
    process(message) {
      try {
        return handle(normalizeSdkMessage(message, meta()), 'sdk_message');
      } catch {
        deps.log.warn('event_invalid', { kind: 'sdk_message', code: 'EXCEPTION' });
        return 0;
      }
    },
    processPermissionRequest(request) {
      try {
        const normalized = normalizeSdkPermissionRequest(
          {
            session_id: request.session_id,
            toolName: request.toolName,
            input: request.input,
            toolUseID: request.toolUseID,
            requestId: request.requestId,
            agentID: request.agentID,
          },
          meta(),
        );
        return handle(normalized, 'permission_request');
      } catch {
        deps.log.warn('event_invalid', { kind: 'permission_request', code: 'EXCEPTION' });
        return 0;
      }
    },
    processSessionEnd(info) {
      try {
        const normalized = normalizeSdkSessionEnd(
          {
            session_id: info.session_id,
            reason: info.reason,
            ...(info.error_code === undefined ? {} : { error_code: info.error_code }),
          },
          meta(),
        );
        return handle(normalized, 'session_end');
      } catch {
        deps.log.warn('event_invalid', { kind: 'session_end', code: 'EXCEPTION' });
        return 0;
      }
    },
    processUserPrompt(info) {
      try {
        return handle(
          normalizeSdkUserPrompt({ session_id: info.session_id, prompt: info.prompt }, meta()),
          'user_prompt',
        );
      } catch {
        deps.log.warn('event_invalid', { kind: 'user_prompt', code: 'EXCEPTION' });
        return 0;
      }
    },
    get dedupSize() {
      return seen.size;
    },
  };
}
