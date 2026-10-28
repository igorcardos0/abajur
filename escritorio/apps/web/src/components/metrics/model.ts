// Pure derivations of the metrics screen from `MetricsV1` (`getMetricsV1`, contract v1.2): the tiles, the rows of the
// charts, the per-lead grouping, the tool categories (M-07) and the task timeline (M-03, M-04), the bottlenecks (M-15).
// No React, no formatting of text. "Unavailable" stays `null`, never 0.
import {
  AGENT_CATALOG,
  TOOL_CATEGORIES,
  resolveAgent,
  type AgentArea,
  type IpcOutput,
} from '@escritorio/contracts';

export type MetricsV1 = IpcOutput<'getMetricsV1'>;
export type SessionMetricsV1 = Extract<MetricsV1, { scope: 'session' }>;
export type ProjectMetricsV1 = Extract<MetricsV1, { scope: 'project' }>;
export type AgentMetricsV1 = SessionMetricsV1['agents'][string];
export type RankedV1 = SessionMetricsV1['bottlenecks']['slowestAgents'][number];
export type Tokens = NonNullable<SessionMetricsV1['totals']['tokens']>;
export type ToolCategory = (typeof TOOL_CATEGORIES)[number];

export function totalTokens(tokens: Tokens): number {
  return tokens.total;
}

// ---------------------------------------------------------------------------------------------- tiles

/**
 * The aggregate behind this result is behind the events (the main is still deriving it): the screen re-reads soon instead of
 * waiting for the next live refresh, and a missing figure reads "calculando", not "not informed" (QA-204).
 */
export function isStale(metrics: MetricsV1): boolean {
  if (metrics.scope === 'session') return metrics.freshness.stale;
  if (metrics.scope === 'project') return metrics.staleSessions > 0;
  return false;
}

export interface Overview {
  /** Session: from the first to the last event. Project: time worked (sum of the sessions). */
  readonly durationMs: number | null;
  readonly tokens: Tokens | null;
  readonly toolCalls: number;
  readonly errors: number;
  /** Nothing was read for this scope (a session without events, a project without computed sessions). */
  readonly allUnavailable: boolean;
}

export function overviewOf(metrics: SessionMetricsV1 | ProjectMetricsV1): Overview {
  if (metrics.scope === 'session') {
    const none = metrics.events === 0;
    return {
      durationMs: none ? null : metrics.durationMs,
      tokens: metrics.totals.tokens,
      toolCalls: metrics.totals.toolCalls,
      errors: metrics.totals.toolErrors,
      allUnavailable: none,
    };
  }
  const none = metrics.sessions === 0;
  return {
    durationMs: none ? null : metrics.workMs,
    tokens: metrics.totals.tokens,
    toolCalls: metrics.totals.toolCalls,
    errors: metrics.totals.toolErrors,
    allUnavailable: none,
  };
}

// ---------------------------------------------------------------------------------------------- agents

export interface AgentRow {
  readonly key: string;
  /** Catalog label ("UI"), "TechLead", the area name, or "Visitante". */
  readonly label: string;
  /** Technical name in mono ("frontend-ui"); null for the main thread and for areas. */
  readonly name: string | null;
  readonly area: AgentArea | null;
  readonly durationMs: number | null;
  /**
   * The agent has not ended (`open` of the metrics, v1.1 P-8): `durationMs` is partial, measured up to `asOf`, and the
   * screen says "em andamento". Always false for the roll-ups by type and by area (closed runs only).
   */
  readonly open: boolean;
  readonly tokens: Tokens | null;
  readonly toolCalls: number;
  readonly errors: number;
}

const CATALOG = new Map(AGENT_CATALOG.map((entry) => [entry.name, entry]));
const TECHLEAD = resolveAgent('techlead');

/** Label, technical name and area of an agent of the v1 metrics (the main thread is the TechLead or a visitor). */
export function identityOf(agent: Pick<AgentMetricsV1, 'agentId' | 'agentType' | 'role'>): {
  readonly label: string;
  readonly name: string | null;
  readonly area: AgentArea | null;
} {
  if (agent.agentId === null) {
    if (agent.role === 'techlead')
      return {
        label: TECHLEAD.label,
        name: null,
        area: TECHLEAD.kind === 'team' ? TECHLEAD.area : null,
      };
    return { label: resolveAgent(null).label, name: null, area: null };
  }
  const resolved = resolveAgent(agent.agentType);
  return {
    label: resolved.label,
    name: agent.agentType,
    area: resolved.kind === 'team' ? resolved.area : null,
  };
}

