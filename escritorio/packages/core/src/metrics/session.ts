/**
 * Session metrics: the single pass of docs/dados/metricas.md §6 (version 1.1, METRICS_VERSION 2) over the events of ONE session.
 *
 * Every figure of the document is computed here and nowhere else (M-01..M-16 at session scope); the project scope
 * only sums session aggregates and lives in packages/db. The input is a set of already deduplicated entries in any
 * order: the function sorts them by `(ts, arrival)` (convention 2) and never accumulates out of order.
 */
import { EVENT_KINDS, EVENT_SOURCES, resolveAgent } from '@escritorio/contracts';
import type { EventKind, EventSource } from '@escritorio/contracts';

import type { RedactedEvent } from '../ports.ts';
import type {
  AgentMetrics,
  MetricsOptions,
  MetricsRole,
  RankedItem,
  SessionMetrics,
  TaskMetricsLevel,
  TaskMetrics,
  TaskMetricsStatus,
  TokenTotals,
  MetricsToolCategory,
  ToolMetrics,
  WaveMetrics,
} from './types.ts';
import {
  addInto,
  compareCodeUnits,
  emptyTokens,
  field,
  normalizePath,
  parseTimestamp,
  recordOf,
  span,
  sumTokens,
  text,
} from './util.ts';

/** One event of the session, with its instant and arrival order. */
export interface Entry {
  readonly event: RedactedEvent;
  readonly t: number;
  readonly order: number;
}

const DEFAULT_RANKING_SIZE = 10;
const DESCRIPTION_LIMIT = 200;
const MAIN = 'main';
const UNKNOWN_MODEL = 'desconhecido';
const UNKNOWN_TOOL = 'desconhecida';
const TASK_ID = /^(O\d+-[A-Z]{2}-\d+(?:\.\d+)?)\b/;
const TASK_ID_IN_BRIEFING = /tarefas\/(O\d+-[A-Z]{2}-\d+(?:\.\d+)?)-/;
const WAVE_PREFIX = /^O(\d+)/;

const WRITE_TOOLS = new Set(['Write', 'Edit', 'NotebookEdit']);
const COMMAND_TOOLS = new Set(['Bash', 'PowerShell']);
const DELEGATION_TOOLS = new Set(['Agent', 'Task']);

