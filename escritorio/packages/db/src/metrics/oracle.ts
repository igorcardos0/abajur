import {
  EVENT_KINDS,
  EVENT_SOURCES,
  dedupKey,
  resolveAgent,
  type EventKind,
  type EventSource,
  type JsonValue,
  type NormalizedEvent,
} from '@escritorio/contracts';
import type {
  AgentMetrics,
  Ranked,
  SessionMetrics,
  TaskMetrics,
  Tokens,
  WaveMetrics,
} from './types.ts';

/*
 * TEST ORACLE (used only by the tests; not exported by the package).
 *
 * A second, deliberately naive computation of docs/dados/metricas.md, written straight from the text (§2, §3, §6)
 * over the in-memory `NormalizedEvent[]`, WITHOUT reusing anything of the refresh (compute.ts / definitions.ts /
 * queries.ts) nor of the database helpers (`normalizePath` is re-implemented here). It favours readability over
 * speed: many passes, filters and searches. The tests compare it with what the database materializes for the parts
 * that `expected.json` does not cover (tasks, waits, pauses, gaps, tokens_subtree, critical_path, by_tool,
 * by_category, user actions) and for everything else as a bonus.
 *
 * Choices where metricas.md is silent are the same conservative readings documented in docs/dados/qualidade.md
 * ("Dúvidas"); they are re-stated next to the code below.
 */

export type OracleSession = Omit<SessionMetrics, 'bottlenecks' | 'freshness' | 'as_of'> & {
  slowest_tools: Ranked[];
};

type Ev = NormalizedEvent;

function codeOrder(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function norm(path: string): string {
  // convention 9: "\" -> "/", lowercase, no trailing "/"
  let p = path.split('\\').join('/').toLowerCase();
  while (p.endsWith('/')) p = p.slice(0, -1);
  return p;
}

function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

function tsOf(e: Ev): number {
  return Date.parse(e.ts);
}

function field(value: JsonValue | undefined, name: string): JsonValue | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value[name];
}

