import {
  EVENT_KINDS,
  EVENT_SOURCES,
  resolveAgent,
  type EventKind,
  type EventSource,
  type NormalizedEvent,
} from '../../../packages/contracts/src/index.ts';
import type { Truth } from './engine.ts';
import { isoTs } from './formats.ts';

/*
 * The aggregates of a fixture (`<name>.expected.json`). Two independent computations produce this shape:
 * - `truthSummary`: from the generator's model (what it simulated), written next to the fixture;
 * - `summarizeEvents`: recomputed from the JSONL only (what the ingestion would see), used by the validator.
 * Definitions (README "Definições das métricas"):
 * - agent key: `main` for the main thread (no `agent_id`), otherwise `agent_id`;
 * - tool_calls: PreToolUse events (`tool_start` + `question`) of the agent; tool_errors: `tool_error`;
 * - start/end: `agent_start`/`agent_end` (main: first `session_start` / `session_end`);
 * - tokens/messages: `usage` events deduplicated by `message_id` (the transcript repeats one per content block);
 * - files_written: distinct `target` of successful Write/Edit/NotebookEdit; files_read: distinct Read targets;
 * - parent: emitter of the `PostToolUse(Agent)` whose `spawned_agent_id` is the agent;
 * - wave: connected component of overlapping `Agent` calls of the main thread to leads; id = `O<n>` prefix of the
 *   call `description` (task id); start = first PreToolUse(Agent), end = last PostToolUse(Agent);
 * - correction: successful Edit/Write of a lead outside `<project>\docs\` (the lead only writes code when correcting);
 * - reverification: distinct (agent, command) where a QA agent re-runs with success a Bash/PowerShell command that
 *   failed earlier in the session.
 */

export interface TokenSummary {
  input: number;
  output: number;
  cache_creation: number;
  cache_read: number;
}

export interface AgentSummary {
  agent_id: string | null;
  agent_type: string | null;
  name: string;
  role: 'techlead' | 'lead' | 'sub' | 'visitor';
  parent: string | null;
  start: string;
  end: string;
  duration_ms: number;
  tool_calls: number;
  tool_errors: number;
  messages: number;
  tokens: TokenSummary;
  files_written: string[];
  files_read: number;
}

export interface WaveSummary {
  index: number;
  id: string;
  leads: string[];
  start: string;
  end: string;
  duration_ms: number;
}

export interface FixtureSummary {
  fixture: string;
  seed: number;
  scale: number;
  sessions: string[];
  events: number;
  first_ts: string;
  last_ts: string;
  kinds: Record<EventKind, number>;
  sources: Record<EventSource, number>;
  agents: Record<string, AgentSummary>;
  waves: WaveSummary[];
  corrections: { agent: string; agent_type: string | null; files: string[] }[];
  reverifications: { agent: string; agent_type: string | null; command: string }[];
  pending_tool_uses: { tool_use_id: string; agent: string; tool: string; reason: string }[];
  internal_agents: { agent_id: string; end: string }[];
  redacted_events: number;
  totals: {
    agents: number;
    team_agents: number;
    visitors: number;
    tool_calls: number;
    tool_errors: number;
    tokens: TokenSummary;
  };
}

export interface SummaryMeta {
  readonly fixture: string;
  readonly seed: number;
  readonly scale: number;
}

/** Code-unit order (never locale-dependent, so the output is identical on every machine). */
function cmp(x: string, y: string): number {
  return x < y ? -1 : x > y ? 1 : 0;
}

const WRITE_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit', 'NotebookEdit']);
const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell']);

function addTokens(into: TokenSummary, from: TokenSummary): void {
  into.input += from.input;
  into.output += from.output;
  into.cache_creation += from.cache_creation;
  into.cache_read += from.cache_read;
}

function emptyTokens(): TokenSummary {
  return { input: 0, output: 0, cache_creation: 0, cache_read: 0 };
}

function totals(agents: Record<string, AgentSummary>): FixtureSummary['totals'] {
  const list = Object.values(agents);
  const tokens = emptyTokens();
  for (const a of list) addTokens(tokens, a.tokens);
  return {
    agents: list.length,
    team_agents: list.filter((a) => a.role !== 'visitor').length,
    visitors: list.filter((a) => a.role === 'visitor').length,
    tool_calls: list.reduce((n, a) => n + a.tool_calls, 0),
    tool_errors: list.reduce((n, a) => n + a.tool_errors, 0),
    tokens,
  };
}

