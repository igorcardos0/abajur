// Pure derivations of the metrics screen: rows of the charts from `MetricsV0`, per-lead grouping, tool categories and the
// task timeline from the events of a session. No React, no formatting of text.
import {
  AGENT_CATALOG,
  resolveAgent,
  type AgentArea,
  type IpcOutput,
  type NormalizedEvent,
} from '@escritorio/contracts';
import { balloonFor } from '@escritorio/core';

export type MetricsV0 = IpcOutput<'getMetrics'>;
export type Tokens = NonNullable<MetricsV0['tokens']>;

export interface AgentRow {
  readonly key: string;
  /** Catalog label ("UI"), or "Visitante". */
  readonly label: string;
  /** Technical name in mono ("frontend-ui"); null for the main thread. */
  readonly name: string | null;
  readonly area: AgentArea | null;
  readonly durationMs: number | null;
  readonly tokens: Tokens | null;
  readonly toolCalls: number;
  readonly errors: number;
}

export function totalTokens(tokens: Tokens): number {
  return tokens.input + tokens.output + tokens.cacheCreation + tokens.cacheRead;
}

const CATALOG = new Map(AGENT_CATALOG.map((entry) => [entry.name, entry]));

export function agentRows(metrics: MetricsV0): AgentRow[] {
  return metrics.agents.map((agent, index) => {
    const type = agent.agentType;
    const resolved = resolveAgent(type);
    const team = resolved.kind === 'team';
    return {
      key: agent.agentId ?? (type === null ? `main-${String(index)}` : `type-${type}`),
      label:
        type === null && agent.agentId === null ? resolveAgent('techlead').label : resolved.label,
      name: type,
      area: team ? resolved.area : null,
      durationMs: agent.durationMs,
      tokens: agent.tokens,
      toolCalls: agent.toolCalls,
      errors: agent.errors,
    };
  });
}

function addTokens(a: Tokens | null, b: Tokens | null): Tokens | null {
  if (a === null) return b;
  if (b === null) return a;
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheCreation: a.cacheCreation + b.cacheCreation,
    cacheRead: a.cacheRead + b.cacheRead,
  };
}

/** The tokens of each lead with the ones of its subagents (the lead of a sub comes from the catalog, `AgentEntry.lead`). */
export function groupByLead(rows: readonly AgentRow[]): AgentRow[] {
  const groups = new Map<string, AgentRow>();
  for (const row of rows) {
    const entry = row.name === null ? CATALOG.get('techlead') : CATALOG.get(row.name);
    const leadName = entry === undefined ? null : entry.role === 'sub' ? entry.lead : entry.name;
    const lead = leadName === null ? undefined : CATALOG.get(leadName);
    const key = lead?.name ?? row.key;
    const base = groups.get(key);
    const durationMs =
      base === undefined
        ? row.durationMs
        : base.durationMs === null && row.durationMs === null
          ? null
          : (base.durationMs ?? 0) + (row.durationMs ?? 0);
    groups.set(key, {
      key,
      label: lead?.label ?? row.label,
      name: lead?.name ?? row.name,
      area: lead?.area ?? row.area,
      durationMs,
      tokens: base === undefined ? row.tokens : addTokens(base.tokens, row.tokens),
      toolCalls: (base?.toolCalls ?? 0) + row.toolCalls,
      errors: (base?.errors ?? 0) + row.errors,
    });
  }
  return [...groups.values()];
}

/** Largest first; rows without a value ("indisponível") go to the end, keeping their order. */
export function sortDescending<T>(rows: readonly T[], value: (row: T) => number | null): T[] {
  return rows
    .map((row, index) => ({ row, index, v: value(row) }))
    .sort((a, b) => (b.v ?? -1) - (a.v ?? -1) || a.index - b.index)
    .map((x) => x.row);
}

// ---------------------------------------------------------------------------------------------- categories

