// Metrics samples in the snake_case shape of @escritorio/db (typed by it, so a field added there breaks this file).
import type {
  AgentMetrics,
  MetricsV1 as DbMetricsV1,
  ProjectMetrics,
  Tokens,
} from '@escritorio/db';

const TS = '2026-10-27T21:00:00.000Z';
const TS2 = '2026-10-27T21:30:00.000Z';
const SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';

export const tokensDb: Tokens = {
  input: 1,
  output: 2,
  cache_creation: 3,
  cache_read: 4,
  total: 10,
};

export const agentDb: AgentMetrics = {
  agent_key: 'a7ef54b8dcf846b4e',
  agent_id: 'a7ef54b8dcf846b4e',
  agent_type: 'backend-api',
  name: 'backend-api',
  role: 'sub',
  area: 'backend',
  parent: 'main',
  start: TS,
  start_inferred: false,
  end: TS2,
  open: false,
  duration_ms: 1_800_000,
  elapsed_ms: null,
  tool_calls: 12,
  tool_errors: 1,
  error_rate: 1 / 12,
  interrupts: 0,
  messages: 3,
  tokens: tokensDb,
  tokens_subtree: tokensDb,
  tool_ms: 4_000,
  user_wait_ms: 0,
  user_waits: 0,
  open_waits: 0,
  paused_ms: 0,
  stopped_by_user: false,
  max_gap_ms: 30_000,
  max_gap_start: TS,
  max_gap_end: TS2,
  files_written: ['c:/repo/src/a.ts'],
  files_read: 4,
  correction_files: 0,
  correction_edits: 0,
  by_tool: { Bash: { calls: 3, errors: 1, total_ms: 900, max_ms: 500 } },
  by_category: {
    leitura: 9,
    escrita: 0,
    comando: 3,
    web: 0,
    delegacao: 0,
    interacao: 0,
    planejamento: 0,
    mcp: 0,
    outras: 0,
  },
  by_model: { 'claude-opus-5-5': tokensDb },
};

const totals = {
  agents: 2,
  team_agents: 2,
  visitors: 0,
  tool_calls: 12,
  tool_errors: 1,
  tokens: tokensDb,
  tokens_coverage: 1,
  user_wait_ms: 0,
};

const zeroKinds = {
  session_start: 1,
  prompt: 1,
  tool_start: 12,
  tool_end: 11,
  tool_error: 1,
  agent_start: 1,
  agent_end: 1,
  notification: 0,
  permission_request: 0,
  question: 0,
  stop: 1,
  compact: 0,
  session_end: 1,
  user_action: 2,
  usage: 8,
};

export const sessionMetricsDb: DbMetricsV1 = {
  version: 1,
  scope: 'session',
  session_id: SESSION,
  project_dir: 'C:\\repo',
  from: TS,
  to: TS2,
  duration_ms: 1_800_000,
  active: false,
  as_of: TS2,
  events: 40,
  events_by_kind: zeroKinds,
  events_by_source: { hook: 30, sdk: 0, transcript: 8, app: 2 },
  agents: { a7ef54b8dcf846b4e: agentDb, constructor: agentDb },
  tasks: [
    {
      task_key: 'toolu_01',
      task_id: 'O2-BE-03c.1',
      description: 'Contratos v1.2',
      level: 'sub',
      subagent_type: 'backend-api',
      caller: 'main',
      executor: 'a7ef54b8dcf846b4e',
      executor_type: 'backend-api',
      start: TS,
      end: TS2,
      status: 'completed',
      duration_ms: 1_800_000,
      executor_duration_ms: 1_790_000,
      wave_number: 2,
      tool_calls: 12,
      tool_errors: 1,
      tokens_subtree: null,
      correction_files: 0,
      correction_edits: 0,
    },
  ],
  waves: [
    {
      index: 1,
      id: 'w1',
      leads: ['lead-backend'],
      tasks: 1,
      start: TS,
      end: null,
      duration_ms: null,
      work_ms: null,
      parallelism: null,
      critical_lead: null,
      critical_path: [],
      tokens: null,
    },
  ],
  corrections: [{ agent: 'a7ef54b8dcf846b4e', agent_type: 'backend-api', files: ['c:/repo/x.ts'] }],
  reverifications: [{ agent: 'main', agent_type: null, command: 'pnpm test' }],
  internal_agents: [{ agent_id: 'a0000000000000000', end: null }],
  unfinished_tool_calls: 0,
  user_actions: { message: { queued: 1, delivered: 1 } },
  messages_delivered_ratio: 1,
  totals,
  by_model: { 'claude-opus-5-5': tokensDb },
  bottlenecks: {
    slowest_agents: [
      {
        key: 'a7ef54b8dcf846b4e',
        label: 'backend-api',
        value: 1_800_000,
        detail: { agent_type: 'backend-api', user_wait_ms: 0 },
      },
    ],
    slowest_tasks: [],
    most_corrected: [],
    most_errors: [],
    most_waiting: [],
    largest_gaps: [],
    slowest_tools: [],
  },
  freshness: { metrics_version: 2, computed_ms: 1_700_000_000_000, through_seq: 40, stale: false },
};

const projectDb: ProjectMetrics = {
  project_id: '019a2b3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
  sessions: 1,
  sessions_without_metrics: 0,
  stale_sessions: 0,
  first_ts: TS,
  last_ts: TS2,
  work_ms: 1_800_000.4,
  totals,
  waves: { count: 1, avg_duration_ms: null },
  by_agent_type: {
    'backend-api': {
      runs: 1,
      total_ms: 1_800_000,
      avg_ms: 1_800_000,
      p50_ms: 1_800_000,
      p95_ms: 1_800_000,
      share: 1,
    },
  },
  by_area: {
    backend: { agents: 1, tokens: null, tool_calls: 12, tool_errors: 1, duration_ms: 1_800_000 },
  },
  by_model: {},
  corrections: {
    correction_tasks: 0,
    correction_files: 0,
    by_agent_type: {
      'backend-api': { correction_files: 0, correction_edits: 0, correction_tasks: 0 },
    },
  },
  user_actions: {},
  messages_delivered_ratio: null,
  bottlenecks: { most_corrected: [], most_errors: [], most_waiting: [] },
  sessions_list: [
    {
      session_id: SESSION,
      from: TS,
      to: TS2,
      duration_ms: 1_800_000,
      active: false,
      events: 40,
      agents: 2,
      tool_calls: 12,
      tool_errors: 1,
      tokens: null,
      tokens_coverage: null,
      user_wait_ms: 0,
      waves: 1,
      stale: false,
    },
  ],
};

export const projectMetricsDb: DbMetricsV1 = { version: 1, scope: 'project', ...projectDb };

export const agentMetricsDb: DbMetricsV1 = {
  version: 1,
  scope: 'agent',
  session_id: SESSION,
  ...agentDb,
};

/** An agent still open (P-8, metricas.md v1.1): no end, `duration_ms` is the partial `as_of - start` (4.9 s here). */
export const openAgentDb: AgentMetrics = {
  ...agentDb,
  end: null,
  open: true,
  duration_ms: 4_900,
  elapsed_ms: 4_900,
};

export const openAgentMetricsDb: DbMetricsV1 = {
  version: 1,
  scope: 'agent',
  session_id: SESSION,
  ...openAgentDb,
};
