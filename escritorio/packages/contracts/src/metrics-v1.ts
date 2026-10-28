import { z } from 'zod';
import { EVENT_KINDS, EVENT_SOURCES, SessionIdSchema, UtcTimestampSchema } from './events.ts';
import { FORBIDDEN_KEYS } from './json.ts';

/**
 * Metrics v1 (contract IPC v1.2, pedido P-1 of docs/techlead/pedidos/O1-DA-01.md). Field-for-field the shapes of
 * `packages/db/src/metrics/types.ts` (docs/dados/metricas.md §5) converted to camelCase at the IPC boundary. Only field
 * names change case: keys of records (agent keys, tool names, event kinds, model ids, action names, agent types,
 * areas) are data and stay as they are. "Unavailable" is always `null`, never 0 (metricas.md convention 5).
 */

const MAX_TEXT = 65_536;
const MAX_LIST = 1_000;
const text = (max = MAX_TEXT) => z.string().max(max);
const list = <T extends z.ZodType>(item: T, max = MAX_LIST) => z.array(item).max(max);
const count = z.int().nonnegative();
/** Durations, sums and ratios: finite numbers (percentiles and averages may be fractional). */
const num = z.number();
const Timestamp = UtcTimestampSchema;

/** Record key from data: bounded and never a prototype-polluting name (SR-042). */
export const MetricsKeySchema = z
  .string()
  .min(1)
  .max(256)
  .refine((k) => !FORBIDDEN_KEYS.has(k), { message: 'forbidden key' });

/** A record with data keys, at most `max` entries. */
function dict<T extends z.ZodType>(value: T, max = MAX_LIST) {
  return z
    .record(MetricsKeySchema, value)
    .refine((o) => Object.keys(o).length <= max, { message: `at most ${String(max)} entries` });
}

export const TokensV1Schema = z.strictObject({
  input: count,
  output: count,
  cacheCreation: count,
  cacheRead: count,
  total: count,
});

export const AGENT_ROLE_METRICS = ['techlead', 'lead', 'sub', 'visitor'] as const;
export const TASK_LEVELS = ['lead', 'sub', 'adhoc'] as const;
export const TASK_STATUSES = ['completed', 'async', 'error', 'open'] as const;
/** Tool categories of M-07 (fixed list). */
export const TOOL_CATEGORIES = [
  'leitura',
  'escrita',
  'comando',
  'web',
  'delegacao',
  'interacao',
  'planejamento',
  'mcp',
  'outras',
] as const;

export const ToolStatSchema = z.strictObject({
  calls: count,
  errors: count,
  totalMs: num.nullable(),
  maxMs: num.nullable(),
});

export const AgentMetricsSchema = z.strictObject({
  /** "main" or the agent id. */
  agentKey: text(256),
  agentId: text(256).nullable(),
  agentType: text(256).nullable(),
  name: text(256),
  role: z.enum(AGENT_ROLE_METRICS),
  area: text(64).nullable(),
  /** `agentKey` of the parent. */
  parent: text(256).nullable(),
  start: Timestamp,
  startInferred: z.boolean(),
  end: Timestamp.nullable(),
  open: z.boolean(),
  /**
   * `end - start` for a closed agent. For an open one (`open: true`) it is the PARTIAL `asOf - start` (metricas.md v1.1, P-8):
   * a measured value up to `asOf`, never an estimate of the end; the screen shows "em andamento". `null` only when
   * the value is unavailable.
   */
  durationMs: num.nullable(),
  /** `asOf - start` for an open agent (equal to the partial `durationMs`); `null` for a closed one. */
  elapsedMs: num.nullable(),
  toolCalls: count,
  toolErrors: count,
  errorRate: num.nullable(),
  interrupts: count,
  messages: count,
  tokens: TokensV1Schema.nullable(),
  tokensSubtree: TokensV1Schema.nullable(),
  toolMs: num.nullable(),
  userWaitMs: num,
  userWaits: count,
  openWaits: count,
  pausedMs: num,
  stoppedByUser: z.boolean(),
  maxGapMs: num.nullable(),
  maxGapStart: Timestamp.nullable(),
  maxGapEnd: Timestamp.nullable(),
  /** Comparison form of the paths (convention 9: `/`, lowercase). */
  filesWritten: list(text(4096)),
  filesRead: count,
  correctionFiles: count,
  correctionEdits: count,
  byTool: dict(ToolStatSchema),
  byCategory: z.partialRecord(z.enum(TOOL_CATEGORIES), count),
  byModel: dict(TokensV1Schema),
});