/** Agents ordered by start time, then key (deterministic). */
function ordered(map: Map<string, AgentSummary>): Record<string, AgentSummary> {
  const keys = [...map.keys()].sort((x, y) => {
    const a = map.get(x);
    const b = map.get(y);
    return cmp(a?.start ?? '', b?.start ?? '') || cmp(x, y);
  });
  const out: Record<string, AgentSummary> = {};
  for (const k of keys) {
    const v = map.get(k);
    if (v) out[k] = v;
  }
  return out;
}

// ------------------------------------------------------------------------------------- from the model

export function truthSummary(
  truth: Truth,
  meta: SummaryMeta & { sessions: string[]; events: number; firstTs: number; lastTs: number },
): FixtureSummary {
  const agents = new Map<string, AgentSummary>();
  const internal: FixtureSummary['internal_agents'] = [];
  for (const t of truth.agents.values()) {
    if (t.role === 'internal') {
      internal.push({ agent_id: t.key, end: isoTs(t.end) });
      continue;
    }
    agents.set(t.key, {
      agent_id: t.agentId,
      agent_type: t.agentType,
      name: t.name,
      role: t.role,
      parent: t.parent,
      start: isoTs(t.start),
      end: isoTs(t.end),
      duration_ms: t.end - t.start,
      tool_calls: t.toolCalls,
      tool_errors: t.toolErrors,
      messages: t.messages,
      tokens: { ...t.tokens },
      files_written: [...t.filesWritten].sort(),
      files_read: t.filesRead.size,
    });
  }
  const sorted = ordered(agents);
  const typeOf = (key: string): string | null => truth.agents.get(key)?.agentType ?? null;
  return {
    fixture: meta.fixture,
    seed: meta.seed,
    scale: meta.scale,
    sessions: meta.sessions,
    events: meta.events,
    first_ts: isoTs(meta.firstTs),
    last_ts: isoTs(meta.lastTs),
    kinds: { ...truth.kinds },
    sources: { ...truth.sources },
    agents: sorted,
    waves: truth.waves.map((w) => ({
      index: w.index,
      id: w.id,
      leads: [...w.leads],
      start: isoTs(w.start),
      end: isoTs(w.end),
      duration_ms: w.end - w.start,
    })),
    corrections: [...truth.corrections.entries()]
      .map(([agent, files]) => ({ agent, agent_type: typeOf(agent), files: [...files].sort() }))
      .sort((x, y) => cmp(x.agent, y.agent)),
    reverifications: truth.reverifications
      .map((r) => ({ agent: r.agentKey, agent_type: typeOf(r.agentKey), command: r.command }))
      .sort((x, y) => cmp(x.agent, y.agent) || cmp(x.command, y.command)),
    pending_tool_uses: truth.pending
      .map((p) => ({ tool_use_id: p.toolUseId, agent: p.agentKey, tool: p.tool, reason: p.reason }))
      .sort((x, y) => cmp(x.tool_use_id, y.tool_use_id)),
    internal_agents: internal.sort((x, y) => cmp(x.agent_id, y.agent_id)),
    redacted_events: truth.redactedEvents,
    totals: totals(sorted),
  };
}

// --------------------------------------------------------------------------------- from the events

interface Building {
  summary: AgentSummary;
  messageIds: Set<string>;
  written: Set<string>;
  read: Set<string>;
  hasStart: boolean;
}

const EPOCH = '1970-01-01T00:00:00.000Z';