const CATEGORY_OF_TOOL: ReadonlyMap<string, MetricsToolCategory> = new Map([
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

function categoryOf(tool: string): MetricsToolCategory {
  if (tool.startsWith('mcp__')) return 'mcp';
  return CATEGORY_OF_TOOL.get(tool) ?? 'outras';
}

interface ToolAcc {
  calls: number;
  errors: number;
  totalMs: number | null;
  maxMs: number | null;
}

interface WriteRecord {
  original: string;
  normalized: string;
  projectDir: string | null;
}

interface AgentState {
  key: string;
  isMain: boolean;
  agentType: string | null;
  sawAgentStart: boolean;
  startT: number | null;
  startTs: string | null;
  endT: number | null;
  endTs: string | null;
  firstT: number;
  firstTs: string;
  lastTs: string;
  parentFromEvent: string | null;
  techleadPrompt: boolean;
  techleadType: boolean;
  toolCalls: number;
  toolErrors: number;
  interrupts: number;
  byTool: Map<string, ToolAcc>;
  byCategory: Map<string, number>;
  toolMs: number | null;
  messageIds: Set<string>;
  anonymousMessages: number;
  tokens: TokenTotals | null;
  byModel: Map<string, TokenTotals>;
  waitMs: number;
  waits: number;
  anonymousQuestions: number;
  pendingPermissions: number[];
  maxGap: { ms: number; from: string; to: string } | null;
  previous: { t: number; ts: string; blocksGap: boolean } | null;
  writes: WriteRecord[];
  writtenFiles: Map<string, string>;
  readFiles: Set<string>;
}

interface TaskState {
  key: string;
  taskId: string | null;
  description: string;
  level: TaskMetricsLevel;
  caller: string;
  /** `subagent_type` of the call: the lead that was asked for. */
  target: string | null;
  startT: number;
  startTs: string;
  spawned: string | null;
  endT: number | null;
  endTs: string | null;
  failed: boolean;
  async: boolean;
}

interface PendingQuestion {
  agent: string;
  t: number;
}

interface Facts {
  state: AgentState;
  role: MetricsRole;
  area: string | null;
  name: string;
  parent: string | null;
  startT: number;
  startTs: string;
  inferred: boolean;
}

function newAgent(key: string, entry: Entry): AgentState {
  return {
    key,
    isMain: key === MAIN,
    agentType: null,
    sawAgentStart: false,
    startT: null,
    startTs: null,
    endT: null,
    endTs: null,
    firstT: entry.t,
    firstTs: entry.event.ts,
    lastTs: entry.event.ts,
    parentFromEvent: null,
    techleadPrompt: false,
    techleadType: false,
    toolCalls: 0,
    toolErrors: 0,
    interrupts: 0,
    byTool: new Map(),
    byCategory: new Map(),
    toolMs: null,
    messageIds: new Set(),
    anonymousMessages: 0,
    tokens: null,
    byModel: new Map(),
    waitMs: 0,
    waits: 0,
    anonymousQuestions: 0,
    pendingPermissions: [],
    maxGap: null,
    previous: null,
    writes: [],
    writtenFiles: new Map(),
    readFiles: new Set(),
  };
}

function toolAcc(agent: AgentState, tool: string): ToolAcc {
  let acc = agent.byTool.get(tool);
  if (acc === undefined) {
    acc = { calls: 0, errors: 0, totalMs: null, maxMs: null };
    agent.byTool.set(tool, acc);
  }
  return acc;
}

function taskIdOf(input: unknown): string | null {
  const description = text(field(input, 'description'));
  const fromDescription =
    description === undefined ? null : (TASK_ID.exec(description)?.[1] ?? null);
  if (fromDescription !== null) return fromDescription;
  const prompt = text(field(input, 'prompt'));
  return prompt === undefined
    ? null
    : (TASK_ID_IN_BRIEFING.exec(prompt.replaceAll('\\', '/'))?.[1] ?? null);
}

function limitDescription(description: string): string {
  const chars = Array.from(description);
  return chars.length <= DESCRIPTION_LIMIT
    ? description
    : chars.slice(0, DESCRIPTION_LIMIT).join('');
}

function waveNumberOf(taskId: string | null): number | null {
  const prefix = WAVE_PREFIX.exec(taskId ?? '')?.[1];
  return prefix === undefined ? null : Number(prefix);
}

/** M-13: inside `project_dir` and not under `docs/` or `.claude/` (relative to it); without it, under no such folder. */
function isCorrectionPath(normalized: string, projectDir: string | null): boolean {
  if (projectDir === null) {
    const folders = normalized.split('/').slice(0, -1);
    return !folders.includes('docs') && !folders.includes('.claude');
  }
  const root = normalizePath(projectDir);
  if (!normalized.startsWith(`${root}/`)) return false;
  const relative = normalized.slice(root.length + 1);
  return !relative.startsWith('docs/') && !relative.startsWith('.claude/');
}

/** Ranking convention 7: value descending, ties by key in code-unit order, limited to `size`. */
function rank(items: readonly RankedItem[], size: number): RankedItem[] {
  return [...items]
    .sort((a, b) => b.value - a.value || compareCodeUnits(a.key, b.key))
    .slice(0, size);
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

const sortedEntries = <V>(map: ReadonlyMap<string, V>): [string, V][] =>
  [...map.entries()].sort(([a], [b]) => compareCodeUnits(a, b));

/** Computes the metrics of one session from its entries (already deduplicated, in any order). */
export function computeSession(
  entries: readonly Entry[],
  options: MetricsOptions = {},
): SessionMetrics | null {
  const sorted = [...entries].sort((a, b) => a.t - b.t || a.order - b.order);
  const firstEntry = sorted[0];
  const lastEntry = sorted[sorted.length - 1];
  if (firstEntry === undefined || lastEntry === undefined) return null;

  const size = options.rankingSize ?? DEFAULT_RANKING_SIZE;
  const asOfT = options.asOf === undefined ? lastEntry.t : parseTimestamp(options.asOf, 'as_of');

  // ---- pre-pass over the user actions (source "app"): pauses, stops, M-16 -----------------------------------------
  const pauseStarts = new Map<string, number[]>();
  const pausedMs = new Map<string, number>();
  const openPause = new Map<string, number>();
  const stopped = new Set<string>();
  const userActions = new Map<string, Map<string, number>>();
  for (const { event, t } of sorted) {
    if (event.kind !== 'user_action') continue;
    const outcomes = userActions.get(event.action) ?? new Map<string, number>();
    outcomes.set(event.outcome, (outcomes.get(event.outcome) ?? 0) + 1);
    userActions.set(event.action, outcomes);
    if (event.outcome !== 'applied') continue;
    const target = event.agent_id ?? MAIN;
    if (event.action === 'pause') {
      if (openPause.has(target)) continue;
      openPause.set(target, t);
      pauseStarts.set(target, [...(pauseStarts.get(target) ?? []), t]);
    } else if (event.action === 'resume') {
      const since = openPause.get(target);
      if (since === undefined) continue;
      pausedMs.set(target, (pausedMs.get(target) ?? 0) + span(since, t));
      openPause.delete(target);
    } else if (event.action === 'stop_agent') {
      stopped.add(target);
    } else if (event.action === 'stop_session') {
      stopped.add(MAIN);
    }
  }

  // ---- the single pass ---------------------------------------------------------------------------------------
  const agents = new Map<string, AgentState>();
  const tasks = new Map<string, TaskState>();
  const kindCounts = new Map<EventKind, number>();
  const sourceCounts = new Map<EventSource, number>();
  const spawnParent = new Map<string, string>();
  const agentOfToolUse = new Map<string, string>();
  const openCalls = new Map<string, string>();
  const openQuestions = new Map<string, PendingQuestion>();
  const failedCommands = new Set<string>();
  const reverifyCandidates: { agent: string; command: string }[] = [];
  const slowTools: { item: RankedItem; agent: string }[] = [];
  const agentEnds = new Map<string, string>();
  let projectDir: string | null = null;
  let sessionEnded = false;

  const getAgent = (key: string, entry: Entry): AgentState => {
    let agent = agents.get(key);
    if (agent === undefined) {
      agent = newAgent(key, entry);
      agents.set(key, agent);
    }
    return agent;
  };

  for (const entry of sorted) {
    const { event, t } = entry;
    kindCounts.set(event.kind, (kindCounts.get(event.kind) ?? 0) + 1);
    sourceCounts.set(event.source, (sourceCounts.get(event.source) ?? 0) + 1);
    projectDir ??= event.project_dir;
    if (event.kind === 'user_action') continue; // user actions are not agent activity (convention 4)

    const key = event.agent_id ?? MAIN;
    const agent = getAgent(key, entry);
    agent.lastTs = event.ts;
    if (!agent.isMain && event.agent_type !== undefined && agent.agentType === null)
      agent.agentType = event.agent_type;
    if (agent.isMain && event.agent_type === 'techlead') agent.techleadType = true;
    if (!agent.isMain && event.parent_agent_id !== undefined && agent.parentFromEvent === null) {
      agent.parentFromEvent = event.parent_agent_id;
    }

    // M-11: silence between consecutive events of the agent (not after a question, a permission or a pause start).
    const before = agent.previous;
    if (before !== null && !before.blocksGap) {
      const paused = (pauseStarts.get(key) ?? []).some((since) => since >= before.t && since <= t);
      const gap = span(before.t, t);
      if (!paused && (agent.maxGap === null || gap > agent.maxGap.ms)) {
        agent.maxGap = { ms: gap, from: before.ts, to: event.ts };
      }
    }
    agent.previous = {
      t,
      ts: event.ts,
      blocksGap: event.kind === 'question' || event.kind === 'permission_request',
    };

    const tool = event.tool ?? UNKNOWN_TOOL;
    switch (event.kind) {
      case 'session_start':
        if (agent.isMain && agent.startT === null) {
          agent.startT = t;
          agent.startTs = event.ts;
        }
        break;
      case 'session_end':
        if (agent.isMain) {
          agent.endT = t;
          agent.endTs = event.ts;
        }
        sessionEnded = true;
        break;
      case 'agent_start':
        if (agent.isMain) break;
        agent.sawAgentStart = true;
        if (agent.startT === null) {
          agent.startT = t;
          agent.startTs = event.ts;
        }
        if (event.tool_use_id !== undefined && !agentOfToolUse.has(event.tool_use_id)) {
          agentOfToolUse.set(event.tool_use_id, key);
        }
        break;
      case 'agent_end':
        if (agent.isMain) break;
        agent.endT = t;
        agent.endTs = event.ts;
        agentEnds.set(key, event.ts);
        break;
      case 'prompt': {
        const prompt = event.target ?? text(field(event.payload, 'prompt'));
        if (agent.isMain && prompt?.trimStart().startsWith('/techlead') === true)
          agent.techleadPrompt = true;
        break;
      }
      case 'tool_start':
      case 'question': {
        agent.toolCalls += 1;
        toolAcc(agent, tool).calls += 1;
        const category = categoryOf(tool);
        agent.byCategory.set(category, (agent.byCategory.get(category) ?? 0) + 1);
        if (event.tool_use_id !== undefined) openCalls.set(event.tool_use_id, key);
        if (event.kind === 'question') {
          if (event.tool_use_id === undefined) agent.anonymousQuestions += 1;
          else openQuestions.set(event.tool_use_id, { agent: key, t });
        }
        if (
          event.kind === 'tool_start' &&
          DELEGATION_TOOLS.has(tool) &&
          event.tool_use_id !== undefined
        ) {
          const input = field(event.payload, 'tool_input');
          const resolved = event.target === undefined ? null : resolveAgent(event.target);
          let level: TaskMetricsLevel = 'adhoc';
          if (resolved?.kind === 'team') {
            if (resolved.role === 'lead') level = 'lead';
            else if (resolved.role === 'sub') level = 'sub';
          }
          tasks.set(event.tool_use_id, {
            key: event.tool_use_id,
            taskId: taskIdOf(input),
            description: limitDescription(text(field(input, 'description')) ?? ''),
            level,
            caller: key,
            target: event.target ?? null,
            startT: t,
            startTs: event.ts,
            spawned: null,
            endT: null,
            endTs: null,
            failed: false,
            async: false,
          });
        }
        break;
      }
      case 'tool_end':
      case 'tool_error': {
        const acc = toolAcc(agent, tool);
        if (event.duration_ms !== undefined) {
          acc.totalMs = (acc.totalMs ?? 0) + event.duration_ms;
          acc.maxMs = Math.max(acc.maxMs ?? 0, event.duration_ms);
          agent.toolMs = (agent.toolMs ?? 0) + event.duration_ms;
          slowTools.push({
            agent: key,
            item: {
              key: event.tool_use_id ?? event.event_id,
              label: tool,
              value: event.duration_ms,
              detail: {
                tool,
                target: event.target ?? null,
                agent: key,
                duration_ms: event.duration_ms,
              },
            },
          });
        }
        if (event.tool_use_id !== undefined) {
          openCalls.delete(event.tool_use_id);
          const question = openQuestions.get(event.tool_use_id);
          if (question !== undefined) {
            openQuestions.delete(event.tool_use_id);
            const asker = getAgent(question.agent, entry);
            asker.waitMs += span(question.t, t);
            asker.waits += 1;
          }
        }
        // M-10a: a permission request is answered by the next tool end/error of the same agent.
        for (const since of agent.pendingPermissions) {
          agent.waitMs += span(since, t);
          agent.waits += 1;
        }
        agent.pendingPermissions = [];

        if (event.kind === 'tool_error') {
          agent.toolErrors += 1;
          acc.errors += 1;
          if (field(event.payload, 'is_interrupt') === true) agent.interrupts += 1;
          if (COMMAND_TOOLS.has(tool) && event.target !== undefined)
            failedCommands.add(event.target);
        } else {
          if (event.spawned_agent_id !== undefined && !spawnParent.has(event.spawned_agent_id)) {
            spawnParent.set(event.spawned_agent_id, key);
          }
          if (event.target !== undefined) {
            if (WRITE_TOOLS.has(tool)) {
              const normalized = normalizePath(event.target);
              if (!agent.writtenFiles.has(normalized))
                agent.writtenFiles.set(normalized, event.target);
              agent.writes.push({
                original: event.target,
                normalized,
                projectDir: event.project_dir,
              });
            } else if (tool === 'Read') {
              agent.readFiles.add(normalizePath(event.target));
            } else if (COMMAND_TOOLS.has(tool) && failedCommands.has(event.target)) {
              reverifyCandidates.push({ agent: key, command: event.target });
            }
          }
        }

        if (DELEGATION_TOOLS.has(tool) && event.tool_use_id !== undefined) {
          const task = tasks.get(event.tool_use_id);
          if (task?.endT === null) {
            task.endT = t;
            task.endTs = event.ts;
            task.failed = event.kind === 'tool_error';
            task.spawned = event.spawned_agent_id ?? null;
            task.async =
              field(field(event.payload, 'tool_response'), 'status') === 'async_launched';
          }
        }
        break;
      }
      case 'permission_request':
        agent.pendingPermissions.push(t);
        break;
      case 'usage': {
        const usage = event.usage;
        if (usage === undefined) break;
        if (event.message_id === undefined) agent.anonymousMessages += 1;
        else agent.messageIds.add(event.message_id);
        const part = {
          input: usage.input_tokens,
          output: usage.output_tokens,
          cache_creation: usage.cache_creation_input_tokens,
          cache_read: usage.cache_read_input_tokens,
        };
        agent.tokens ??= emptyTokens();
        addInto(agent.tokens, part);
        const model = usage.model ?? UNKNOWN_MODEL;
        const byModel = agent.byModel.get(model) ?? emptyTokens();
        addInto(byModel, part);
        agent.byModel.set(model, byModel);
        break;
      }
      case 'notification':
      case 'stop':
      case 'compact':
        break;
    }
  }

  // ---- agents (2.1) -----------------------------------------------------------------------------------------------
  // The /compact summarizer (agent_type "" and no agent_start) stays out of every agent metric.
  const internalKeys = new Set<string>();
  for (const agent of agents.values()) {
    if (!agent.isMain && agent.agentType === '' && !agent.sawAgentStart)
      internalKeys.add(agent.key);
  }

  const facts = new Map<string, Facts>();
  for (const state of agents.values()) {
    if (internalKeys.has(state.key)) continue;
    let role: MetricsRole = 'visitor';
    let area: string | null = null;
    let name = state.key;
    if (state.isMain) {
      if (state.techleadPrompt || state.techleadType) {
        role = 'techlead';
        area = 'techlead';
        name = 'techlead';
      } else {
        name = MAIN;
      }
    } else {
      const resolved = resolveAgent(state.agentType);
      if (resolved.kind === 'team') {
        role = resolved.role;
        area = resolved.area;
      }
      name = state.agentType ?? state.key;
    }
    let parent: string | null = null;
    if (!state.isMain) {
      const candidate = spawnParent.get(state.key) ?? state.parentFromEvent;
      parent = candidate !== null && candidate !== state.key ? candidate : null;
    }
    facts.set(state.key, {
      state,
      role,
      area,
      name,
      parent,
      startT: state.startT ?? state.firstT,
      startTs: state.startTs ?? state.firstTs,
      inferred: state.startT === null,
    });
  }

  const children = new Map<string, string[]>();
  for (const fact of facts.values()) {
    if (fact.parent === null) continue;
    children.set(fact.parent, [...(children.get(fact.parent) ?? []), fact.state.key]);
  }
  const subtreeTokens = (key: string, visiting: Set<string>): TokenTotals | null => {
    if (visiting.has(key)) return null;
    visiting.add(key);
    const own = facts.get(key)?.state.tokens ?? null;
    const sum = sumTokens([
      own,
      ...(children.get(key) ?? []).map((child) => subtreeTokens(child, visiting)),
    ]);
    visiting.delete(key);
    return sum;
  };

  // Corrections (M-13): code edits of a lead, outside docs/ and .claude/.
  const correctionFiles = new Map<string, Map<string, string>>();
  const correctionEdits = new Map<string, number>();
  for (const fact of facts.values()) {
    if (fact.role !== 'lead') continue;
    const files = new Map<string, string>();
    let edits = 0;
    for (const write of fact.state.writes) {
      if (!isCorrectionPath(write.normalized, write.projectDir)) continue;
      edits += 1;
      if (!files.has(write.normalized)) files.set(write.normalized, write.original);
    }
    correctionFiles.set(fact.state.key, files);
    correctionEdits.set(fact.state.key, edits);
  }

  const unansweredQuestions = new Map<string, number>();
  for (const question of openQuestions.values()) {
    unansweredQuestions.set(question.agent, (unansweredQuestions.get(question.agent) ?? 0) + 1);
  }

  const ordered = [...facts.values()].sort(
    (a, b) => a.startT - b.startT || compareCodeUnits(a.state.key, b.state.key),
  );

  const metricsOf = new Map<string, AgentMetrics>();
  for (const fact of ordered) {
    const { state } = fact;
    const open = state.endT === null;
    const byTool = [...state.byTool.entries()].map(([tool, acc]): [string, ToolMetrics] => [
      tool,
      { calls: acc.calls, errors: acc.errors, total_ms: acc.totalMs, max_ms: acc.maxMs },
    ]);
    metricsOf.set(state.key, {
      agent_key: state.key,
      agent_id: state.isMain ? null : state.key,
      agent_type: state.agentType,
      name: fact.name,
      role: fact.role,
      area: fact.area,
      parent: fact.parent,
      start: fact.startTs,
      start_inferred: fact.inferred,
      end: state.endTs,
      open,
      // M-01 / convention 10: a closed agent has `end - start`; an open one has the PARTIAL `as_of - start`
      // (a measured fact up to `as_of`, marked by `open: true`; the end is never estimated).
      duration_ms: span(fact.startT, state.endT ?? asOfT),
      elapsed_ms: open ? span(fact.startT, asOfT) : null,
      tool_calls: state.toolCalls,
      tool_errors: state.toolErrors,
      error_rate: ratio(state.toolErrors, state.toolCalls),
      interrupts: state.interrupts,
      messages: state.messageIds.size + state.anonymousMessages,
      tokens: state.tokens,
      tokens_subtree: subtreeTokens(state.key, new Set()),
      tool_ms: state.toolMs,
      user_wait_ms: state.waitMs,
      user_waits: state.waits,
      open_waits:
        state.anonymousQuestions +
        (unansweredQuestions.get(state.key) ?? 0) +
        state.pendingPermissions.length,
      paused_ms: pausedMs.get(state.key) ?? 0,
      stopped_by_user: stopped.has(state.key),
      max_gap_ms: state.maxGap?.ms ?? null,
      max_gap_start: state.maxGap?.from ?? null,
      max_gap_end: state.maxGap?.to ?? null,
      files_written: [...state.writtenFiles.values()].sort(compareCodeUnits),
      files_read: state.readFiles.size,
      correction_files: correctionFiles.get(state.key)?.size ?? 0,
      correction_edits: correctionEdits.get(state.key) ?? 0,
      by_tool: recordOf(byTool),
      by_category: recordOf(state.byCategory),
    });
  }

  // ---- tasks (2.2) ---------------------------------------------------------------------------------------------
  const taskMetrics: TaskMetrics[] = [];
  const endOfTask = new Map<string, number | null>();
  const targetOfTask = new Map<string, string | null>();
  const startOfTask = new Map<string, number>();
  for (const task of [...tasks.values()].sort((a, b) => a.startT - b.startT)) {
    const candidate = task.spawned ?? agentOfToolUse.get(task.key) ?? null;
    const executor = candidate !== null && metricsOf.has(candidate) ? candidate : null;
    const run = executor === null ? undefined : facts.get(executor);
    const executorMetrics = executor === null ? undefined : metricsOf.get(executor);
    let status: TaskMetricsStatus = 'open';
    if (task.endT !== null) {
      if (task.failed) status = 'error';
      else status = task.async ? 'async' : 'completed';
    }
    // An asynchronous call returns at once; the task ends when its executor ends.
    const endT = task.async ? (run?.state.endT ?? null) : task.endT;
    const end = task.async ? (run?.state.endTs ?? null) : task.endTs;
    endOfTask.set(task.key, endT);
    targetOfTask.set(task.key, task.target);
    startOfTask.set(task.key, task.startT);
    taskMetrics.push({
      task_key: task.key,
      task_id: task.taskId,
      description: task.description,
      level: task.level,
      caller: task.caller,
      executor,
      executor_type: executorMetrics?.agent_type ?? null,
      start: task.startTs,
      end,
      status,
      duration_ms: endT === null ? null : span(task.startT, endT),
      executor_duration_ms: executorMetrics?.duration_ms ?? null,
      wave_number: waveNumberOf(task.taskId),
      tool_calls: executorMetrics?.tool_calls ?? 0,
      tool_errors: executorMetrics?.tool_errors ?? 0,
      tokens_subtree: executorMetrics?.tokens_subtree ?? null,
      correction_files: executorMetrics?.correction_files ?? 0,
      correction_edits: executorMetrics?.correction_edits ?? 0,
    });
  }

  // ---- waves (2.3): connected components of the lead tasks of the main thread -------------------------------------
  const startOf = (task: TaskMetrics): number => startOfTask.get(task.task_key) ?? 0;
  const endOf = (task: TaskMetrics): number =>
    endOfTask.get(task.task_key) ?? Number.POSITIVE_INFINITY;
  const groups: TaskMetrics[][] = [];
  let reach = Number.NEGATIVE_INFINITY;
  for (const task of taskMetrics.filter(
    (candidate) => candidate.level === 'lead' && candidate.caller === MAIN,
  )) {
    const last = groups[groups.length - 1];
    if (last === undefined || startOf(task) > reach) {
      groups.push([task]);
      reach = endOf(task);
    } else {
      last.push(task);
      reach = Math.max(reach, endOf(task));
    }
  }

  /** M-15c: from the critical lead, repeatedly the child with the greatest end, until there is none. */
  const criticalPath = (from: string): string[] => {
    const path: string[] = [];
    const seen = new Set<string>();
    let current: string | undefined = from;
    while (current !== undefined && !seen.has(current)) {
      path.push(current);
      seen.add(current);
      const candidates: Facts[] = (children.get(current) ?? [])
        .map((key) => facts.get(key))
        .filter((fact): fact is Facts => fact !== undefined && !seen.has(fact.state.key));
      candidates.sort(
        (a, b) =>
          (b.state.endT ?? Number.POSITIVE_INFINITY) - (a.state.endT ?? Number.POSITIVE_INFINITY) ||
          a.startT - b.startT ||
          compareCodeUnits(a.state.key, b.state.key),
      );
      const next: string | undefined = candidates[0]?.state.key;
      current = next;
    }
    return path;
  };

  const waves: WaveMetrics[] = groups.map((group, position) => {
    const index = position + 1;
    const [firstTask] = group;
    const prefix = WAVE_PREFIX.exec(firstTask?.task_id ?? '')?.[1];
    const closed = group.every((task) => task.end !== null);
    let latest: TaskMetrics | undefined;
    for (const task of group) {
      // Strictly greater: on a tie the task that started first stays the critical one.
      if (latest === undefined || endOf(task) > endOf(latest)) latest = task;
    }
    const known = group.flatMap((task) => task.duration_ms ?? []);
    const work =
      known.length === group.length ? known.reduce((sum, value) => sum + value, 0) : null;
    const duration =
      closed && latest !== undefined && firstTask !== undefined
        ? span(startOf(firstTask), endOf(latest))
        : null;
    const criticalExecutor = closed ? (latest?.executor ?? null) : null;
    return {
      index,
      id: prefix === undefined ? `W${String(index)}` : `O${prefix}`,
      leads: group.map(
        (task) => targetOfTask.get(task.task_key) ?? task.executor_type ?? task.task_key,
      ),
      tasks: group.length,
      start: firstTask?.start ?? '',
      end: closed ? (latest?.end ?? null) : null,
      duration_ms: duration,
      work_ms: work,
      parallelism: work === null || duration === null || duration === 0 ? null : work / duration,
      critical_lead:
        closed && latest !== undefined ? (targetOfTask.get(latest.task_key) ?? null) : null,
      critical_path: criticalExecutor === null ? [] : criticalPath(criticalExecutor),
      tokens: sumTokens(group.map((task) => task.tokens_subtree)),
    };
  });

  // ---- corrections, reverifications, internal agents --------------------------------------------------------------
  const corrections: SessionMetrics['corrections'] = [];
  for (const fact of ordered) {
    const files = correctionFiles.get(fact.state.key);
    if (files === undefined || files.size === 0) continue;
    corrections.push({
      agent: fact.state.key,
      agent_type: fact.state.agentType,
      files: [...files.values()].sort(compareCodeUnits),
    });
  }

  // M-14: a QA agent of the team succeeds on a command that had already failed in the session (distinct pairs).
  const reverifications: SessionMetrics['reverifications'] = [];
  const seenPairs = new Set<string>();
  for (const candidate of reverifyCandidates) {
    const fact = facts.get(candidate.agent);
    if (fact?.area !== 'qa' || fact.role === 'visitor') continue;
    const pair = JSON.stringify([candidate.agent, candidate.command]);
    if (seenPairs.has(pair)) continue;
    seenPairs.add(pair);
    reverifications.push({
      agent: candidate.agent,
      agent_type: fact.state.agentType,
      command: candidate.command,
    });
  }
  reverifications.sort(
    (x, y) => compareCodeUnits(x.agent, y.agent) || compareCodeUnits(x.command, y.command),
  );

  const internalAgents = [...internalKeys]
    .sort(compareCodeUnits)
    .map((key) => ({ agent_id: key, end: agentEnds.get(key) ?? agents.get(key)?.lastTs ?? '' }));

  // ---- session figures --------------------------------------------------------------------------------------------
  const agentList = ordered.flatMap((fact) => metricsOf.get(fact.state.key) ?? []);
  const byModel = new Map<string, TokenTotals>();
  for (const fact of ordered) {
    for (const [model, tokens] of fact.state.byModel) {
      const sum = byModel.get(model) ?? emptyTokens();
      addInto(sum, tokens);
      byModel.set(model, sum);
    }
  }
  const messages = userActions.get('message');

  // M-13 "per lead (rounds)": lead tasks per `agent_type` (runs > 1 means rework or a new round).
  const leadRuns = new Map<string, number>();
  for (const task of tasks.values()) {
    if (task.level !== 'lead' || task.target === null) continue;
    leadRuns.set(task.target, (leadRuns.get(task.target) ?? 0) + 1);
  }

  // ---- bottlenecks (M-15) -----------------------------------------------------------------------------------------
  const backgroundExecutors = new Set(
    taskMetrics.filter((task) => task.status === 'async').flatMap((task) => task.executor ?? []),
  );
  const agentItem = (
    agent: AgentMetrics,
    value: number,
    detail?: RankedItem['detail'],
  ): RankedItem => ({
    key: agent.agent_key,
    label: agent.name,
    value,
    ...(detail !== undefined && { detail }),
  });

  const bottlenecks: SessionMetrics['bottlenecks'] = {
    slowest_agents: rank(
      agentList
        // M-15a: only CLOSED agents (the partial duration of an open one is not a finished run).
        .filter((agent) => !agent.open && agent.duration_ms !== null && agent.agent_key !== MAIN)
        .filter((agent) => !(agent.role === 'visitor' && backgroundExecutors.has(agent.agent_key)))
        .map((agent) => agentItem(agent, agent.duration_ms ?? 0, { agent_type: agent.agent_type })),
      size,
    ),
    slowest_tasks: rank(
      taskMetrics
        .filter((task) => task.duration_ms !== null)
        .map((task) => ({
          key: task.task_key,
          label: task.task_id ?? (task.description === '' ? task.task_key : task.description),
          value: task.duration_ms ?? 0,
          detail: { executor: task.executor, executor_type: task.executor_type, level: task.level },
        })),
      size,
    ),
    most_corrected: rank(
      agentList
        .filter((agent) => agent.correction_files > 0)
        .map((agent) =>
          agentItem(agent, agent.correction_files, { edits: agent.correction_edits }),
        ),
      size,
    ),
    most_errors: agentList
      .filter((agent) => agent.tool_errors > 0)
      .sort(
        (a, b) =>
          b.tool_errors - a.tool_errors ||
          (b.error_rate ?? 0) - (a.error_rate ?? 0) ||
          compareCodeUnits(a.agent_key, b.agent_key),
      )
      .slice(0, size)
      .map((agent) => agentItem(agent, agent.tool_errors, { error_rate: agent.error_rate })),
    most_waiting: rank(
      agentList
        .filter((agent) => agent.user_wait_ms + agent.paused_ms > 0)
        .map((agent) =>
          agentItem(agent, agent.user_wait_ms + agent.paused_ms, {
            user_wait_ms: agent.user_wait_ms,
            paused_ms: agent.paused_ms,
          }),
        ),
      size,
    ),
    largest_gaps: rank(
      agentList
        .filter((agent) => agent.max_gap_ms !== null)
        .map((agent) =>
          agentItem(agent, agent.max_gap_ms ?? 0, {
            from: agent.max_gap_start,
            to: agent.max_gap_end,
          }),
        ),
      size,
    ),
    slowest_tools: rank(
      slowTools.filter((entry) => !internalKeys.has(entry.agent)).map((entry) => entry.item),
      size,
    ),
  };

  const withTokens = agentList.filter((agent) => agent.tokens !== null).length;

  return {
    session_id: firstEntry.event.session_id,
    project_dir: projectDir,
    from: firstEntry.event.ts,
    to: lastEntry.event.ts,
    duration_ms: span(firstEntry.t, lastEntry.t),
    active: !sessionEnded,
    events: sorted.length,
    events_by_kind: recordOf(EVENT_KINDS.map((kind) => [kind, kindCounts.get(kind) ?? 0] as const)),
    events_by_source: recordOf(
      EVENT_SOURCES.map((source) => [source, sourceCounts.get(source) ?? 0] as const),
    ),
    agents: recordOf(agentList.map((agent) => [agent.agent_key, agent] as const)),
    tasks: taskMetrics,
    waves,
    corrections,
    lead_runs: recordOf(sortedEntries(leadRuns)),
    reverifications,
    internal_agents: internalAgents,
    // M-08: started with an id and never closed (a call without an id cannot be paired and is not counted).
    unfinished_tool_calls: [...openCalls.values()].filter((owner) => !internalKeys.has(owner))
      .length,
    user_actions: recordOf(
      sortedEntries(userActions).map(
        ([action, outcomes]) => [action, recordOf(sortedEntries(outcomes))] as const,
      ),
    ),
    messages_delivered_ratio: ratio(messages?.get('delivered') ?? 0, messages?.get('queued') ?? 0),
    totals: {
      agents: agentList.length,
      team_agents: agentList.filter((agent) => agent.role !== 'visitor').length,
      visitors: agentList.filter((agent) => agent.role === 'visitor').length,
      tool_calls: agentList.reduce((sum, agent) => sum + agent.tool_calls, 0),
      tool_errors: agentList.reduce((sum, agent) => sum + agent.tool_errors, 0),
      tokens: sumTokens(agentList.map((agent) => agent.tokens)),
      tokens_coverage: ratio(withTokens, agentList.length),
      user_wait_ms: agentList.reduce((sum, agent) => sum + agent.user_wait_ms, 0),
      tokens_by_model: recordOf(sortedEntries(byModel)),
    },
    bottlenecks,
  };
}
