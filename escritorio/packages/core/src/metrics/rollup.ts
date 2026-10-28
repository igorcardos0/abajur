/**
 * Roll-ups over session aggregates (docs/dados/metricas.md §4 "project" scope and M-06). They only read
 * `SessionMetrics` that were already computed, never events: the cost does not depend on how many events a project has.
 * The database (packages/db) is the implementation for the whole history; these are the same formulas in memory, so the
 * two can be compared number by number.
 */
import type { SessionMetrics } from './types.ts';
import { compareCodeUnits, normalizePath, percentile, recordOf } from './util.ts';

/** M-15d: one row per `agent_type` of the team, over the closed runs of the sessions given. */
export interface AgentTypeRollup {
  agent_type: string;
  /** Closed runs (an agent without `agent_end` has no duration and is left out). */
  runs: number;
  total_ms: number;
  /** `total_ms / runs`, not rounded (the screen rounds). */
  avg_ms: number;
  p50_ms: number;
  p95_ms: number;
  /** `total_ms` / sum of `total_ms` of every type; `null` when that sum is 0. */
  share: number | null;
}

/**
 * M-15d "slowest agents by type": for each `agent_type` of the team (lead or sub; the main thread and the visitors have
 * none), the closed runs' count, total, average and nearest-rank percentiles (convention 8). Sorted by `total_ms`
 * descending, ties by `agent_type` in code-unit order (convention 7). Not truncated: the caller slices the top N.
 */
export function rollupByAgentType(sessions: Iterable<SessionMetrics>): AgentTypeRollup[] {
  const durations = new Map<string, number[]>();
  for (const session of sessions) {
    for (const agent of Object.values(session.agents)) {
      if (agent.role !== 'lead' && agent.role !== 'sub') continue;
      // M-15d: closed runs only; the partial duration of an open agent (P-8) is not a finished run.
      if (agent.agent_type === null || agent.open || agent.duration_ms === null) continue;
      const list = durations.get(agent.agent_type) ?? [];
      list.push(agent.duration_ms);
      durations.set(agent.agent_type, list);
    }
  }
  const rows = [...durations.entries()].map(([agentType, list]) => {
    const sorted = [...list].sort((a, b) => a - b);
    const total = sorted.reduce((sum, value) => sum + value, 0);
    return { agentType, sorted, total };
  });
  const grand = rows.reduce((sum, row) => sum + row.total, 0);
  return rows
    .map(({ agentType, sorted, total }): AgentTypeRollup => ({
      agent_type: agentType,
      runs: sorted.length,
      total_ms: total,
      avg_ms: total / sorted.length,
      p50_ms: percentile(sorted, 50) ?? 0,
      p95_ms: percentile(sorted, 95) ?? 0,
      share: grand === 0 ? null : total / grand,
    }))
    .sort((a, b) => b.total_ms - a.total_ms || compareCodeUnits(a.agent_type, b.agent_type));
}

export interface CorrectionRollup {
  /** Tasks whose executor edited code (`correction_files > 0`). */
  correction_tasks: number;
  /** Distinct files (convention 9: case-insensitive, `/`) across the sessions. */
  correction_files: number;
  by_agent_type: Record<string, { tasks: number; files: number; runs: number }>;
}

/**
 * M-13 at project scope: corrected tasks, distinct corrected files and, per lead `agent_type`, its corrected tasks, files
 * and rounds (`runs` = lead tasks; `runs > 1` means rework or a new round).
 */
export function rollupCorrections(sessions: Iterable<SessionMetrics>): CorrectionRollup {
  const allFiles = new Set<string>();
  const tasks = new Map<string, number>();
  const files = new Map<string, Set<string>>();
  const runs = new Map<string, number>();
  let correctionTasks = 0;
  for (const session of sessions) {
    for (const task of session.tasks) {
      if (task.correction_files === 0) continue;
      correctionTasks += 1;
      if (task.executor_type !== null) {
        tasks.set(task.executor_type, (tasks.get(task.executor_type) ?? 0) + 1);
      }
    }
    for (const correction of session.corrections) {
      for (const file of correction.files) {
        const normalized = normalizePath(file);
        allFiles.add(normalized);
        if (correction.agent_type === null) continue;
        const own = files.get(correction.agent_type) ?? new Set<string>();
        own.add(normalized);
        files.set(correction.agent_type, own);
      }
    }
    for (const [agentType, count] of Object.entries(session.lead_runs)) {
      runs.set(agentType, (runs.get(agentType) ?? 0) + count);
    }
  }
  const types = [...new Set([...tasks.keys(), ...files.keys(), ...runs.keys()])].sort(
    compareCodeUnits,
  );
  return {
    correction_tasks: correctionTasks,
    correction_files: allFiles.size,
    by_agent_type: recordOf(
      types
        .filter(
          (agentType) => (tasks.get(agentType) ?? 0) > 0 || (files.get(agentType)?.size ?? 0) > 0,
        )
        .map(
          (agentType) =>
            [
              agentType,
              {
                tasks: tasks.get(agentType) ?? 0,
                files: files.get(agentType)?.size ?? 0,
                runs: runs.get(agentType) ?? 0,
              },
            ] as const,
        ),
    ),
  };
}

export interface UserActionRollup {
  /** `{ action: { outcome: count } }`, keys in code-unit order. */
  user_actions: Record<string, Record<string, number>>;
  /** `message/delivered` / `message/queued`; `null` when no message was queued. */
  messages_delivered_ratio: number | null;
}

/** M-16 at project scope: the counts of every session added up, and the delivered ratio of the sum. */
export function rollupUserActions(sessions: Iterable<SessionMetrics>): UserActionRollup {
  const total = new Map<string, Map<string, number>>();
  for (const session of sessions) {
    for (const [action, outcomes] of Object.entries(session.user_actions)) {
      const sum = total.get(action) ?? new Map<string, number>();
      for (const [outcome, count] of Object.entries(outcomes)) {
        sum.set(outcome, (sum.get(outcome) ?? 0) + count);
      }
      total.set(action, sum);
    }
  }
  const sorted = <V>(map: ReadonlyMap<string, V>): [string, V][] =>
    [...map.entries()].sort(([a], [b]) => compareCodeUnits(a, b));
  const queued = total.get('message')?.get('queued') ?? 0;
  const delivered = total.get('message')?.get('delivered') ?? 0;
  return {
    user_actions: recordOf(
      sorted(total).map(([action, outcomes]) => [action, recordOf(sorted(outcomes))] as const),
    ),
    messages_delivered_ratio: queued === 0 ? null : delivered / queued,
  };
}

/** M-06: average tokens per model message (`total / messages`); `null` when there is no message (never 0). */
export function averageTokensPerMessage(agent: {
  tokens: { total: number } | null;
  messages: number;
}): number | null {
  return agent.tokens === null || agent.messages === 0 ? null : agent.tokens.total / agent.messages;
}