/** Recomputes the aggregates from normalized events only (`pending` reasons come from the expected file). */
export function summarizeEvents(
  events: readonly NormalizedEvent[],
  meta: SummaryMeta,
  pendingReasons: ReadonlyMap<string, string>,
): FixtureSummary {
  const kinds = Object.fromEntries(EVENT_KINDS.map((k) => [k, 0])) as Record<EventKind, number>;
  const sources = Object.fromEntries(EVENT_SOURCES.map((s) => [s, 0])) as Record<
    EventSource,
    number
  >;
  const sessions: string[] = [];
  const agents = new Map<string, Building>();
  const internal: FixtureSummary['internal_agents'] = [];
  const parents = new Map<string, string>();
  const open = new Map<string, { agent: string; tool: string }>();
  const failed = new Set<string>();
  const corrections = new Map<string, Set<string>>();
  const reverifications: FixtureSummary['reverifications'] = [];
  const leadCalls: { start: number; end: number; lead: string; id: string | undefined }[] = [];
  const leadCallById = new Map<string, number>();
  let redacted = 0;
  let mainIsTechlead = false;

  const get = (e: NormalizedEvent): Building => {
    const key = e.agent_id ?? 'main';
    let b = agents.get(key);
    if (!b) {
      b = {
        summary: {
          agent_id: e.agent_id ?? null,
          agent_type: e.agent_id === undefined ? null : (e.agent_type ?? null),
          name: key === 'main' ? 'main' : (e.agent_type ?? ''),
          role: 'visitor',
          parent: null,
          start: EPOCH,
          end: EPOCH,
          duration_ms: 0,
          tool_calls: 0,
          tool_errors: 0,
          messages: 0,
          tokens: emptyTokens(),
          files_written: [],
          files_read: 0,
        },
        messageIds: new Set(),
        written: new Set(),
        read: new Set(),
        hasStart: false,
      };
      agents.set(key, b);
    }
    if (b.summary.agent_type === null && e.agent_id !== undefined && e.agent_type !== undefined)
      b.summary.agent_type = e.agent_type;
    return b;
  };

  for (const e of events) {
    kinds[e.kind] += 1;
    sources[e.source] += 1;
    if (!sessions.includes(e.session_id)) sessions.push(e.session_id);
    if (JSON.stringify(e).includes('[REDACTED:')) redacted += 1;
    if (e.source === 'app') continue;
    const key = e.agent_id ?? 'main';
    const tsMs = Date.parse(e.ts);

    if (e.kind === 'agent_end' && e.agent_type === '' && !agents.get(key)?.hasStart) {
      internal.push({ agent_id: key, end: e.ts });
      continue;
    }
    const b = get(e);
    const s = b.summary;
    switch (e.kind) {
      case 'session_start':
        if (key === 'main' && !b.hasStart) {
          s.start = e.ts;
          b.hasStart = true;
        }
        break;
      case 'session_end':
        if (key === 'main') s.end = e.ts;
        break;
      case 'prompt': {
        const prompt = e.payload.prompt;
        if (key === 'main' && typeof prompt === 'string' && prompt.startsWith('/techlead'))
          mainIsTechlead = true;
        break;
      }
      case 'agent_start':
        s.start = e.ts;
        b.hasStart = true;
        break;
      case 'agent_end':
        s.end = e.ts;
        break;
      case 'tool_start':
      case 'question':
        s.tool_calls += 1;
        if (e.tool_use_id !== undefined)
          open.set(e.tool_use_id, { agent: key, tool: e.tool ?? '' });
        if (key === 'main' && e.tool === 'Agent' && e.target !== undefined && e.tool_use_id) {
          const resolved = resolveAgent(e.target);
          if (resolved.kind === 'team' && resolved.role === 'lead') {
            const input = e.payload.tool_input;
            const description =
              typeof input === 'object' && input !== null && !Array.isArray(input)
                ? input.description
                : undefined;
            const match = typeof description === 'string' ? /^(O\d+)-/.exec(description) : null;
            leadCallById.set(e.tool_use_id, leadCalls.length);
            leadCalls.push({ start: tsMs, end: tsMs, lead: e.target, id: match?.[1] });
          }
        }
        break;
      case 'tool_end':
      case 'tool_error': {
        if (e.tool_use_id !== undefined) open.delete(e.tool_use_id);
        if (e.kind === 'tool_error') {
          s.tool_errors += 1;
          if (e.tool !== undefined && SHELL_TOOLS.has(e.tool) && e.target !== undefined)
            failed.add(e.target);
          break;
        }
        if (e.spawned_agent_id !== undefined) parents.set(e.spawned_agent_id, key);
        if (e.tool_use_id !== undefined) {
          const idx = leadCallById.get(e.tool_use_id);
          const call = idx === undefined ? undefined : leadCalls[idx];
          if (call) call.end = tsMs;
        }
        if (e.tool !== undefined && e.target !== undefined) {
          if (WRITE_TOOLS.has(e.tool)) {
            b.written.add(e.target);
            const resolved = resolveAgent(e.agent_type);
            const docs = `${e.project_dir ?? ''}\\docs\\`;
            if (
              resolved.kind === 'team' &&
              resolved.role === 'lead' &&
              !e.target.startsWith(docs)
            ) {
              const set = corrections.get(key) ?? new Set<string>();
              set.add(e.target);
              corrections.set(key, set);
            }
          } else if (e.tool === 'Read') {
            b.read.add(e.target);
          } else if (SHELL_TOOLS.has(e.tool) && failed.has(e.target)) {
            const resolved = resolveAgent(e.agent_type);
            const target = e.target;
            const already = reverifications.some((r) => r.agent === key && r.command === target);
            if (resolved.kind === 'team' && resolved.area === 'qa' && !already)
              reverifications.push({
                agent: key,
                agent_type: e.agent_type ?? null,
                command: target,
              });
          }
        }
        break;
      }
      case 'usage': {
        const id = e.message_id;
        if (e.usage && (id === undefined || !b.messageIds.has(id))) {
          if (id !== undefined) b.messageIds.add(id);
          s.messages += 1;
          s.tokens.input += e.usage.input_tokens;
          s.tokens.output += e.usage.output_tokens;
          s.tokens.cache_creation += e.usage.cache_creation_input_tokens;
          s.tokens.cache_read += e.usage.cache_read_input_tokens;
        }
        break;
      }
      default:
        break;
    }
  }

  const finished = new Map<string, AgentSummary>();
  for (const [key, b] of agents) {
    const s = b.summary;
    if (key === 'main') {
      s.name = mainIsTechlead ? 'techlead' : 'main';
      s.role = mainIsTechlead ? 'techlead' : 'visitor';
    } else {
      const resolved = resolveAgent(s.agent_type);
      s.name = s.agent_type ?? '';
      s.role =
        resolved.kind === 'team'
          ? resolved.role === 'techlead'
            ? 'techlead'
            : resolved.role
          : 'visitor';
      s.parent = parents.get(key) ?? null;
    }
    s.duration_ms = Date.parse(s.end) - Date.parse(s.start);
    s.files_written = [...b.written].sort();
    s.files_read = b.read.size;
    finished.set(key, s);
  }

  // Waves: connected components of overlapping lead calls of the main thread.
  leadCalls.sort((x, y) => x.start - y.start);
  const waves: WaveSummary[] = [];
  let current: { start: number; end: number; leads: string[]; id: string | undefined } | undefined;
  for (const call of leadCalls) {
    if (current && call.start <= current.end) {
      current.end = Math.max(current.end, call.end);
      current.leads.push(call.lead);
    } else {
      if (current) waves.push(toWave(current, waves.length + 1));
      current = { start: call.start, end: call.end, leads: [call.lead], id: call.id };
    }
  }
  if (current) waves.push(toWave(current, waves.length + 1));

  const sorted = ordered(finished);
  const firstTs = events[0]?.ts ?? EPOCH;
  const lastTs = events[events.length - 1]?.ts ?? EPOCH;
  return {
    fixture: meta.fixture,
    seed: meta.seed,
    scale: meta.scale,
    sessions,
    events: events.length,
    first_ts: firstTs,
    last_ts: lastTs,
    kinds,
    sources,
    agents: sorted,
    waves,
    corrections: [...corrections.entries()]
      .map(([agent, files]) => ({
        agent,
        agent_type: finished.get(agent)?.agent_type ?? null,
        files: [...files].sort(),
      }))
      .sort((x, y) => cmp(x.agent, y.agent)),
    reverifications: reverifications.sort(
      (x, y) => cmp(x.agent, y.agent) || cmp(x.command, y.command),
    ),
    pending_tool_uses: [...open.entries()]
      .map(([id, o]) => ({
        tool_use_id: id,
        agent: o.agent,
        tool: o.tool,
        reason: pendingReasons.get(id) ?? 'unexpected',
      }))
      .sort((x, y) => cmp(x.tool_use_id, y.tool_use_id)),
    internal_agents: internal.sort((x, y) => cmp(x.agent_id, y.agent_id)),
    redacted_events: redacted,
    totals: totals(sorted),
  };
}

function toWave(
  w: { start: number; end: number; leads: string[]; id: string | undefined },
  index: number,
): WaveSummary {
  return {
    index,
    id: w.id ?? `W${String(index)}`,
    leads: w.leads,
    start: isoTs(w.start),
    end: isoTs(w.end),
    duration_ms: w.end - w.start,
  };
}
