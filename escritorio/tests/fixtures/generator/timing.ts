import type { Rng } from './prng.ts';

/**
 * Time and token distributions (documented in tests/fixtures/README.md). All are log-uniform between the bounds
 * (median near the geometric mean), which matches the long tail of real sessions better than a uniform draw.
 */
export const DIST = {
  /** Model "thinking" between the end of a tool and the next message (includes generation). */
  thinkMs: [2_000, 25_000],
  /** Read / Grep / Glob latency (PostToolUse `duration_ms`). */
  readMs: [30, 400],
  /** Edit / Write latency. */
  editMs: [80, 600],
  /** Short shell commands (git status, ls, mkdir). */
  shellQuickMs: [500, 4_000],
  /** Typecheck / lint. */
  shellMediumMs: [4_000, 30_000],
  /** Tests, builds, E2E. */
  shellSlowMs: [20_000, 90_000],
  webFetchMs: [1_000, 8_000],
  /** Human answering an AskUserQuestion or a permission prompt in the terminal. */
  humanAnswerMs: [20_000, 240_000],
  /** Human typing the next prompt after a Stop. */
  humanPromptMs: [15_000, 180_000],
  /** Message (transcript timestamp) -> PreToolUse hook. */
  preHookLagMs: [5, 40],
  /** PreToolUse(Agent) -> SubagentStart of the child (spike: ~85 ms). */
  spawnLagMs: [60, 120],
  /** SubagentStop -> PostToolUse(Agent) of the parent. */
  returnLagMs: [5, 30],
} as const;

export type Range = readonly [number, number];

export function draw(rng: Rng, range: Range): number {
  return Math.round(rng.logRange(range[0], range[1]));
}

/** Token budget of the contexts (opus team agents; haiku for Explore). */
export const TOKENS = {
  /** System prompt + tools shared by every agent of the session: served from cache on the first call. */
  sharedPrefix: [14_000, 19_000],
  /** Agent-specific prompt written to the cache on the first call. */
  agentPrompt: { techlead: [9_000, 13_000], lead: [7_000, 10_000], sub: [5_000, 8_000] },
  /** Output tokens of a message, by what it carries. */
  outputToolCall: [50, 400],
  outputWrite: [400, 3_000],
  outputReport: [600, 2_500],
  outputQuestion: [300, 1_200],
  /** Context added by each tool result (tokens). */
  resultRead: [300, 4_000],
  resultSearch: [50, 700],
  resultEdit: [80, 400],
  resultShell: [80, 2_500],
  resultAgent: [300, 1_600],
  /** Uncached input tokens of a call (cache hit almost total, as in the real transcripts: 2-6). */
  input: [1, 8],
} as const;