export const TaskMetricsSchema = z.strictObject({
  taskKey: text(256),
  taskId: text(256).nullable(),
  /** `tool_input.description`, at most 200 characters; `null` when the call has none. */
  description: text(1000).nullable(),
  level: z.enum(TASK_LEVELS),
  subagentType: text(256).nullable(),
  caller: text(256),
  executor: text(256).nullable(),
  executorType: text(256).nullable(),
  start: Timestamp,
  end: Timestamp.nullable(),
  status: z.enum(TASK_STATUSES),
  durationMs: num.nullable(),
  executorDurationMs: num.nullable(),
  waveNumber: count.nullable(),
  toolCalls: count,
  toolErrors: count,
  tokensSubtree: TokensV1Schema.nullable(),
  correctionFiles: count,
  correctionEdits: count,
});

export const WaveMetricsSchema = z.strictObject({
  index: count,
  id: text(256),
  leads: list(text(256)),
  tasks: count,
  start: Timestamp,
  end: Timestamp.nullable(),
  durationMs: num.nullable(),
  workMs: num.nullable(),
  /** `workMs / durationMs`; `null` when the duration is 0 or `null`. */
  parallelism: num.nullable(),
  criticalLead: text(256).nullable(),
  criticalPath: list(text(256)),
  tokens: TokensV1Schema.nullable(),
});

/** Ranked item of a bottleneck list. `detail` keys are field names (camelCase, e.g. `agentType`, `errorRate`). */
export const RankedSchema = z.strictObject({
  key: text(256),
  label: text(256),
  value: num,
  detail: dict(z.union([text(4096), num, z.null()]), 32).optional(),
});

export const SessionBottlenecksSchema = z.strictObject({
  slowestAgents: list(RankedSchema, 100),
  slowestTasks: list(RankedSchema, 100),
  mostCorrected: list(RankedSchema, 100),
  mostErrors: list(RankedSchema, 100),
  mostWaiting: list(RankedSchema, 100),
  largestGaps: list(RankedSchema, 100),
  slowestTools: list(RankedSchema, 100),
});

export const MetricsTotalsSchema = z.strictObject({
  agents: count,
  teamAgents: count,
  visitors: count,
  toolCalls: count,
  toolErrors: count,
  tokens: TokensV1Schema.nullable(),
  tokensCoverage: num.nullable(),
  userWaitMs: num,
});

/** `user_actions`: action -> outcome -> count (both are data keys). */
const UserActionCountsSchema = dict(dict(count, 32), 64);

