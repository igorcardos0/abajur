import type { Ranked, ToolCategory, Tokens } from './types.ts';

/*
 * Fixed pieces of docs/dados/metricas.md shared by the refresh and the readers. Nothing here touches the database.
 */

/**
 * Version of the metric definitions materialized in `session_aggregates.metrics_version` (metricas.md §9).
 * metricas.md "1.0" maps to 1 (modelo.md D-19) and "1.1" to 2 (P-8: partial `duration_ms` of an open agent, computed on
 * read; the stored columns did not change, but the figures and rankings of old rows must be rechecked). An aggregate
 * with a different number is recomputed on read. Must equal `METRICS_VERSION` of `@escritorio/core`.
 */
export const METRICS_VERSION = 2;

/** Default size of a ranking (convention 7). */
export const DEFAULT_TOP = 10;

/** `slowest_tools_json` keeps this many items (M-15i, top 10). A larger `top` cannot return more. */
export const STORED_SLOWEST_TOOLS = 10;

/** `description` of a task is truncated to this many characters (§2.2). */
export const TASK_DESCRIPTION_MAX = 200;

/** Model key of `usage` events without `usage.model` (M-05 `by_model`). */
export const UNKNOWN_MODEL = 'desconhecido';

/**
 * Tool key of `tool_start`/`tool_end` events without `tool` (not defined by metricas.md: see qualidade.md, Dúvidas).
 * Follows the `by_model` precedent.
 */
export const UNKNOWN_TOOL = 'desconhecida';

export const DELEGATION_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);
export const WRITE_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit', 'NotebookEdit']);
export const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell']);
export const READ_TOOL = 'Read';

/** Task id of the protocol in a task description (§2.2). */
export const TASK_ID_IN_DESCRIPTION = /^(O\d+-[A-Z]{2}-\d+(?:\.\d+)?)\b/;
/** Task id in the briefing path of the prompt (§2.2), read literally (forward slash). */
export const TASK_ID_IN_PROMPT = /tarefas\/(O\d+-[A-Z]{2}-\d+(?:\.\d+)?)-/;
/** Wave prefix `O<n>` of a task id. */
export const WAVE_PREFIX = /^O(\d+)-/;

export const TOOL_CATEGORIES: readonly ToolCategory[] = [
  'leitura',
  'escrita',
  'comando',
  'web',
  'delegacao',
  'interacao',
  'planejamento',
  'mcp',
  'outras',
];

const CATEGORY_OF: ReadonlyMap<string, ToolCategory> = new Map<string, ToolCategory>([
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

/** Category of M-07 for a tool name. */
export function categoryOf(tool: string): ToolCategory {
  const fixed = CATEGORY_OF.get(tool);
  if (fixed !== undefined) return fixed;
  return tool.startsWith('mcp__') ? 'mcp' : 'outras';
}

/** Code-unit order (never locale), convention 7. */
export function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Nearest-rank percentile of convention 8 (`values` in any order; `null` when empty). */
export function percentile(values: readonly number[], p: number): number | null {
  const n = values.length;
  if (n === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * n));
  return sorted[rank - 1] ?? null;
}

/** ISO 8601 UTC with milliseconds of an instant in ms. */
export function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export function isoOrNull(ms: number | null): string | null {
  return ms === null ? null : iso(ms);
}

/** A four-counter token group as stored (all NULL or all filled). */
export interface TokenColumns {
  tok_input: number | null;
  tok_output: number | null;
  tok_cache_creation: number | null;
  tok_cache_read: number | null;
}

export interface TokenSubColumns {
  tok_sub_input: number | null;
  tok_sub_output: number | null;
  tok_sub_cache_creation: number | null;
  tok_sub_cache_read: number | null;
}

export function tokensOf(c: TokenColumns): Tokens | null {
  if (
    c.tok_input === null ||
    c.tok_output === null ||
    c.tok_cache_creation === null ||
    c.tok_cache_read === null
  ) {
    return null;
  }
  return makeTokens(c.tok_input, c.tok_output, c.tok_cache_creation, c.tok_cache_read);
}

export function subTokensOf(c: TokenSubColumns): Tokens | null {
  return tokensOf({
    tok_input: c.tok_sub_input,
    tok_output: c.tok_sub_output,
    tok_cache_creation: c.tok_sub_cache_creation,
    tok_cache_read: c.tok_sub_cache_read,
  });
}

export function makeTokens(
  input: number,
  output: number,
  cacheCreation: number,
  cacheRead: number,
): Tokens {
  return {
    input,
    output,
    cache_creation: cacheCreation,
    cache_read: cacheRead,
    total: input + output + cacheCreation + cacheRead,
  };
}

/** Sum of the groups that have a number (M-05 roll-ups); null when none has. */
export function sumTokens(groups: Iterable<Tokens | null>): Tokens | null {
  let out: Tokens | null = null;
  for (const t of groups) {
    if (t === null) continue;
    out =
      out === null
        ? { ...t }
        : makeTokens(
            out.input + t.input,
            out.output + t.output,
            out.cache_creation + t.cache_creation,
            out.cache_read + t.cache_read,
          );
  }
  return out;
}

export function tokenColumns(t: Tokens | null): TokenColumns {
  return t === null
    ? { tok_input: null, tok_output: null, tok_cache_creation: null, tok_cache_read: null }
    : {
        tok_input: t.input,
        tok_output: t.output,
        tok_cache_creation: t.cache_creation,
        tok_cache_read: t.cache_read,
      };
}

/** Division with the convention 6 rule: denominator 0 gives null. */
export function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

export interface RankCandidate {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  /** Secondary value, compared descending before the key (M-15f: `error_rate`). */
  readonly tie?: number | null;
  readonly detail?: Record<string, string | number | null>;
}

/** Ranking of convention 7: value descending, then `tie` descending, then key in code-unit order. */
export function rank(items: readonly RankCandidate[], top: number): Ranked[] {
  const sorted = [...items].sort(
    (a, b) =>
      b.value - a.value ||
      (b.tie ?? Number.NEGATIVE_INFINITY) - (a.tie ?? Number.NEGATIVE_INFINITY) ||
      cmp(a.key, b.key),
  );
  return sorted.slice(0, Math.max(0, top)).map((c) => {
    const item: Ranked = { key: c.key, label: c.label, value: c.value };
    if (c.detail !== undefined) item.detail = c.detail;
    return item;
  });
}

/** Sorted copy of a nested counter map as a plain object (code-unit order of both levels). */
export function sortedCounts(
  counts: ReadonlyMap<string, ReadonlyMap<string, number>>,
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const action of [...counts.keys()].sort(cmp)) {
    const inner = counts.get(action);
    if (inner === undefined) continue;
    const row: Record<string, number> = {};
    for (const outcome of [...inner.keys()].sort(cmp)) row[outcome] = inner.get(outcome) ?? 0;
    out[action] = row;
  }
  return out;
}

/** M-16 `messages_delivered_ratio` from the action/outcome counters. */
export function deliveredRatio(counts: Record<string, Record<string, number>>): number | null {
  const message = counts.message;
  if (message === undefined) return null;
  return ratio(message.delivered ?? 0, message.queued ?? 0);
}
