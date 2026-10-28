import {
  EVENT_KINDS,
  EVENT_SOURCES,
  resolveAgent,
  type EventKind,
  type EventSource,
  type JsonObject,
} from '@escritorio/contracts';
import type { EscritorioDb } from '../client.ts';
import { decodePayload } from '../payload-codec.ts';
import { normalizePath } from '../project-key.ts';
import type {
  AgentFileRow,
  AgentMetricsRow,
  AgentModelTokensRow,
  AgentToolStatRow,
  SessionAggregateRow,
  TaskRow,
  WaveRow,
} from '../schema/aggregates.ts';
import {
  DELEGATION_TOOLS,
  METRICS_VERSION,
  READ_TOOL,
  SHELL_TOOLS,
  STORED_SLOWEST_TOOLS,
  TASK_DESCRIPTION_MAX,
  TASK_ID_IN_DESCRIPTION,
  TASK_ID_IN_PROMPT,
  UNKNOWN_MODEL,
  UNKNOWN_TOOL,
  WAVE_PREFIX,
  WRITE_TOOLS,
  cmp,
  deliveredRatio,
  iso,
  makeTokens,
  rank,
  sortedCounts,
  sumTokens,
  tokenColumns,
  type RankCandidate,
} from './definitions.ts';
import type { AgentRoleMetric, TaskLevel, TaskStatus, Tokens } from './types.ts';

/*
 * The one-pass algorithm of docs/dados/metricas.md §6 over the stored events of ONE session, producing the rows of
 * every aggregate table. Pure with respect to writes: it only reads, so `verifyAggregates` can run it and compare
 * with what is materialized. The refresh (refresh.ts) writes its output.
 *
 * Reading: `events` by `idx_events_session_ts` in `(ts_ms, seq)` order (convention 2), light columns only, through
 * `iterate()`; `user_actions` joined by rowid. The payload is decoded ONLY for: `tool_start` of Agent/Task
 * (`tool_input.description` / `prompt`), `tool_end` of Agent/Task (`tool_response.status`) and `prompt` of the main
 * thread (`/techlead`). Never logs event content.
 */

/** `agents.agent_id` of the main thread. */
const MAIN_COLUMN = '';
const MAIN_KEY = 'main';

export interface ComputedSession {
  readonly sessionRef: number;
  readonly sessionId: string;
  /** Row of `session_aggregates` without `computed_ms` (set by the writer). */
  readonly session: Omit<SessionAggregateRow, 'computed_ms'>;
  readonly agents: readonly AgentMetricsRow[];
  readonly toolStats: readonly AgentToolStatRow[];
  readonly modelTokens: readonly AgentModelTokensRow[];
  readonly files: readonly AgentFileRow[];
  /** In task start order (`tasks.id` follows it on insert). */
  readonly tasks: readonly Omit<TaskRow, 'id'>[];
  readonly waves: readonly WaveRow[];
  /** Payloads that could not be decoded (treated as absent; counted, never logged). */
  readonly payloadErrors: number;
}

interface LightEvent {
  seq: number;
  agent_ref: number;
  kind: EventKind;
  source: EventSource;
  ts_ms: number;
  tool_use_id: string | null;
  message_id: string | null;
  tool: string | null;
  target: string | null;
  duration_ms: number | null;
  spawned_agent_id: string | null;
  parent_agent_id: string | null;
  is_interrupt: number | null;
  tok_input: number | null;
  tok_output: number | null;
  tok_cache_creation: number | null;
  tok_cache_read: number | null;
  model: string | null;
  ua_action: string | null;
  ua_outcome: string | null;
}

const EVENTS_SQL = `SELECT e.seq, e.agent_ref, e.kind, e.source, e.ts_ms, e.tool_use_id, e.message_id, e.tool, e.target,
  e.duration_ms, e.spawned_agent_id, e.parent_agent_id, e.is_interrupt, e.tok_input, e.tok_output,
  e.tok_cache_creation, e.tok_cache_read, e.model, u.action AS ua_action, u.outcome AS ua_outcome
FROM events e LEFT JOIN user_actions u ON u.seq = e.seq
WHERE e.session_ref = ?
ORDER BY e.ts_ms, e.seq`;

interface ToolAcc {
  calls: number;
  errors: number;
  total: number | null;
  max: number | null;
}

interface TokAcc {
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
}