export const SessionMetricsSchema = z.strictObject({
  version: z.literal(1),
  scope: z.literal('session'),
  sessionId: SessionIdSchema,
  projectDir: text(4096).nullable(),
  from: Timestamp,
  to: Timestamp,
  durationMs: num,
  active: z.boolean(),
  /** Reference instant of `elapsedMs` and of the partial `durationMs` of open agents. */
  asOf: Timestamp,
  events: count,
  eventsByKind: z.partialRecord(z.enum(EVENT_KINDS), count),
  eventsBySource: z.partialRecord(z.enum(EVENT_SOURCES), count),
  /** Key = `agentKey`, ordered by start then key. */
  agents: dict(AgentMetricsSchema),
  tasks: list(TaskMetricsSchema),
  waves: list(WaveMetricsSchema),
  corrections: list(
    z.strictObject({ agent: text(256), agentType: text(256).nullable(), files: list(text(4096)) }),
  ),
  reverifications: list(
    z.strictObject({ agent: text(256), agentType: text(256).nullable(), command: text() }),
  ),
  internalAgents: list(z.strictObject({ agentId: text(256), end: Timestamp.nullable() })),
  unfinishedToolCalls: count,
  userActions: UserActionCountsSchema,
  messagesDeliveredRatio: num.nullable(),
  totals: MetricsTotalsSchema,
  byModel: dict(TokensV1Schema),
  bottlenecks: SessionBottlenecksSchema,
  /** Freshness of the materialized aggregate that produced this result. */
  freshness: z.strictObject({
    metricsVersion: count,
    computedMs: num,
    throughSeq: count,
    stale: z.boolean(),
  }),
});

export const AgentTypeStatSchema = z.strictObject({
  runs: count,
  totalMs: num,
  avgMs: num.nullable(),
  p50Ms: num.nullable(),
  p95Ms: num.nullable(),
  share: num.nullable(),
});

export const AreaStatSchema = z.strictObject({
  agents: count,
  tokens: TokensV1Schema.nullable(),
  toolCalls: count,
  toolErrors: count,
  durationMs: num,
});

export const ProjectSessionSummarySchema = z.strictObject({
  sessionId: SessionIdSchema,
  from: Timestamp,
  to: Timestamp,
  durationMs: num,
  active: z.boolean(),
  events: count,
  agents: count,
  toolCalls: count,
  toolErrors: count,
  tokens: TokensV1Schema.nullable(),
  tokensCoverage: num.nullable(),
  userWaitMs: num,
  waves: count,
  stale: z.boolean(),
});

export const ProjectMetricsSchema = z.strictObject({
  version: z.literal(1),
  scope: z.literal('project'),
  projectId: text(256),
  /** Sessions with a computed aggregate (the ones every sum below covers). */
  sessions: count,
  sessionsWithoutMetrics: count,
  staleSessions: count,
  firstTs: Timestamp.nullable(),
  lastTs: Timestamp.nullable(),
  workMs: num,
  totals: MetricsTotalsSchema,
  waves: z.strictObject({ count, avgDurationMs: num.nullable() }),
  byAgentType: dict(AgentTypeStatSchema),
  byArea: dict(AreaStatSchema, 64),
  byModel: dict(TokensV1Schema),
  corrections: z.strictObject({
    correctionTasks: count,
    correctionFiles: count,
    byAgentType: dict(
      z.strictObject({ correctionFiles: count, correctionEdits: count, correctionTasks: count }),
    ),
  }),
  userActions: UserActionCountsSchema,
  messagesDeliveredRatio: num.nullable(),
  bottlenecks: z.strictObject({
    mostCorrected: list(RankedSchema, 100),
    mostErrors: list(RankedSchema, 100),
    mostWaiting: list(RankedSchema, 100),
  }),
  sessionsList: list(ProjectSessionSummarySchema),
});

export const AgentScopeMetricsSchema = AgentMetricsSchema.extend({
  version: z.literal(1),
  scope: z.literal('agent'),
  sessionId: SessionIdSchema,
});

/** Output of `getMetricsV1`: one shape per `scope`. */
export const MetricsV1Schema = z.discriminatedUnion('scope', [
  ProjectMetricsSchema,
  SessionMetricsSchema,
  AgentScopeMetricsSchema,
]);
export type MetricsV1 = z.infer<typeof MetricsV1Schema>;
export type TokensV1 = z.infer<typeof TokensV1Schema>;
export type AgentMetricsV1 = z.infer<typeof AgentMetricsSchema>;
export type SessionMetricsV1 = z.infer<typeof SessionMetricsSchema>;
export type ProjectMetricsV1 = z.infer<typeof ProjectMetricsSchema>;
