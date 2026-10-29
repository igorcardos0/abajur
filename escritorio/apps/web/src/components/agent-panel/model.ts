// Pure derivations of the agent panel from the events of the session (no React, no text formatting except the
// 60-character action phrase of the balloon dictionary, which is app text). The events come from the scene controller
// (`controller.events`: the session up to the clock position, already masked by the main), so the same code serves the live
// scene and the replay.
import {
  isJsonObject,
  type JsonObject,
  type JsonValue,
  type NormalizedEvent,
  type UserActionEvent,
} from '@escritorio/contracts';
import { balloonFor } from '@escritorio/core';

export const TIMELINE_PAGE_SIZE = 50;

const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const READ_TOOLS: ReadonlySet<string> = new Set(['Read']);
const SPAWN_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);

/** Events of one agent: its own thread (`agent_id`), or the main thread when `agentId` is `null`. */
export function eventsOfAgent(
  events: readonly NormalizedEvent[],
  agentId: string | null,
): NormalizedEvent[] {
  return events.filter((event) => (event.agent_id ?? null) === agentId);
}

export function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asText(value: JsonValue | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

/** `payload.tool_input` of a tool event, when it is an object. */
export function toolInputOf(event: NormalizedEvent): JsonObject | null {
  const input = event.payload.tool_input;
  return isRecord(input) ? input : null;
}

/** `payload.tool_response` of a tool event as display text (a string, or indented JSON), or `null`. */
export function toolOutputOf(event: NormalizedEvent): string | null {
  // Hooks: `tool_response` (PostToolUse) or `error` (PostToolUseFailure). SDK (R29): the `tool_result` block, whose
  // `content` is a string or a list of text blocks.
  const block = event.payload.block;
  const sdkContent = isJsonObject(block) ? block.content : undefined;
  const response = event.payload.tool_response ?? event.payload.error ?? sdkContent;
  if (response === undefined || response === null) return null;
  if (typeof response === 'string') return response;
  if (Array.isArray(response)) {
    const texts = response
      .map((part) => (isJsonObject(part) && typeof part.text === 'string' ? part.text : null))
      .filter((text): text is string => text !== null);
    if (texts.length > 0) return texts.join(String.fromCharCode(10));
  }
  return JSON.stringify(response, null, 2);
}

/** R29: the first line of a tool error, short, for the timeline row ("Erro em Bash: <resumo>"). */
export function errorSummaryOf(event: NormalizedEvent | null, max = 160): string | null {
  if (event?.kind !== 'tool_error') return null;
  const output = toolOutputOf(event);
  if (output === null) return null;
  const line = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== '');
  if (line === undefined) return null;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

// ---------------------------------------------------------------------------------------------- timeline

export type RowResult = 'ok' | 'error' | 'running' | 'none';

export interface TimelineRow {
  readonly id: string;
  readonly ts: string;
  readonly tsMs: number;
  readonly kind: 'tool' | 'question' | 'permission' | 'notification' | 'compact';
  readonly tool: string | null;
  /** Category id of `baloes.json` (read, edit, command...). */
  readonly category: string;
  /** Dictionary phrase, 60-character budget (app text, never agent content). */
  readonly actionText: string;
  readonly durationMs: number | null;
  readonly result: RowResult;
  readonly start: NormalizedEvent;
  readonly end: NormalizedEvent | null;
}

function phraseOf(event: NormalizedEvent, error: boolean): { text: string; category: string } {
  const out = balloonFor(
    {
      phase: error ? 'tool-error' : 'tool',
      ...(event.tool === undefined ? {} : { tool: event.tool }),
      ...(event.target === undefined ? {} : { target: event.target }),
      projectDir: event.project_dir,
    },
    60,
  );
  return { text: out.text ?? '', category: out.category };
}

/** One row per tool call (start joined with its end or error by `tool_use_id`), plus asks, permissions, notices and compacts. */
export function buildTimeline(agentEvents: readonly NormalizedEvent[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  const open = new Map<string, number>();
  for (const event of agentEvents) {
    switch (event.kind) {
      case 'tool_start': {
        const phrase = phraseOf(event, false);
        rows.push({
          id: event.tool_use_id ?? event.event_id,
          ts: event.ts,
          tsMs: Date.parse(event.ts),
          kind: 'tool',
          tool: event.tool ?? null,
          category: phrase.category,
          actionText: phrase.text,
          durationMs: null,
          result: 'running',
          start: event,
          end: null,
        });
        if (event.tool_use_id !== undefined) open.set(event.tool_use_id, rows.length - 1);
        break;
      }
      case 'tool_end':
      case 'tool_error': {
        const index = event.tool_use_id === undefined ? undefined : open.get(event.tool_use_id);
        const row = index === undefined ? undefined : rows[index];
        if (index !== undefined && row !== undefined) {
          const error = event.kind === 'tool_error';
          // The SDK reports the error without the tool name: the phrase takes it from the start of the call (R29).
          const phrase = error
            ? phraseOf(
                event.tool === undefined && row.tool !== null
                  ? { ...event, tool: row.tool }
                  : event,
                true,
              )
            : null;
          rows[index] = {
            ...row,
            durationMs: event.duration_ms ?? null,
            result: error ? 'error' : 'ok',
            end: event,
            ...(phrase === null ? {} : { actionText: phrase.text, category: phrase.category }),
          };
        }
        break;
      }
      case 'question':
      case 'permission_request':
      case 'notification':
      case 'compact': {
        const phrase = phraseOf(event, false);
        rows.push({
          id: event.event_id,
          ts: event.ts,
          tsMs: Date.parse(event.ts),
          kind:
            event.kind === 'permission_request'
              ? 'permission'
              : event.kind === 'question'
                ? 'question'
                : event.kind,
          tool: event.tool ?? null,
          category:
            event.kind === 'question'
              ? 'ask'
              : event.kind === 'permission_request'
                ? 'permission'
                : phrase.category,
          actionText: phrase.text,
          durationMs: event.duration_ms ?? null,
          result: 'none',
          start: event,
          end: null,
        });
        break;
      }
      default:
        break;
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------- files

export interface FileRow {
  readonly path: string;
  readonly count: number;
}

export interface TouchedFiles {
  readonly edited: FileRow[];
  readonly read: FileRow[];
}

function relativeTo(path: string, projectDir: string | null): string {
  if (projectDir === null) return path;
  const norm = (value: string) => value.replaceAll('\\', '/').replace(/\/+$/, '');
  const base = norm(projectDir);
  const full = norm(path);
  if (full.toLowerCase().startsWith(`${base.toLowerCase()}/`)) return full.slice(base.length + 1);
  return path;
}

/** `target` of the Read / Edit / Write / NotebookEdit / MultiEdit calls of the agent, relative to the project. */
export function touchedFiles(agentEvents: readonly NormalizedEvent[]): TouchedFiles {
  const edited = new Map<string, number>();
  const read = new Map<string, number>();
  for (const event of agentEvents) {
    if (event.kind !== 'tool_start' || event.tool === undefined || event.target === undefined)
      continue;
    const bucket = EDIT_TOOLS.has(event.tool) ? edited : READ_TOOLS.has(event.tool) ? read : null;
    if (bucket === null) continue;
    const path = relativeTo(event.target, event.project_dir);
    bucket.set(path, (bucket.get(path) ?? 0) + 1);
  }
  const rows = (map: Map<string, number>): FileRow[] =>
    [...map.entries()]
      .map(([path, count]) => ({ path, count }))
      .sort((a, b) => b.count - a.count || a.path.localeCompare(b.path));
  return { edited: rows(edited), read: rows(read) };
}

// ---------------------------------------------------------------------------------------------- task

export interface AgentTask {
  readonly description: string | null;
  readonly briefing: string | null;
}

/**
 * The `Agent` call that launched `agent` (description and prompt of its `tool_input`). Preferred link: the `tool_end` of
 * the parent that carries `spawned_agent_id`; while the agent still runs that link does not exist yet, so the latest `Agent`
 * call whose subagent type is this agent's type and that came before its `agent_start` is used.
 */
export function taskOf(
  events: readonly NormalizedEvent[],
  agentId: string | null,
  agentType: string | null,
): AgentTask | null {
  if (agentId === null) return null;
  let toolUseId: string | undefined;
  let startedAt: string | undefined;
  for (const event of events) {
    if (event.spawned_agent_id === agentId && event.tool_use_id !== undefined) {
      toolUseId = event.tool_use_id;
    }
    if (event.kind === 'agent_start' && event.agent_id === agentId) startedAt = event.ts;
  }
  let call: NormalizedEvent | undefined;
  for (const event of events) {
    if (event.kind !== 'tool_start' || event.tool === undefined || !SPAWN_TOOLS.has(event.tool))
      continue;
    if (toolUseId !== undefined) {
      if (event.tool_use_id === toolUseId) call = event;
    } else if (
      agentType !== null &&
      event.target === agentType &&
      (startedAt === undefined || event.ts <= startedAt)
    ) {
      call = event;
    }
  }
  if (call === undefined) return null;
  const input = toolInputOf(call);
  if (input === null) return { description: null, briefing: null };
  return { description: asText(input.description), briefing: asText(input.prompt) };
}

// ---------------------------------------------------------------------------------------------- trail

export interface TrailRow {
  readonly id: string;
  readonly tsMs: number;
  readonly action: UserActionEvent['action'];
  readonly outcome: UserActionEvent['outcome'];
  readonly confirmation: UserActionEvent['confirmation'];
  readonly automatic: boolean;
  readonly messageRef: string | null;
  readonly chars: number | null;
}

/** `user_action` events of the agent (what the user did to it), newest first. */
export function trailRows(agentEvents: readonly NormalizedEvent[]): TrailRow[] {
  const rows: TrailRow[] = [];
  for (const event of agentEvents) {
    if (event.kind !== 'user_action') continue;
    const ref = event.payload.message_ref;
    const chars = event.payload.chars;
    rows.push({
      id: event.event_id,
      tsMs: Date.parse(event.ts),
      action: event.action,
      outcome: event.outcome,
      confirmation: event.confirmation,
      automatic: event.payload.automatic === true,
      messageRef: typeof ref === 'string' ? ref : null,
      chars: typeof chars === 'number' ? chars : null,
    });
  }
  return rows.reverse();
}

/** The agent has an `agent_end` in its own thread (the main thread ends with the session). */
export function agentEnded(
  events: readonly NormalizedEvent[],
  agentId: string | null,
): { readonly endedAtMs: number } | null {
  if (agentId === null) return null;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event?.kind === 'agent_end' && event.agent_id === agentId) {
      return { endedAtMs: Date.parse(event.ts) };
    }
  }
  return null;
}