/** Labels of `categories` in docs/design/ux/baloes.json (the dictionary the scene balloons use). */
export const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  read: 'Leitura',
  search: 'Busca',
  edit: 'Edição',
  command: 'Comando',
  test: 'Testes',
  build: 'Build',
  install: 'Dependências',
  lint: 'Lint e formato',
  typecheck: 'Tipos',
  git: 'Git',
  server: 'Servidor de dev',
  migration: 'Migração',
  docker: 'Contêiner',
  web: 'Web',
  delegate: 'Delegação',
  ask: 'Pergunta',
  plan: 'Plano',
  todo: 'Tarefas',
  message: 'Mensagem',
  skill: 'Skill',
  tools: 'Ferramentas',
  code: 'Código',
  monitor: 'Acompanhamento',
  worktree: 'Worktree',
  mcp: 'Conector (MCP)',
  unknown: 'Outra ferramenta',
};

export interface CategoryRow {
  readonly id: string;
  readonly label: string;
  readonly actions: number;
  readonly errors: number;
}

/** Actions (`tool_start` + `question`) and errors (`tool_error`) per category of the balloon dictionary. */
export function categoryRows(events: readonly NormalizedEvent[]): CategoryRow[] {
  const actions = new Map<string, number>();
  const errors = new Map<string, number>();
  for (const event of events) {
    if (event.kind !== 'tool_start' && event.kind !== 'question' && event.kind !== 'tool_error')
      continue;
    const out = balloonFor(
      {
        phase: event.kind === 'tool_error' ? 'tool-error' : 'tool',
        ...(event.tool === undefined ? {} : { tool: event.tool }),
        ...(event.target === undefined ? {} : { target: event.target }),
        projectDir: event.project_dir,
      },
      60,
    );
    const bucket = event.kind === 'tool_error' ? errors : actions;
    bucket.set(out.category, (bucket.get(out.category) ?? 0) + 1);
  }
  const ids = new Set([...actions.keys(), ...errors.keys()]);
  return sortDescending(
    [...ids].map((id) => ({
      id,
      label: CATEGORY_LABELS[id] ?? CATEGORY_LABELS.unknown ?? id,
      actions: actions.get(id) ?? 0,
      errors: errors.get(id) ?? 0,
    })),
    (row) => row.actions + row.errors * 0.001,
  );
}

// ---------------------------------------------------------------------------------------------- task timeline

export interface TaskBar {
  readonly key: string;
  readonly label: string;
  readonly name: string | null;
  readonly area: AgentArea | null;
  /** ms from the start of the session. */
  readonly startMs: number;
  /** ms from the start of the session; `null` = still running (the bar goes to the last event). */
  readonly endMs: number | null;
  readonly startIso: string;
}

/** One bar per agent, from `agent_start` to `agent_end` (the main thread from the session start to its end). */
export function taskBars(
  events: readonly NormalizedEvent[],
  from: string | null,
  to: string | null,
): TaskBar[] {
  if (from === null) return [];
  const origin = Date.parse(from);
  const starts = new Map<string, { at: string; type: string }>();
  const ends = new Map<string, string>();
  for (const event of events) {
    if (event.agent_id === undefined) continue;
    if (event.kind === 'agent_start')
      starts.set(event.agent_id, { at: event.ts, type: event.agent_type ?? '' });
    else if (event.kind === 'agent_end') ends.set(event.agent_id, event.ts);
  }
  const bars: TaskBar[] = [
    {
      key: 'main',
      label: resolveAgent('techlead').label,
      name: null,
      area: 'techlead',
      startMs: 0,
      endMs: to === null ? null : Date.parse(to) - origin,
      startIso: from,
    },
  ];
  for (const [agentId, start] of starts) {
    const resolved = resolveAgent(start.type);
    if (resolved.kind === 'visitor' && resolved.reason === 'internal') continue;
    const end = ends.get(agentId);
    bars.push({
      key: agentId,
      label: resolved.label,
      name: start.type,
      area: resolved.kind === 'team' ? resolved.area : null,
      startMs: Math.max(0, Date.parse(start.at) - origin),
      endMs: end === undefined ? null : Math.max(0, Date.parse(end) - origin),
      startIso: start.at,
    });
  }
  return bars.sort((a, b) => a.startMs - b.startMs);
}