interface AgentAcc {
  readonly ref: number;
  readonly column: string;
  readonly key: string;
  readonly isMain: boolean;
  readonly agentType: string | null;
  readonly firstTs: number;
  startTs: number | null;
  endTs: number | null;
  hasAgentStart: boolean;
  toolCalls: number;
  toolErrors: number;
  interrupts: number;
  readonly byTool: Map<string, ToolAcc>;
  toolMs: number | null;
  readonly messageIds: Set<string>;
  messages: number;
  tokens: TokAcc | null;
  readonly byModel: Map<string, TokAcc>;
  /** Normalized path -> number of write `tool_end` events. */
  readonly written: Map<string, number>;
  readonly read: Set<string>;
  userWaitMs: number;
  userWaits: number;
  /** Start instants of permission requests still waiting for a tool_end/tool_error of this agent. */
  openPermissions: number[];
  /** Questions without tool_use_id (can never close). */
  openQuestionsNoId: number;
  lastTs: number | null;
  lastKind: EventKind | null;
  pauseSinceLast: boolean;
  maxGap: number | null;
  maxGapStart: number | null;
  maxGapEnd: number | null;
  /** First `parent_agent_id` carried by an event of the agent (fallback of the parent). */
  parentFromEvent: string | null;
  /** Commands (Bash/PowerShell targets) this agent ran with success after they had failed (M-14 candidates). */
  readonly reverified: Set<string>;
}

interface TaskAcc {
  readonly toolUseId: string;
  readonly startSeq: number;
  readonly startTs: number;
  readonly caller: string;
  readonly subagentType: string | null;
  endTs: number | null;
  endKind: 'tool_end' | 'tool_error' | null;
  endSeq: number | null;
  spawned: string | null;
}

interface SlowTool {
  readonly key: string;
  readonly tool: string;
  readonly target: string | null;
  readonly agentRef: number;
  readonly duration: number;
}

function addTok(into: TokAcc | null, e: LightEvent): TokAcc {
  const base = into ?? { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 };
  base.input += e.tok_input ?? 0;
  base.output += e.tok_output ?? 0;
  base.cacheCreation += e.tok_cache_creation ?? 0;
  base.cacheRead += e.tok_cache_read ?? 0;
  return base;
}

function tokensFromAcc(t: TokAcc | null): Tokens | null {
  return t === null ? null : makeTokens(t.input, t.output, t.cacheCreation, t.cacheRead);
}

function objectField(obj: JsonObject | null, field: string): JsonObject | null {
  const value = obj?.[field];
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
}

function stringField(obj: JsonObject | null, field: string): string | null {
  const value = obj?.[field];
  return typeof value === 'string' ? value : null;
}

/** Truncates to `max` characters (code points, so a surrogate pair is never split). */
function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join('') : text;
}

/** M-13: is a (normalized) written path a code file of the project? */
export function isCorrectionPath(path: string, projectKeyValue: string): boolean {
  if (projectKeyValue !== '') {
    // A project at the filesystem root has key '/', whose prefix is '/' (not '//').
    const prefix = projectKeyValue.endsWith('/') ? projectKeyValue : `${projectKeyValue}/`;
    if (!path.startsWith(prefix)) return false;
    const rel = path.slice(prefix.length);
    return !rel.startsWith('docs/') && !rel.startsWith('.claude/');
  }
  const anchored = `/${path}`;
  return !anchored.includes('/docs/') && !anchored.includes('/.claude/');
}

interface Resolved {
  role: AgentRoleMetric;
  area: string | null;
}

function resolveRole(agentType: string | null): Resolved {
  const r = resolveAgent(agentType);
  if (r.kind === 'team') return { role: r.role, area: r.area };
  return { role: 'visitor', area: null };
}

function taskLevel(subagentType: string | null): TaskLevel {
  const r = resolveAgent(subagentType);
  if (r.kind === 'team' && r.role === 'lead') return 'lead';
  if (r.kind === 'team' && r.role === 'sub') return 'sub';
  return 'adhoc';
}

/**
 * Waves of §2.3: connected components of the lead tasks of the main thread whose `[start, end]` overlap
 * (`start_b <= end_a`), in start order (ties: the given order, which is the (ts, seq) order of the calls). An open
 * task (`end = null`) reaches +infinity: every later lead task joins its wave (qualidade.md, Dúvidas D-6).
 * Shared by the refresh (waves rows) and by the reader (wave tokens), so the definition exists once.
 */