/** Labels of the agent types (project scope). */
export function typeIdentity(agentType: string): {
  readonly label: string;
  readonly area: AgentArea | null;
} {
  const resolved = resolveAgent(agentType);
  return { label: resolved.label, area: resolved.kind === 'team' ? resolved.area : null };
}

/** One row per agent of the session, in start order. */
export function agentRows(metrics: SessionMetricsV1): AgentRow[] {
  return Object.values(metrics.agents).map((agent) => {
    const who = identityOf(agent);
    return {
      key: agent.agentKey,
      ...who,
      durationMs: agent.durationMs,
      open: agent.open,
      tokens: agent.tokens,
      toolCalls: agent.toolCalls,
      errors: agent.toolErrors,
    };
  });
}

/** Project scope, duration: one row per agent type of the team (closed runs, M-15d). Tokens are not per type. */
export function typeRows(metrics: ProjectMetricsV1): AgentRow[] {
  return Object.entries(metrics.byAgentType).map(([type, stat]) => {
    const who = typeIdentity(type);
    return {
      key: `type-${type}`,
      label: who.label,
      name: type,
      area: who.area,
      durationMs: stat.runs === 0 ? null : stat.totalMs,
      open: false,
      tokens: null,
      toolCalls: 0,
      errors: 0,
    };
  });
}

const AREAS: ReadonlySet<string> = new Set<AgentArea>([
  'techlead',
  'frontend',
  'backend',
  'dados',
  'infra',
  'design',
  'qa',
  'seguranca',
  'mobile',
]);