function text(value: JsonValue | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

function plusTokens(a: Tokens | null, b: Tokens | null): Tokens | null {
  if (a === null) return b === null ? null : { ...b };
  if (b === null) return { ...a };
  const input = a.input + b.input;
  const output = a.output + b.output;
  const cc = a.cache_creation + b.cache_creation;
  const cr = a.cache_read + b.cache_read;
  return { input, output, cache_creation: cc, cache_read: cr, total: input + output + cc + cr };
}

const CATEGORY: Record<string, string> = {
  Read: 'leitura',
  Glob: 'leitura',
  Grep: 'leitura',
  NotebookRead: 'leitura',
  Write: 'escrita',
  Edit: 'escrita',
  NotebookEdit: 'escrita',
  Bash: 'comando',
  PowerShell: 'comando',
  WebFetch: 'web',
  WebSearch: 'web',
  Agent: 'delegacao',
  Task: 'delegacao',
  AskUserQuestion: 'interacao',
  TodoWrite: 'planejamento',
  ExitPlanMode: 'planejamento',
  EnterPlanMode: 'planejamento',
};
const ALL_CATEGORIES = [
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

const isWrite = (tool: string | undefined): boolean =>
  tool === 'Write' || tool === 'Edit' || tool === 'NotebookEdit';
const isShell = (tool: string | undefined): boolean => tool === 'Bash' || tool === 'PowerShell';
const isDelegation = (tool: string | undefined): boolean => tool === 'Agent' || tool === 'Task';
const isEnd = (e: Ev): boolean => e.kind === 'tool_end' || e.kind === 'tool_error';
const isStart = (e: Ev): boolean => e.kind === 'tool_start' || e.kind === 'question';

/** The oracle: every number of one session, from the raw events (any order, duplicates allowed). */
export function oracleSession(input: readonly Ev[], asOfMs?: number): OracleSession {
  // §6 step 1: dedup (first one wins, also by event_id); step 2: order by (ts, arrival).
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const kept: Ev[] = [];
  for (const e of input) {
    if (seenIds.has(e.event_id) || seenKeys.has(dedupKey(e))) continue;
    seenIds.add(e.event_id);
    seenKeys.add(dedupKey(e));
    kept.push(e);
  }
  const all = kept
    .map((e, arrival) => ({ e, arrival }))
    .sort((a, b) => tsOf(a.e) - tsOf(b.e) || a.arrival - b.arrival)
    .map((x) => x.e);
  const first = all[0];
  const last = all[all.length - 1];
  if (first === undefined || last === undefined) throw new Error('oracle: no events');
  const position = new Map(all.map((e, i) => [e, i]));
  const pos = (e: Ev): number => position.get(e) ?? -1;

  const keyOf = (e: Ev): string => e.agent_id ?? 'main';
  const observed = all.filter((e) => e.source !== 'app');
  const app = all.filter((e) => e.source === 'app');
  const agentKeys: string[] = [];
  for (const e of observed) if (!agentKeys.includes(keyOf(e))) agentKeys.push(keyOf(e));
  // Memoized only to keep the test suite fast; the definition is still "filter the events of the agent".
  const byAgent = new Map<string, Ev[]>();
  const eventsOf = (key: string): Ev[] => {
    let list = byAgent.get(key);
    if (list === undefined) {
      list = observed.filter((e) => keyOf(e) === key);
      byAgent.set(key, list);
    }
    return list;
  };
  const typeOf = (key: string): string | null => {
    if (key === 'main') return null;
    const withType = eventsOf(key).find((e) => e.agent_type !== undefined);
    return withType?.agent_type ?? null;
  };
  const hasAgentStart = (key: string): boolean =>
    eventsOf(key).some((e) => e.kind === 'agent_start');
  const isInternal = (key: string): boolean =>
    key !== 'main' && typeOf(key) === '' && !hasAgentStart(key);

  const mainIsTechlead =
    eventsOf('main').some(
      (e) => e.kind === 'prompt' && text(e.payload.prompt)?.startsWith('/techlead') === true,
    ) || eventsOf('main').some((e) => e.agent_type === 'techlead');

  const roleOf = (key: string): { role: AgentMetrics['role']; area: string | null } => {
    if (key === 'main')
      return mainIsTechlead
        ? { role: 'techlead', area: 'techlead' }
        : { role: 'visitor', area: null };
    const r = resolveAgent(typeOf(key));
    return r.kind === 'team' ? { role: r.role, area: r.area } : { role: 'visitor', area: null };
  };

  const parentOf = (key: string): string | null => {
    if (key === 'main') return null;
    const spawner = observed.find(
      (e) => e.kind === 'tool_end' && isDelegation(e.tool) && e.spawned_agent_id === key,
    );
    if (spawner !== undefined) return keyOf(spawner);
    return eventsOf(key).find((e) => e.parent_agent_id !== undefined)?.parent_agent_id ?? null;
  };

  // M-10b pauses: intervals per target agent (applied pause -> next applied resume of the same target).
  const pauseStarts = new Map<string, number[]>(); // positions in the ordered list
  const pausedTotal = new Map<string, number>();
  const stoppedKeys = new Set<string>();
  for (const key of new Set(app.map(keyOf))) {
    let openAt: Ev | null = null;
    for (const e of app.filter((x) => keyOf(x) === key)) {
      if (e.kind !== 'user_action' || e.outcome !== 'applied') continue;
      if (e.action === 'pause' && openAt === null) {
        openAt = e;
        pauseStarts.set(key, [...(pauseStarts.get(key) ?? []), pos(e)]);
      } else if (e.action === 'resume' && openAt !== null) {
        pausedTotal.set(key, (pausedTotal.get(key) ?? 0) + (tsOf(e) - tsOf(openAt)));
        openAt = null;
      }
      if (e.action === 'stop_agent') stoppedKeys.add(key);
      if (e.action === 'stop_session') stoppedKeys.add('main');
    }
  }

  interface Partial {
    m: AgentMetrics;
    writes: Ev[];
  }
  const partials = new Map<string, Partial>();
  for (const key of agentKeys) {
    const evs = eventsOf(key);
    const firstEv = evs[0];
    if (firstEv === undefined) continue;
    const startEv =
      key === 'main'
        ? evs.find((e) => e.kind === 'session_start')
        : evs.find((e) => e.kind === 'agent_start');
    const endEvs = evs.filter((e) => e.kind === (key === 'main' ? 'session_end' : 'agent_end'));
    const endEv = endEvs[endEvs.length - 1];
    const start = tsOf(startEv ?? firstEv);
    const end = endEv === undefined ? null : tsOf(endEv);
    const ref = asOfMs ?? tsOf(last);

    const starts = evs.filter(isStart);
    const errors = evs.filter((e) => e.kind === 'tool_error');
    const ends = evs.filter(isEnd);
    const byTool: AgentMetrics['by_tool'] = {};
    const toolName = (e: Ev): string => e.tool ?? 'desconhecida';
    for (const name of [...new Set([...starts, ...ends].map(toolName))].sort(codeOrder)) {
      const timed = ends.filter((e) => toolName(e) === name && e.duration_ms !== undefined);
      byTool[name] = {
        calls: starts.filter((e) => toolName(e) === name).length,
        errors: errors.filter((e) => toolName(e) === name).length,
        total_ms: timed.length === 0 ? null : timed.reduce((s, e) => s + (e.duration_ms ?? 0), 0),
        max_ms: timed.length === 0 ? null : Math.max(...timed.map((e) => e.duration_ms ?? 0)),
      };
    }
    const byCategory = Object.fromEntries(
      ALL_CATEGORIES.map((c) => [c, 0]),
    ) as AgentMetrics['by_category'];
    for (const e of starts) {
      const name = toolName(e);
      const category = (CATEGORY[name] ??
        (name.startsWith('mcp__') ? 'mcp' : 'outras')) as keyof AgentMetrics['by_category'];
      byCategory[category] += 1;
    }
    const timedAll = ends.filter((e) => e.duration_ms !== undefined);

    // Tokens: one usage per message_id (usage without message_id: each one counts).
    const usages: Ev[] = [];
    for (const e of evs.filter((x) => x.kind === 'usage' && x.usage !== undefined)) {
      if (e.message_id !== undefined && usages.some((u) => u.message_id === e.message_id)) continue;
      usages.push(e);
    }
    let tokens: Tokens | null = null;
    const byModel: Record<string, Tokens> = {};
    for (const u of usages) {
      const usage = u.usage;
      if (usage === undefined) continue;
      const t: Tokens = {
        input: usage.input_tokens,
        output: usage.output_tokens,
        cache_creation: usage.cache_creation_input_tokens,
        cache_read: usage.cache_read_input_tokens,
        total:
          usage.input_tokens +
          usage.output_tokens +
          usage.cache_creation_input_tokens +
          usage.cache_read_input_tokens,
      };
      tokens = plusTokens(tokens, t);
      const model = usage.model ?? 'desconhecido';
      byModel[model] = plusTokens(byModel[model] ?? null, t) ?? t;
    }
    const sortedModels: Record<string, Tokens> = {};
    for (const m of Object.keys(byModel).sort(codeOrder)) {
      const v = byModel[m];
      if (v !== undefined) sortedModels[m] = v;
    }

    // M-10a waits.
    let waitMs = 0;
    let waits = 0;
    let openWaits = 0;
    for (const q of evs.filter((e) => e.kind === 'question')) {
      const close =
        q.tool_use_id === undefined
          ? undefined
          : observed.find((e) => isEnd(e) && e.tool_use_id === q.tool_use_id && pos(e) > pos(q));
      if (close === undefined) openWaits += 1;
      else {
        waitMs += tsOf(close) - tsOf(q);
        waits += 1;
      }
    }
    for (const p of evs.filter((e) => e.kind === 'permission_request')) {
      const close = evs.find((e) => isEnd(e) && pos(e) > pos(p));
      if (close === undefined) openWaits += 1;
      else {
        waitMs += tsOf(close) - tsOf(p);
        waits += 1;
      }
    }

    // M-11 gaps.
    let maxGap: number | null = null;
    let gapStart: number | null = null;
    let gapEnd: number | null = null;
    const starts2 = pauseStarts.get(key) ?? [];
    for (let i = 0; i + 1 < evs.length; i += 1) {
      const a = evs[i];
      const b = evs[i + 1];
      if (a === undefined || b === undefined) continue;
      if (a.kind === 'question' || a.kind === 'permission_request') continue;
      if (starts2.some((p) => p > pos(a) && p < pos(b))) continue;
      const gap = tsOf(b) - tsOf(a);
      if (maxGap === null || gap > maxGap) {
        maxGap = gap;
        gapStart = tsOf(a);
        gapEnd = tsOf(b);
      }
    }

    const writes = evs.filter(
      (e) => e.kind === 'tool_end' && isWrite(e.tool) && e.target !== undefined,
    );
    const reads = evs.filter(
      (e) => e.kind === 'tool_end' && e.tool === 'Read' && e.target !== undefined,
    );
    const { role, area } = roleOf(key);
    const type = typeOf(key);
    partials.set(key, {
      writes,
      m: {
        agent_key: key,
        agent_id: key === 'main' ? null : key,
        agent_type: type,
        name: key === 'main' ? (mainIsTechlead ? 'techlead' : 'main') : (type ?? key),
        role,
        area,
        parent: parentOf(key),
        start: toIso(start),
        start_inferred: startEv === undefined,
        end: end === null ? null : toIso(end),
        open: end === null,
        // M-01 (version 1.1): closed -> end - start; open -> the partial as_of - start (clamped at 0).
        duration_ms: end === null ? Math.max(0, ref - start) : end - start,
        elapsed_ms: end === null ? Math.max(0, ref - start) : null,
        tool_calls: starts.length,
        tool_errors: errors.length,
        error_rate: starts.length === 0 ? null : errors.length / starts.length,
        interrupts: errors.filter((e) => e.payload.is_interrupt === true).length,
        messages: usages.length,
        tokens,
        tokens_subtree: null,
        tool_ms:
          timedAll.length === 0 ? null : timedAll.reduce((s, e) => s + (e.duration_ms ?? 0), 0),
        user_wait_ms: waitMs,
        user_waits: waits,
        open_waits: openWaits,
        paused_ms: pausedTotal.get(key) ?? 0,
        stopped_by_user: stoppedKeys.has(key),
        max_gap_ms: maxGap,
        max_gap_start: gapStart === null ? null : toIso(gapStart),
        max_gap_end: gapEnd === null ? null : toIso(gapEnd),
        files_written: [...new Set(writes.map((e) => norm(e.target ?? '')))].sort(codeOrder),
        files_read: new Set(reads.map((e) => norm(e.target ?? ''))).size,
        correction_files: 0,
        correction_edits: 0,
        by_tool: byTool,
        by_category: byCategory,
        by_model: sortedModels,
      },
    });
  }

  const visibleKeys = agentKeys.filter((k) => !isInternal(k));
  const projectNorm =
    first.project_dir === null || first.project_dir.trim() === ''
      ? null
      : norm(first.project_dir.trim());
  const correctionPathsOf = new Map<string, string[]>();
  for (const key of visibleKeys) {
    const p = partials.get(key);
    if (p?.m.role !== 'lead') continue;
    const qualifies = (path: string): boolean => {
      if (projectNorm !== null) {
        if (!path.startsWith(`${projectNorm}/`)) return false;
        const rel = path.slice(projectNorm.length + 1);
        return !(rel.startsWith('docs/') || rel.startsWith('.claude/'));
      }
      const segments = path.split('/');
      return !segments.slice(0, -1).some((s) => s === 'docs' || s === '.claude');
    };
    const edits = p.writes.filter((e) => qualifies(norm(e.target ?? '')));
    const files = [...new Set(edits.map((e) => norm(e.target ?? '')))].sort(codeOrder);
    p.m.correction_files = files.length;
    p.m.correction_edits = edits.length;
    correctionPathsOf.set(key, files);
  }

  // tokens_subtree: recursive over `parent`, each agent counted once.
  const childrenOf = (key: string): string[] =>
    visibleKeys.filter((k) => k !== key && partials.get(k)?.m.parent === key);
  for (const key of visibleKeys) {
    const visited = new Set<string>();
    const visit = (k: string): Tokens | null => {
      if (visited.has(k)) return null;
      visited.add(k);
      let sum = partials.get(k)?.m.tokens ?? null;
      for (const c of childrenOf(k)) sum = plusTokens(sum, visit(c));
      return sum;
    };
    const p = partials.get(key);
    if (p !== undefined) p.m.tokens_subtree = visit(key);
  }

  const agents: Record<string, AgentMetrics> = {};
  for (const key of [...visibleKeys].sort((a, b) => {
    const ma = partials.get(a)?.m;
    const mb = partials.get(b)?.m;
    return Date.parse(ma?.start ?? '') - Date.parse(mb?.start ?? '') || codeOrder(a, b);
  })) {
    const p = partials.get(key);
    if (p !== undefined) agents[key] = p.m;
  }

  // Tasks.
  const tasks: TaskMetrics[] = [];
  for (const s of observed.filter(
    (e) => e.kind === 'tool_start' && isDelegation(e.tool) && e.tool_use_id !== undefined,
  )) {
    const id = s.tool_use_id ?? '';
    const end = observed.find((e) => isEnd(e) && e.tool_use_id === id && pos(e) > pos(s));
    const input = s.payload.tool_input;
    const description = text(field(input, 'description'));
    const prompt = text(field(input, 'prompt'));
    const fromDescription =
      description === null ? null : /^(O\d+-[A-Z]{2}-\d+(?:\.\d+)?)\b/.exec(description);
    const fromPrompt =
      prompt === null ? null : /tarefas\/(O\d+-[A-Z]{2}-\d+(?:\.\d+)?)-/.exec(prompt);
    const taskId = fromDescription?.[1] ?? fromPrompt?.[1] ?? null;
    const startedBy = observed.find((e) => e.kind === 'agent_start' && e.tool_use_id === id);
    const executor = end?.spawned_agent_id ?? (startedBy === undefined ? null : keyOf(startedBy));
    const exec = executor === null ? undefined : agents[executor];
    const isAsync =
      end?.kind === 'tool_end' &&
      text(field(end.payload.tool_response, 'status')) === 'async_launched';
    let status: TaskMetrics['status'];
    let endMs: number | null;
    if (end === undefined) {
      status = 'open';
      endMs = null;
    } else if (end.kind === 'tool_error') {
      status = 'error';
      endMs = tsOf(end);
    } else if (isAsync) {
      status = 'async';
      endMs = exec?.end === null || exec?.end === undefined ? null : Date.parse(exec.end);
    } else {
      status = 'completed';
      endMs = tsOf(end);
    }
    const r = resolveAgent(s.target ?? null);
    const level: TaskMetrics['level'] =
      r.kind === 'team' && r.role === 'lead'
        ? 'lead'
        : r.kind === 'team' && r.role === 'sub'
          ? 'sub'
          : 'adhoc';
    const wave = taskId === null ? null : /^O(\d+)-/.exec(taskId);
    const executorKnown = executor !== null && agentKeys.includes(executor);
    tasks.push({
      task_key: id,
      task_id: taskId,
      description: description === null ? null : Array.from(description).slice(0, 200).join(''),
      level,
      subagent_type: s.target ?? null,
      caller: keyOf(s),
      executor: executorKnown ? executor : null,
      executor_type: executorKnown ? typeOf(executor) : null,
      start: toIso(tsOf(s)),
      end: endMs === null ? null : toIso(endMs),
      status,
      duration_ms: endMs === null ? null : endMs - tsOf(s),
      executor_duration_ms: exec?.duration_ms ?? null,
      wave_number: wave?.[1] === undefined ? null : Number(wave[1]),
      tool_calls: exec?.tool_calls ?? 0,
      tool_errors: exec?.tool_errors ?? 0,
      tokens_subtree: exec?.tokens_subtree ?? null,
      correction_files: exec?.correction_files ?? 0,
      correction_edits: exec?.correction_edits ?? 0,
    });
  }

  // Waves: overlapping lead tasks of the main thread (an open task overlaps everything after it).
  const leadTasks = tasks
    .filter((t) => t.caller === 'main' && t.level === 'lead')
    .map((t, i) => ({ t, i }))
    .sort((a, b) => Date.parse(a.t.start) - Date.parse(b.t.start) || a.i - b.i)
    .map((x) => x.t);
  const components: TaskMetrics[][] = [];
  for (const t of leadTasks) {
    const current = components[components.length - 1];
    const reach =
      current === undefined
        ? null
        : current.some((c) => c.end === null)
          ? Number.POSITIVE_INFINITY
          : Math.max(...current.map((c) => Date.parse(c.end ?? '')));
    if (current !== undefined && reach !== null && Date.parse(t.start) <= reach) current.push(t);
    else components.push([t]);
  }
  const waves: WaveMetrics[] = components.map((group, i) => {
    const index = i + 1;
    const open = group.some((t) => t.end === null);
    const start = Math.min(...group.map((t) => Date.parse(t.start)));
    const end = open ? null : Math.max(...group.map((t) => Date.parse(t.end ?? '')));
    const work = group.some((t) => t.duration_ms === null)
      ? null
      : group.reduce((s, t) => s + (t.duration_ms ?? 0), 0);
    const prefix =
      group[0]?.task_id === null || group[0] === undefined
        ? null
        : /^(O\d+)-/.exec(group[0].task_id)?.[1];
    let criticalLead: string | null = null;
    if (!open) {
      let best: TaskMetrics | undefined;
      for (const t of group) {
        if (
          best === undefined ||
          Date.parse(t.end ?? '') > Date.parse(best.end ?? '') ||
          (Date.parse(t.end ?? '') === Date.parse(best.end ?? '') &&
            Date.parse(t.start) < Date.parse(best.start))
        ) {
          best = t;
        }
      }
      criticalLead = best?.executor ?? null;
    }
    const path: string[] = [];
    let node = criticalLead;
    while (node !== null && !path.includes(node)) {
      path.push(node);
      const kids = childrenOf(node)
        .filter((k) => agents[k]?.end !== null && agents[k] !== undefined && !path.includes(k))
        .sort(
          (a, b) =>
            Date.parse(agents[b]?.end ?? '') - Date.parse(agents[a]?.end ?? '') ||
            Date.parse(agents[a]?.start ?? '') - Date.parse(agents[b]?.start ?? '') ||
            codeOrder(a, b),
        );
      node = kids[0] ?? null;
    }
    let tokens: Tokens | null = null;
    for (const ex of new Set(group.map((t) => t.executor))) {
      if (ex !== null) tokens = plusTokens(tokens, agents[ex]?.tokens_subtree ?? null);
    }
    const duration = end === null ? null : end - start;
    return {
      index,
      id: prefix ?? `W${String(index)}`,
      leads: group.map((t) => t.subagent_type ?? ''),
      tasks: group.length,
      start: toIso(start),
      end: end === null ? null : toIso(end),
      duration_ms: duration,
      work_ms: work,
      parallelism: work === null || duration === null || duration === 0 ? null : work / duration,
      critical_lead:
        criticalLead !== null && agentKeys.includes(criticalLead) ? criticalLead : null,
      critical_path: path,
      tokens,
    };
  });

  // Session level.
  const kinds = Object.fromEntries(
    EVENT_KINDS.map((k) => [k, all.filter((e) => e.kind === k).length]),
  ) as Record<EventKind, number>;
  const sources = Object.fromEntries(
    EVENT_SOURCES.map((s) => [s, all.filter((e) => e.source === s).length]),
  ) as Record<EventSource, number>;
  const unfinished = observed.filter(
    (s) =>
      isStart(s) &&
      (s.tool_use_id === undefined ||
        !observed.some((e) => isEnd(e) && e.tool_use_id === s.tool_use_id && pos(e) > pos(s))),
  ).length;
  const userActions: Record<string, Record<string, number>> = {};
  for (const action of [
    ...new Set(app.map((e) => (e.kind === 'user_action' ? e.action : ''))),
  ].sort(codeOrder)) {
    const row: Record<string, number> = {};
    const ofAction = app.filter((e) => e.kind === 'user_action' && e.action === action);
    for (const outcome of [
      ...new Set(ofAction.map((e) => (e.kind === 'user_action' ? e.outcome : ''))),
    ].sort(codeOrder)) {
      row[outcome] = ofAction.filter(
        (e) => e.kind === 'user_action' && e.outcome === outcome,
      ).length;
    }
    userActions[action] = row;
  }
  const message = userActions.message;
  const ratio =
    message === undefined || (message.queued ?? 0) === 0
      ? null
      : (message.delivered ?? 0) / (message.queued ?? 0);

  const visible = Object.values(agents);
  const failedBefore = (cmd: string, at: Ev): boolean =>
    observed.some(
      (e) => e.kind === 'tool_error' && isShell(e.tool) && e.target === cmd && pos(e) < pos(at),
    );
  const reverifications: SessionMetrics['reverifications'] = [];
  for (const a of visible.filter((x) => x.role !== 'visitor' && x.area === 'qa')) {
    for (const e of eventsOf(a.agent_key)) {
      if (e.kind !== 'tool_end' || !isShell(e.tool) || e.target === undefined) continue;
      const command = e.target;
      if (!failedBefore(command, e)) continue;
      if (reverifications.some((r) => r.agent === a.agent_key && r.command === command)) continue;
      reverifications.push({ agent: a.agent_key, agent_type: a.agent_type, command });
    }
  }
  reverifications.sort((x, y) => codeOrder(x.agent, y.agent) || codeOrder(x.command, y.command));

  const internalAgents = agentKeys
    .filter(isInternal)
    .map((k) => {
      const ends = eventsOf(k).filter((e) => e.kind === 'agent_end');
      const lastEnd = ends[ends.length - 1];
      return { agent_id: k, end: lastEnd === undefined ? null : toIso(tsOf(lastEnd)) };
    })
    .sort((x, y) => codeOrder(x.agent_id, y.agent_id));

  let sessionTokens: Tokens | null = null;
  for (const a of visible) sessionTokens = plusTokens(sessionTokens, a.tokens);
  const byModel: Record<string, Tokens> = {};
  for (const a of visible)
    for (const [m, t] of Object.entries(a.by_model))
      byModel[m] = plusTokens(byModel[m] ?? null, t) ?? t;
  const sortedByModel: Record<string, Tokens> = {};
  for (const m of Object.keys(byModel).sort(codeOrder)) {
    const v = byModel[m];
    if (v !== undefined) sortedByModel[m] = v;
  }

  const slow = observed
    .filter((e) => isEnd(e) && e.duration_ms !== undefined && !isInternal(keyOf(e)))
    .map((e) => ({ e, key: e.tool_use_id ?? `#${String(pos(e))}` }))
    .sort((a, b) => (b.e.duration_ms ?? 0) - (a.e.duration_ms ?? 0) || codeOrder(a.key, b.key))
    .slice(0, 10)
    .map(({ e, key }) => ({
      key,
      label: e.tool ?? 'desconhecida',
      value: e.duration_ms ?? 0,
      detail: {
        tool: e.tool ?? 'desconhecida',
        target: e.target ?? null,
        agent: keyOf(e),
        agent_type: keyOf(e) === 'main' ? null : typeOf(keyOf(e)),
      },
    }));

  const corrections = visible
    .filter((a) => a.correction_files > 0)
    .map((a) => ({
      agent: a.agent_key,
      agent_type: a.agent_type,
      files: correctionPathsOf.get(a.agent_key) ?? [],
    }))
    .sort((x, y) => codeOrder(x.agent, y.agent));

  return {
    session_id: first.session_id,
    project_dir: first.project_dir,
    from: toIso(tsOf(first)),
    to: toIso(tsOf(last)),
    duration_ms: tsOf(last) - tsOf(first),
    active: !eventsOf('main').some((e) => e.kind === 'session_end'),
    events: all.length,
    events_by_kind: kinds,
    events_by_source: sources,
    agents,
    tasks,
    waves,
    corrections,
    reverifications,
    internal_agents: internalAgents,
    unfinished_tool_calls: unfinished,
    user_actions: userActions,
    messages_delivered_ratio: ratio,
    totals: {
      agents: visible.length,
      team_agents: visible.filter((a) => a.role !== 'visitor').length,
      visitors: visible.filter((a) => a.role === 'visitor').length,
      tool_calls: visible.reduce((s, a) => s + a.tool_calls, 0),
      tool_errors: visible.reduce((s, a) => s + a.tool_errors, 0),
      tokens: sessionTokens,
      tokens_coverage:
        visible.length === 0
          ? null
          : visible.filter((a) => a.tokens !== null).length / visible.length,
      user_wait_ms: visible.reduce((s, a) => s + a.user_wait_ms, 0),
    },
    by_model: sortedByModel,
    slowest_tools: slow,
  };
}