export function groupWaves<T>(
  leadTasks: readonly T[],
  span: (t: T) => { readonly start_ms: number; readonly end_ms: number | null },
): T[][] {
  const ordered = leadTasks
    .map((t, order) => ({ t, order }))
    .sort((a, b) => span(a.t).start_ms - span(b.t).start_ms || a.order - b.order)
    .map(({ t }) => t);
  const groups: T[][] = [];
  let groupEnd = Number.NEGATIVE_INFINITY;
  for (const t of ordered) {
    const { start_ms: start, end_ms: end } = span(t);
    const reach = end ?? Number.POSITIVE_INFINITY;
    const current = groups.at(-1);
    if (current !== undefined && start <= groupEnd) {
      current.push(t);
      groupEnd = Math.max(groupEnd, reach);
    } else {
      groups.push([t]);
      groupEnd = reach;
    }
  }
  return groups;
}

/**
 * Computes every aggregate row of one session from its stored events. Returns `null` when the session does not exist
 * or has no events. Must run inside a transaction when the result is written (refresh.ts) so the read is a snapshot.
 */
export function computeSession(db: EscritorioDb, sessionRef: number): ComputedSession | null {
  const sqlite = db.sqlite;
  const session = sqlite
    .prepare(
      `SELECT s.session_id, p.dir_key FROM sessions s JOIN projects p ON p.id = s.project_ref WHERE s.id = ?`,
    )
    .get(sessionRef) as { session_id: string; dir_key: string } | undefined;
  if (session === undefined) return null;

  const agentRows = sqlite
    .prepare('SELECT id, agent_id, agent_type FROM agents WHERE session_ref = ?')
    .all(sessionRef) as { id: number; agent_id: string; agent_type: string | null }[];
  const agentById = new Map(agentRows.map((a) => [a.id, a]));
  const refByColumn = new Map(agentRows.map((a) => [a.agent_id, a.id]));
  const keyOfColumn = (column: string): string => (column === MAIN_COLUMN ? MAIN_KEY : column);
  const refOfKey = (key: string): number | null =>
    refByColumn.get(key === MAIN_KEY ? MAIN_COLUMN : key) ?? null;

  const payloadStmt = sqlite.prepare('SELECT enc, data FROM event_payloads WHERE seq = ?');
  let payloadErrors = 0;
  const payloadOf = (seq: number): JsonObject | null => {
    const row = payloadStmt.get(seq) as { enc: number; data: Uint8Array } | undefined;
    if (row === undefined) return null;
    try {
      return decodePayload(row.enc, row.data);
    } catch {
      payloadErrors += 1;
      return null;
    }
  };

  const kinds = new Map<EventKind, number>(EVENT_KINDS.map((k) => [k, 0]));
  const sources = new Map<EventSource, number>(EVENT_SOURCES.map((s) => [s, 0]));
  let events = 0;
  let fromTs = 0;
  let toTs = 0;
  let throughSeq = 0;
  let hasSessionEnd = false;

  const accs = new Map<number, AgentAcc>();
  const accByKey = new Map<string, AgentAcc>();
  const openTools = new Set<string>();
  let unfinishedWithoutId = 0;
  const questionWaits = new Map<string, { acc: AgentAcc; ts: number }>();
  const failed = new Set<string>();
  const tasks = new Map<string, TaskAcc>();
  const agentStartByToolUse = new Map<string, string>();
  const spawnParent = new Map<string, string>();
  const slowTools: SlowTool[] = [];
  const mainPromptSeqs: number[] = [];
  const userActions = new Map<string, Map<string, number>>();
  const openPauses = new Map<string, number>();
  const pausedMs = new Map<string, number>();
  const stopped = new Set<string>();

  const accOf = (e: LightEvent): AgentAcc => {
    let acc = accs.get(e.agent_ref);
    if (acc === undefined) {
      const row = agentById.get(e.agent_ref);
      const column = row?.agent_id ?? MAIN_COLUMN;
      acc = {
        ref: e.agent_ref,
        column,
        key: keyOfColumn(column),
        isMain: column === MAIN_COLUMN,
        agentType: row?.agent_type ?? null,
        firstTs: e.ts_ms,
        startTs: null,
        endTs: null,
        hasAgentStart: false,
        toolCalls: 0,
        toolErrors: 0,
        interrupts: 0,
        byTool: new Map(),
        toolMs: null,
        messageIds: new Set(),
        messages: 0,
        tokens: null,
        byModel: new Map(),
        written: new Map(),
        read: new Set(),
        userWaitMs: 0,
        userWaits: 0,
        openPermissions: [],
        openQuestionsNoId: 0,
        lastTs: null,
        lastKind: null,
        pauseSinceLast: false,
        maxGap: null,
        maxGapStart: null,
        maxGapEnd: null,
        parentFromEvent: null,
        reverified: new Set(),
      };
      accs.set(e.agent_ref, acc);
      accByKey.set(acc.key, acc);
    }
    return acc;
  };
  const toolAcc = (acc: AgentAcc, tool: string | null): ToolAcc => {
    const name = tool ?? UNKNOWN_TOOL;
    let t = acc.byTool.get(name);
    if (t === undefined) {
      t = { calls: 0, errors: 0, total: null, max: null };
      acc.byTool.set(name, t);
    }
    return t;
  };

  const iterator = sqlite.prepare(EVENTS_SQL).iterate(sessionRef) as IterableIterator<LightEvent>;
  for (const e of iterator) {
    events += 1;
    if (events === 1) fromTs = e.ts_ms;
    toTs = e.ts_ms;
    if (e.seq > throughSeq) throughSeq = e.seq;
    kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
    sources.set(e.source, (sources.get(e.source) ?? 0) + 1);

    if (e.source === 'app') {
      // Step 4 of §6: user actions only feed M-16 and M-10b (convention 4).
      if (e.kind !== 'user_action' || e.ua_action === null || e.ua_outcome === null) continue;
      const inner = userActions.get(e.ua_action) ?? new Map<string, number>();
      inner.set(e.ua_outcome, (inner.get(e.ua_outcome) ?? 0) + 1);
      userActions.set(e.ua_action, inner);
      if (e.ua_outcome !== 'applied') continue;
      const target = keyOfColumn(agentById.get(e.agent_ref)?.agent_id ?? MAIN_COLUMN);
      switch (e.ua_action) {
        case 'pause':
          if (!openPauses.has(target)) {
            openPauses.set(target, e.ts_ms);
            const acc = accByKey.get(target);
            if (acc !== undefined) acc.pauseSinceLast = true;
          }
          break;
        case 'resume': {
          const start = openPauses.get(target);
          if (start !== undefined) {
            pausedMs.set(target, (pausedMs.get(target) ?? 0) + (e.ts_ms - start));
            openPauses.delete(target);
          }
          break;
        }
        case 'stop_agent':
          stopped.add(target);
          break;
        case 'stop_session':
          stopped.add(MAIN_KEY);
          break;
        default:
          break;
      }
      continue;
    }

    const acc = accOf(e);
    // M-11: gap with the previous event of the same agent.
    if (acc.lastTs !== null) {
      const ignored =
        acc.lastKind === 'question' || acc.lastKind === 'permission_request' || acc.pauseSinceLast;
      const gap = e.ts_ms - acc.lastTs;
      if (!ignored && (acc.maxGap === null || gap > acc.maxGap)) {
        acc.maxGap = gap;
        acc.maxGapStart = acc.lastTs;
        acc.maxGapEnd = e.ts_ms;
      }
    }
    acc.lastTs = e.ts_ms;
    acc.lastKind = e.kind;
    acc.pauseSinceLast = false;
    if (e.parent_agent_id !== null) acc.parentFromEvent ??= e.parent_agent_id;

    switch (e.kind) {
      case 'session_start':
        if (acc.isMain) acc.startTs ??= e.ts_ms;
        break;
      case 'session_end':
        if (acc.isMain) {
          acc.endTs = e.ts_ms;
          hasSessionEnd = true;
        }
        break;
      case 'agent_start':
        if (!acc.isMain) {
          acc.hasAgentStart = true;
          acc.startTs ??= e.ts_ms;
        }
        if (e.tool_use_id !== null && !agentStartByToolUse.has(e.tool_use_id)) {
          agentStartByToolUse.set(e.tool_use_id, acc.key);
        }
        break;
      case 'agent_end':
        if (!acc.isMain) acc.endTs = e.ts_ms;
        break;
      case 'prompt':
        if (acc.isMain) mainPromptSeqs.push(e.seq);
        break;
      case 'tool_start':
      case 'question': {
        acc.toolCalls += 1;
        toolAcc(acc, e.tool).calls += 1;
        if (e.tool_use_id === null) {
          unfinishedWithoutId += 1;
          if (e.kind === 'question') acc.openQuestionsNoId += 1;
          break;
        }
        openTools.add(e.tool_use_id);
        if (e.kind === 'question') questionWaits.set(e.tool_use_id, { acc, ts: e.ts_ms });
        if (e.kind === 'tool_start' && e.tool !== null && DELEGATION_TOOLS.has(e.tool)) {
          if (!tasks.has(e.tool_use_id)) {
            tasks.set(e.tool_use_id, {
              toolUseId: e.tool_use_id,
              startSeq: e.seq,
              startTs: e.ts_ms,
              caller: acc.key,
              subagentType: e.target,
              endTs: null,
              endKind: null,
              endSeq: null,
              spawned: null,
            });
          }
        }
        break;
      }
      case 'tool_end':
      case 'tool_error': {
        const id = e.tool_use_id;
        if (id !== null) openTools.delete(id);
        const t = toolAcc(acc, e.tool);
        if (e.duration_ms !== null) {
          acc.toolMs = (acc.toolMs ?? 0) + e.duration_ms;
          t.total = (t.total ?? 0) + e.duration_ms;
          t.max = t.max === null ? e.duration_ms : Math.max(t.max, e.duration_ms);
          slowTools.push({
            key: id ?? `seq:${String(e.seq)}`,
            tool: e.tool ?? UNKNOWN_TOOL,
            target: e.target,
            agentRef: acc.ref,
            duration: e.duration_ms,
          });
        }
        // M-10a: the question of this tool_use_id, then every permission request of the agent.
        if (id !== null) {
          const wait = questionWaits.get(id);
          if (wait !== undefined) {
            wait.acc.userWaitMs += e.ts_ms - wait.ts;
            wait.acc.userWaits += 1;
            questionWaits.delete(id);
          }
        }
        for (const start of acc.openPermissions) {
          acc.userWaitMs += e.ts_ms - start;
          acc.userWaits += 1;
        }
        acc.openPermissions = [];
        if (id !== null) {
          const task = tasks.get(id);
          if (task?.endKind === null) {
            task.endTs = e.ts_ms;
            task.endKind = e.kind;
            task.endSeq = e.seq;
            task.spawned = e.spawned_agent_id;
          }
        }
        if (e.kind === 'tool_error') {
          acc.toolErrors += 1;
          t.errors += 1;
          if (e.is_interrupt === 1) acc.interrupts += 1;
          if (e.tool !== null && SHELL_TOOLS.has(e.tool) && e.target !== null) failed.add(e.target);
          break;
        }
        if (e.tool === null) break;
        if (e.spawned_agent_id !== null && DELEGATION_TOOLS.has(e.tool)) {
          if (!spawnParent.has(e.spawned_agent_id)) spawnParent.set(e.spawned_agent_id, acc.key);
        }
        if (e.target === null) break;
        if (WRITE_TOOLS.has(e.tool)) {
          const path = normalizePath(e.target);
          acc.written.set(path, (acc.written.get(path) ?? 0) + 1);
        } else if (e.tool === READ_TOOL) {
          acc.read.add(normalizePath(e.target));
        } else if (SHELL_TOOLS.has(e.tool) && failed.has(e.target)) {
          acc.reverified.add(e.target);
        }
        break;
      }
      case 'permission_request':
        acc.openPermissions.push(e.ts_ms);
        break;
      case 'usage': {
        if (e.tok_input === null) break;
        if (e.message_id !== null) {
          if (acc.messageIds.has(e.message_id)) break;
          acc.messageIds.add(e.message_id);
        }
        acc.messages += 1;
        acc.tokens = addTok(acc.tokens, e);
        const model = e.model ?? UNKNOWN_MODEL;
        acc.byModel.set(model, addTok(acc.byModel.get(model) ?? null, e));
        break;
      }
      default:
        break;
    }
  }
  if (events === 0) return null;

  // ------------------------------------------------------------------ step 5: post-process
  let mainIsTechlead = false;
  for (const seq of mainPromptSeqs) {
    const prompt = stringField(payloadOf(seq), 'prompt');
    if (prompt?.startsWith('/techlead') === true) {
      mainIsTechlead = true;
      break;
    }
  }
  const mainAcc = accByKey.get(MAIN_KEY);
  if (mainAcc?.agentType === 'techlead') mainIsTechlead = true;

  interface AgentOut {
    readonly acc: AgentAcc;
    readonly internal: boolean;
    readonly role: AgentRoleMetric;
    readonly area: string | null;
    readonly start: number;
    readonly startInferred: boolean;
    readonly parent: string | null;
    readonly tokens: Tokens | null;
    correctionFiles: number;
    correctionEdits: number;
    readonly correctionPaths: string[];
    subtree: Tokens | null;
  }
  const outs = new Map<string, AgentOut>();
  for (const acc of accs.values()) {
    const internal = !acc.isMain && acc.agentType === '' && !acc.hasAgentStart;
    let role: Resolved;
    if (acc.isMain) {
      role = mainIsTechlead
        ? { role: 'techlead', area: 'techlead' }
        : { role: 'visitor', area: null };
    } else {
      role = resolveRole(acc.agentType);
    }
    const parent = acc.isMain ? null : (spawnParent.get(acc.key) ?? acc.parentFromEvent ?? null);
    const out: AgentOut = {
      acc,
      internal,
      role: role.role,
      area: role.area,
      start: acc.startTs ?? acc.firstTs,
      startInferred: acc.startTs === null,
      parent,
      tokens: tokensFromAcc(acc.tokens),
      correctionFiles: 0,
      correctionEdits: 0,
      correctionPaths: [],
      subtree: null,
    };
    if (!internal && role.role === 'lead') {
      for (const [path, count] of acc.written) {
        if (!isCorrectionPath(path, session.dir_key)) continue;
        out.correctionFiles += 1;
        out.correctionEdits += count;
        out.correctionPaths.push(path);
      }
    }
    outs.set(acc.key, out);
  }
  const metricAgents = [...outs.values()].filter((o) => !o.internal);

  // tokens_subtree: the agent and every descendant by `parent` (cycle-safe).
  const children = new Map<string, string[]>();
  for (const o of metricAgents) {
    if (o.parent === null || o.parent === o.acc.key) continue;
    const list = children.get(o.parent) ?? [];
    list.push(o.acc.key);
    children.set(o.parent, list);
  }
  for (const o of metricAgents) {
    const seen = new Set<string>([o.acc.key]);
    const stack = [o.acc.key];
    const groups: (Tokens | null)[] = [];
    while (stack.length > 0) {
      const key = stack.pop();
      if (key === undefined) break;
      const node = outs.get(key);
      if (node !== undefined && !node.internal) groups.push(node.tokens);
      for (const child of children.get(key) ?? []) {
        if (seen.has(child)) continue;
        seen.add(child);
        stack.push(child);
      }
    }
    o.subtree = sumTokens(groups);
  }

  // Tasks (§2.2), in start order (the map keeps insertion order, which is the (ts, seq) order).
  const taskRows: Omit<TaskRow, 'id'>[] = [];
  interface TaskOut {
    readonly row: Omit<TaskRow, 'id'>;
    readonly executorKey: string | null;
    readonly caller: string;
  }
  const taskOuts: TaskOut[] = [];
  for (const task of tasks.values()) {
    const startPayload = payloadOf(task.startSeq);
    const input = objectField(startPayload, 'tool_input');
    const description = stringField(input, 'description');
    const prompt = stringField(input, 'prompt');
    const taskId =
      (description === null ? null : TASK_ID_IN_DESCRIPTION.exec(description)?.[1]) ??
      (prompt === null ? null : TASK_ID_IN_PROMPT.exec(prompt)?.[1]) ??
      null;
    const waveMatch = taskId === null ? null : WAVE_PREFIX.exec(taskId);
    const executorKey = task.spawned ?? agentStartByToolUse.get(task.toolUseId) ?? null;
    const executor = executorKey === null ? undefined : outs.get(executorKey);
    let async = false;
    if (task.endKind === 'tool_end' && task.endSeq !== null) {
      const response = objectField(payloadOf(task.endSeq), 'tool_response');
      async = stringField(response, 'status') === 'async_launched';
    }
    let status: TaskStatus;
    let end: number | null;
    if (task.endKind === null) {
      status = 'open';
      end = null;
    } else if (task.endKind === 'tool_error') {
      status = 'error';
      end = task.endTs;
    } else if (async) {
      status = 'async';
      end = executor?.acc.endTs ?? null;
    } else {
      status = 'completed';
      end = task.endTs;
    }
    const row: Omit<TaskRow, 'id'> = {
      session_ref: sessionRef,
      tool_use_id: task.toolUseId,
      task_id: taskId,
      description: description === null ? null : truncate(description, TASK_DESCRIPTION_MAX),
      subagent_type: task.subagentType,
      level: taskLevel(task.subagentType),
      caller_agent_ref: refOfKey(task.caller) ?? 0,
      executor_agent_ref: executorKey === null ? null : refOfKey(executorKey),
      start_ms: task.startTs,
      end_ms: end,
      status,
      wave_number: waveMatch?.[1] === undefined ? null : Number(waveMatch[1]),
    };
    taskRows.push(row);
    taskOuts.push({ row, executorKey, caller: task.caller });
  }

  // Waves (§2.3): connected components of lead tasks of the main thread, by start.
  const groups = groupWaves(
    taskOuts.filter((t) => t.caller === MAIN_KEY && t.row.level === 'lead'),
    (t) => t.row,
  );
  const endOf = (key: string): number | null => outs.get(key)?.acc.endTs ?? null;
  const waveRows: WaveRow[] = groups.map((group, i) => {
    const index = i + 1;
    const first = group[0];
    const firstId = first?.row.task_id ?? null;
    const prefix = firstId === null ? null : /^(O\d+)-/.exec(firstId)?.[1];
    const start = Math.min(...group.map((t) => t.row.start_ms));
    const open = group.some((t) => t.row.end_ms === null);
    const end = open ? null : Math.max(...group.map((t) => t.row.end_ms ?? 0));
    const durations = group.map((t) =>
      t.row.end_ms === null ? null : t.row.end_ms - t.row.start_ms,
    );
    const work = durations.some((d) => d === null)
      ? null
      : durations.reduce<number>((s, d) => s + (d ?? 0), 0);
    // M-04 critical lead: task with the largest end (ties: smaller start); undefined while the wave is open.
    let criticalKey: string | null = null;
    if (!open) {
      const critical = [...group].sort(
        (a, b) => (b.row.end_ms ?? 0) - (a.row.end_ms ?? 0) || a.row.start_ms - b.row.start_ms,
      )[0];
      criticalKey = critical?.executorKey ?? null;
    }
    // M-15c: from the critical lead, repeatedly the (closed) child with the largest end.
    const path: string[] = [];
    if (criticalKey !== null) {
      const seen = new Set<string>();
      let current: string | null = criticalKey;
      while (current !== null && !seen.has(current)) {
        seen.add(current);
        path.push(current);
        const next: string | undefined = (children.get(current) ?? [])
          .filter((c) => endOf(c) !== null && !seen.has(c))
          .sort(
            (a, b) =>
              (endOf(b) ?? 0) - (endOf(a) ?? 0) ||
              (outs.get(a)?.start ?? 0) - (outs.get(b)?.start ?? 0) ||
              cmp(a, b),
          )[0];
        current = next ?? null;
      }
    }
    return {
      session_ref: sessionRef,
      idx: index,
      wave_id: prefix ?? `W${String(index)}`,
      start_ms: start,
      end_ms: end,
      duration_ms: end === null ? null : end - start,
      tasks: group.length,
      work_ms: work,
      leads_json: JSON.stringify(group.map((t) => t.row.subagent_type ?? '')),
      critical_lead_ref: criticalKey === null ? null : refOfKey(criticalKey),
      critical_path_json: JSON.stringify(path),
    };
  });

  // Rows of the agent tables (internal agents are kept with internal = 1 and excluded by every reader).
  const agentRows2: AgentMetricsRow[] = [];
  const toolStats: AgentToolStatRow[] = [];
  const modelTokens: AgentModelTokensRow[] = [];
  const files: AgentFileRow[] = [];
  for (const o of outs.values()) {
    const a = o.acc;
    const end = a.endTs;
    const parentRef = o.parent === null ? null : refOfKey(o.parent);
    agentRows2.push({
      agent_ref: a.ref,
      session_ref: sessionRef,
      role: o.role,
      area: o.area,
      internal: o.internal ? 1 : 0,
      parent_ref: parentRef,
      start_ms: o.start,
      start_inferred: o.startInferred ? 1 : 0,
      end_ms: end,
      open: end === null ? 1 : 0,
      duration_ms: end === null ? null : end - o.start,
      tool_calls: a.toolCalls,
      tool_errors: a.toolErrors,
      interrupts: a.interrupts,
      messages: a.messages,
      ...tokenColumns(o.tokens),
      ...subColumns(o.subtree),
      tool_ms: a.toolMs,
      user_wait_ms: a.userWaitMs,
      user_waits: a.userWaits,
      open_waits:
        a.openPermissions.length +
        a.openQuestionsNoId +
        [...questionWaits.values()].filter((w) => w.acc === a).length,
      paused_ms: pausedMs.get(a.key) ?? 0,
      stopped_by_user: stopped.has(a.key) ? 1 : 0,
      max_gap_ms: a.maxGap,
      max_gap_start_ms: a.maxGapStart,
      max_gap_end_ms: a.maxGapEnd,
      files_read: a.read.size,
      correction_files: o.correctionFiles,
      correction_edits: o.correctionEdits,
    });
    for (const [tool, t] of a.byTool) {
      toolStats.push({
        agent_ref: a.ref,
        tool,
        calls: t.calls,
        errors: t.errors,
        total_ms: t.total,
        max_ms: t.max,
      });
    }
    for (const [model, t] of a.byModel) {
      modelTokens.push({
        agent_ref: a.ref,
        model,
        tok_input: t.input,
        tok_output: t.output,
        tok_cache_creation: t.cacheCreation,
        tok_cache_read: t.cacheRead,
      });
    }
    for (const path of a.written.keys()) files.push({ agent_ref: a.ref, kind: 'written', path });
    for (const path of o.correctionPaths)
      files.push({ agent_ref: a.ref, kind: 'correction', path });
  }

  // M-14 reverifications: QA agents of the team.
  const reverifications = metricAgents
    .filter((o) => o.role !== 'visitor' && o.area === 'qa')
    .flatMap((o) =>
      [...o.acc.reverified].map((command) => ({
        agent: o.acc.key,
        agent_type: o.acc.isMain ? null : o.acc.agentType,
        command,
      })),
    )
    .sort((x, y) => cmp(x.agent, y.agent) || cmp(x.command, y.command));

  const internalAgents = [...outs.values()]
    .filter((o) => o.internal)
    .map((o) => ({ agent_id: o.acc.key, end: o.acc.endTs === null ? null : iso(o.acc.endTs) }))
    .sort((x, y) => cmp(x.agent_id, y.agent_id));

  // M-15i slowest tools (top 10, stored).
  const slowCandidates: RankCandidate[] = slowTools
    .filter((s) => outs.get(accs.get(s.agentRef)?.key ?? '')?.internal !== true)
    .map((s) => {
      const acc = accs.get(s.agentRef);
      return {
        key: s.key,
        label: s.tool,
        value: s.duration,
        detail: {
          tool: s.tool,
          target: s.target,
          agent: acc?.key ?? null,
          agent_type: acc === undefined || acc.isMain ? null : acc.agentType,
        },
      };
    });

  const counts = sortedCounts(userActions);
  const ratioValue = deliveredRatio(counts);
  const sessionTokens = sumTokens(metricAgents.map((o) => o.tokens));
  const row: Omit<SessionAggregateRow, 'computed_ms'> = {
    session_ref: sessionRef,
    metrics_version: METRICS_VERSION,
    through_seq: throughSeq,
    from_ms: fromTs,
    to_ms: toTs,
    duration_ms: toTs - fromTs,
    active: hasSessionEnd ? 0 : 1,
    events,
    kinds_json: JSON.stringify(Object.fromEntries(kinds)),
    sources_json: JSON.stringify(Object.fromEntries(sources)),
    unfinished_tool_calls: openTools.size + unfinishedWithoutId,
    user_actions_json: JSON.stringify(counts),
    // The column is CHECKed to [0, 1]; a ratio above 1 (more deliveries than queued) is kept only in
    // user_actions_json and recomputed by the reader (qualidade.md, Dúvidas).
    messages_delivered_ratio: ratioValue !== null && ratioValue <= 1 ? ratioValue : null,
    reverifications_json: JSON.stringify(reverifications),
    internal_agents_json: JSON.stringify(internalAgents),
    slowest_tools_json: JSON.stringify(rank(slowCandidates, STORED_SLOWEST_TOOLS)),
    n_agents: metricAgents.length,
    n_team_agents: metricAgents.filter((o) => o.role !== 'visitor').length,
    n_visitors: metricAgents.filter((o) => o.role === 'visitor').length,
    tool_calls: metricAgents.reduce((s, o) => s + o.acc.toolCalls, 0),
    tool_errors: metricAgents.reduce((s, o) => s + o.acc.toolErrors, 0),
    ...tokenColumns(sessionTokens),
    agents_with_tokens: metricAgents.filter((o) => o.tokens !== null).length,
    user_wait_ms: metricAgents.reduce((s, o) => s + o.acc.userWaitMs, 0),
  };

  return {
    sessionRef,
    sessionId: session.session_id,
    session: row,
    agents: agentRows2,
    toolStats,
    modelTokens,
    files,
    tasks: taskRows,
    waves: waveRows,
    payloadErrors,
  };
}

function subColumns(t: Tokens | null): {
  tok_sub_input: number | null;
  tok_sub_output: number | null;
  tok_sub_cache_creation: number | null;
  tok_sub_cache_read: number | null;
} {
  const c = tokenColumns(t);
  return {
    tok_sub_input: c.tok_input,
    tok_sub_output: c.tok_output,
    tok_sub_cache_creation: c.tok_cache_creation,
    tok_sub_cache_read: c.tok_cache_read,
  };
}