/** Project scope, tokens: one row per area (`byArea`). `areaName` gives the label of an area. */
export function areaRows(
  metrics: ProjectMetricsV1,
  areaName: (area: AgentArea) => string,
): AgentRow[] {
  return Object.entries(metrics.byArea).flatMap(([area, stat]) => {
    if (!AREAS.has(area)) return [];
    const id = area as AgentArea;
    return [
      {
        key: `area-${area}`,
        label: areaName(id),
        name: null,
        area: id,
        durationMs: stat.durationMs,
        open: false,
        tokens: stat.tokens,
        toolCalls: stat.toolCalls,
        errors: stat.toolErrors,
      },
    ];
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
    total: a.total + b.total,
  };
}

/** The tokens of each lead with the ones of its subagents (the lead of a sub comes from the catalog, `AgentEntry.lead`). */
export function groupByLead(rows: readonly AgentRow[]): AgentRow[] {
  const groups = new Map<string, AgentRow>();
  for (const row of rows) {
    const entry = row.name === null ? undefined : CATALOG.get(row.name);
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
      // One agent still working makes the sum of its lead partial too.
      open: (base?.open ?? false) || row.open,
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

/**
 * Labels of the scene balloon categories (docs/design/ux/baloes.json). Kept for the agent panel timeline (front C); the
 * metrics screen uses the M-07 categories of the v1 metrics instead (`categoryRows`).
 */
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

/**
 * The fixed table of M-07 (docs/dados/metricas.md): tool -> category. `byCategory` of the v1 metrics only counts calls,
 * so the errors per category are the `byTool[tool].errors` grouped by this same table.
 */
const CATEGORY_OF_TOOL: ReadonlyMap<string, ToolCategory> = new Map([
  ['Read', 'leitura'],
  ['Glob', 'leitura'],
  ['Grep', 'leitura'],
  ['NotebookRead', 'leitura'],
  ['Write', 'escrita'],
  ['Edit', 'escrita'],
  ['NotebookEdit', 'escrita'],
  ['Bash', 'comando'],
  ['PowerShell', 'comando'],
  ['WebFetch', 'web'],
  ['WebSearch', 'web'],
  ['Agent', 'delegacao'],
  ['Task', 'delegacao'],
  ['AskUserQuestion', 'interacao'],
  ['TodoWrite', 'planejamento'],
  ['ExitPlanMode', 'planejamento'],
  ['EnterPlanMode', 'planejamento'],
]);

export function categoryOfTool(tool: string): ToolCategory {
  if (tool.startsWith('mcp__')) return 'mcp';
  return CATEGORY_OF_TOOL.get(tool) ?? 'outras';
}

export interface CategoryRow {
  readonly id: ToolCategory;
  readonly actions: number;
  readonly errors: number;
}

/** Actions (`byCategory`) and errors (`byTool` grouped by M-07) per category, over the agents of the session. */
export function categoryRows(metrics: SessionMetricsV1): CategoryRow[] {
  const actions = new Map<ToolCategory, number>();
  const errors = new Map<ToolCategory, number>();
  for (const agent of Object.values(metrics.agents)) {
    for (const id of TOOL_CATEGORIES) {
      const n = agent.byCategory[id];
      if (n !== undefined && n > 0) actions.set(id, (actions.get(id) ?? 0) + n);
    }
    for (const [tool, stat] of Object.entries(agent.byTool)) {
      if (stat.errors === 0) continue;
      const id = categoryOfTool(tool);
      errors.set(id, (errors.get(id) ?? 0) + stat.errors);
    }
  }
  const ids = TOOL_CATEGORIES.filter((id) => actions.has(id) || errors.has(id));
  return sortDescending(
    ids.map((id) => ({ id, actions: actions.get(id) ?? 0, errors: errors.get(id) ?? 0 })),
    (row) => row.actions + row.errors * 0.001,
  );
}

// ---------------------------------------------------------------------------------------------- task timeline

export interface TaskBar {
  readonly key: string;
  readonly label: string;
  readonly name: string | null;
  readonly area: AgentArea | null;
  /** `tool_input.description` of the call (agent content: render with PlainText), or the task id. */
  readonly task: string | null;
  /** Wave number (M-04); `null` = outside any wave. */
  readonly wave: number | null;
  /** ms from the start of the session. */
  readonly startMs: number;
  /** ms from the start of the session; `null` = still running (the bar goes to the last event). */
  readonly endMs: number | null;
  readonly startIso: string;
}

const since = (origin: number, iso: string): number => Math.max(0, Date.parse(iso) - origin);

/**
 * The bars of the task timeline: the main thread for the whole session, then one bar per task (M-03, from the call to its
 * return) ordered by wave and start (tasks outside a wave last). A session without tasks shows one bar per agent instead.
 */
export function taskBars(metrics: SessionMetricsV1): TaskBar[] {
  if (metrics.events === 0) return [];
  const origin = Date.parse(metrics.from);
  const main = metrics.agents.main;
  const bars: TaskBar[] = [];
  if (main !== undefined) {
    const who = identityOf(main);
    bars.push({
      key: 'main',
      ...who,
      task: null,
      wave: null,
      startMs: since(origin, main.start),
      endMs: main.end === null ? null : since(origin, main.end),
      startIso: main.start,
    });
  }
  const tasks =
    metrics.tasks.length > 0
      ? metrics.tasks.map((task): TaskBar => {
          const type = task.executorType ?? task.subagentType;
          const who =
            type === null ? { label: resolveAgent(null).label, area: null } : typeIdentity(type);
          return {
            key: task.taskKey,
            label: who.label,
            name: type,
            area: who.area,
            task: task.taskId ?? task.description,
            wave: task.waveNumber,
            startMs: since(origin, task.start),
            endMs: task.end === null ? null : since(origin, task.end),
            startIso: task.start,
          };
        })
      : Object.values(metrics.agents)
          .filter((agent) => agent.agentId !== null)
          .map((agent): TaskBar => {
            const who = identityOf(agent);
            return {
              key: agent.agentKey,
              ...who,
              task: null,
              wave: null,
              startMs: since(origin, agent.start),
              endMs: agent.end === null ? null : since(origin, agent.end),
              startIso: agent.start,
            };
          });
  const order = (bar: TaskBar): number => bar.wave ?? Number.MAX_SAFE_INTEGER;
  tasks.sort((a, b) => order(a) - order(b) || a.startMs - b.startMs);
  return [...bars, ...tasks];
}

// ---------------------------------------------------------------------------------------------- bottlenecks

export interface SlowItem {
  readonly key: string;
  readonly label: string;
  readonly name: string | null;
  /** Agent content (task description or id): render with PlainText. */
  readonly task: string | null;
  readonly valueMs: number;
  /** Project scope: the value is an average per run. */
  readonly average: boolean;
  /** Instant for "Ver no replay" (session scope only). */
  readonly at: string | null;
}

export interface CountItem {
  readonly key: string;
  readonly label: string;
  readonly name: string | null;
  readonly value: number;
  readonly at: string | null;
  /** Session of the item (project scope), for the replay link. */
  readonly sessionId: string | null;
}

export type StuckReason = 'waiting' | 'pause' | 'gap';

export interface StuckItem {
  readonly key: string;
  readonly label: string;
  readonly name: string | null;
  readonly reason: StuckReason;
  readonly valueMs: number;
  readonly at: string | null;
  readonly sessionId: string | null;
}

export interface Bottlenecks {
  readonly slowest: SlowItem[];
  readonly corrected: CountItem[];
  readonly errors: CountItem[];
  readonly stuck: StuckItem[];
}

const BOTTLENECK_ITEMS = 5;

const str = (detail: RankedV1['detail'], key: string): string | null => {
  const value = detail?.[key];
  return typeof value === 'string' ? value : null;
};
const num = (detail: RankedV1['detail'], key: string): number | null => {
  const value = detail?.[key];
  return typeof value === 'number' ? value : null;
};

/** M-15 of a session: slowest tasks (else agents), most corrected, most errors, and where it got stuck. */
export function sessionBottlenecks(metrics: SessionMetricsV1): Bottlenecks {
  const agentOf = (key: string): AgentMetricsV1 | undefined => metrics.agents[key];
  const who = (key: string) => {
    const agent = agentOf(key);
    return agent === undefined ? { label: key, name: null } : identityOf(agent);
  };
  const tasks = new Map(metrics.tasks.map((task) => [task.taskKey, task]));
  const b = metrics.bottlenecks;
  const slowest: SlowItem[] =
    b.slowestTasks.length > 0
      ? b.slowestTasks.slice(0, BOTTLENECK_ITEMS).map((item) => {
          const task = tasks.get(item.key);
          const type = task?.executorType ?? str(item.detail, 'executorType');
          const id = type === null ? { label: resolveAgent(null).label } : typeIdentity(type);
          return {
            key: item.key,
            label: id.label,
            name: type,
            task: task === undefined ? item.label : (task.taskId ?? task.description),
            valueMs: item.value,
            average: false,
            at: task?.start ?? null,
          };
        })
      : b.slowestAgents.slice(0, BOTTLENECK_ITEMS).map((item) => ({
          key: item.key,
          ...who(item.key),
          task: null,
          valueMs: item.value,
          average: false,
          at: agentOf(item.key)?.start ?? null,
        }));
  const counted = (items: readonly RankedV1[]): CountItem[] =>
    items.slice(0, BOTTLENECK_ITEMS).map((item) => ({
      key: item.key,
      ...who(item.key),
      value: item.value,
      at: agentOf(item.key)?.start ?? null,
      sessionId: metrics.sessionId,
    }));
  const stuck: StuckItem[] = [
    ...b.mostWaiting.map((item): StuckItem => {
      const paused = num(item.detail, 'pausedMs') ?? 0;
      const waited = num(item.detail, 'userWaitMs') ?? 0;
      return {
        key: `wait-${item.key}`,
        ...who(item.key),
        reason: paused > waited ? 'pause' : 'waiting',
        valueMs: item.value,
        at: agentOf(item.key)?.start ?? null,
        sessionId: metrics.sessionId,
      };
    }),
    ...b.largestGaps.map((item): StuckItem => ({
      key: `gap-${item.key}`,
      ...who(item.key),
      reason: 'gap',
      valueMs: item.value,
      at: str(item.detail, 'from') ?? agentOf(item.key)?.maxGapStart ?? null,
      sessionId: metrics.sessionId,
    })),
  ]
    .sort((a, b2) => b2.valueMs - a.valueMs)
    .slice(0, BOTTLENECK_ITEMS);
  return {
    slowest,
    corrected: counted(b.mostCorrected),
    errors: counted(b.mostErrors),
    stuck,
  };
}

/** M-15 of a project: slowest agent types (average per run), most corrected, most errors, most waiting. */
export function projectBottlenecks(metrics: ProjectMetricsV1): Bottlenecks {
  const slowest = Object.entries(metrics.byAgentType)
    .flatMap(([type, stat]): SlowItem[] =>
      stat.avgMs === null
        ? []
        : [
            {
              key: `type-${type}`,
              label: typeIdentity(type).label,
              name: type,
              task: null,
              valueMs: stat.avgMs,
              average: true,
              at: null,
            },
          ],
    )
    .sort((a, b) => b.valueMs - a.valueMs)
    .slice(0, BOTTLENECK_ITEMS);
  const who = (item: RankedV1) => {
    const type = str(item.detail, 'agentType');
    if (type !== null) {
      const id = typeIdentity(type);
      return { label: id.label, name: type };
    }
    return item.label === 'techlead'
      ? { label: TECHLEAD.label, name: null }
      : { label: resolveAgent(null).label, name: null };
  };
  const counted = (items: readonly RankedV1[]): CountItem[] =>
    items.slice(0, BOTTLENECK_ITEMS).map((item) => ({
      key: item.key,
      ...who(item),
      value: item.value,
      at: null,
      sessionId: str(item.detail, 'sessionId'),
    }));
  return {
    slowest,
    corrected: counted(metrics.bottlenecks.mostCorrected),
    errors: counted(metrics.bottlenecks.mostErrors),
    stuck: metrics.bottlenecks.mostWaiting.slice(0, BOTTLENECK_ITEMS).map((item) => ({
      key: `wait-${item.key}`,
      ...who(item),
      reason: 'waiting' as const,
      valueMs: item.value,
      at: null,
      sessionId: str(item.detail, 'sessionId'),
    })),
  };
}
