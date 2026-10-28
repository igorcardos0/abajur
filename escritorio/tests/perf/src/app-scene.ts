// Operations shared by the app scenarios: write a team scene into the spool of a sandbox, wait for the ingestor, open
// the session in the window, keep the scene alive with churn, and read the database after the app is closed.
// Everything reaches the app through the real pipeline (spool file -> ingestor -> SQLite -> IPC -> scene).
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

import type { Page } from 'playwright-core';

import { PERF_DIR } from './paths.ts';
import type { Sandbox } from './sandbox.ts';
import {
  appendSpoolLines,
  buildTeamScene,
  spoolFileFor,
  type TeamScene,
  type TeamSceneOptions,
} from './team-spool.ts';

const execFileAsync = promisify(execFile);

export const APP_ORIGIN = 'app://escritorio';
/** The scene builds the lines this long before "now", so every arrival walk (8 s budget) is already over at boot. */
export const SEATED_LEAD_MS = 30_000;

declare global {
  interface Window {
    /** The typed API of the preload (`IPC_METHOD_NAMES` of @escritorio/contracts). */
    escritorio?: Record<string, (...args: unknown[]) => Promise<unknown>>;
  }
}

export interface WrittenScene {
  readonly scene: TeamScene;
  readonly spoolFile: string;
  readonly lines: number;
}

/**
 * Builds a team scene and writes its initial lines into the sandbox spool.
 * `arrival: 'seated'` stamps the lines `SEATED_LEAD_MS` + their own span before `nowMs`, so when the app boots (catch-up)
 * everybody is already at the desk. `'live'` stamps them from `nowMs` on: write them with the app running and the agents
 * walk in through the door.
 */
export interface WriteSceneOptions {
  readonly agents: number;
  readonly arrival: 'seated' | 'live';
  readonly seed?: number;
  readonly sessionId?: string;
  readonly projectDir?: string;
  readonly stepMs?: number;
  readonly nowMs?: number;
}

export async function writeScene(
  sandbox: Sandbox,
  options: WriteSceneOptions,
): Promise<WrittenScene> {
  const nowMs = options.nowMs ?? Date.now();
  const stepMs = options.stepMs ?? 40;
  const span = sceneLineCount(options.agents) * stepMs;
  const startMs = options.arrival === 'seated' ? nowMs - SEATED_LEAD_MS - span : nowMs;
  const sceneOptions: TeamSceneOptions = {
    agents: options.agents,
    startMs,
    claudeConfigDir: sandbox.claudeConfigDir,
    stepMs,
    ...(options.seed === undefined ? {} : { seed: options.seed }),
    ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
    ...(options.projectDir === undefined ? {} : { projectDir: options.projectDir }),
  };
  const scene = buildTeamScene(sceneOptions);
  const first = scene.initialLines[0];
  const spoolFile = spoolFileFor(
    sandbox.dataDir,
    scene.sessionId,
    Date.parse(first?.spool_ts ?? ''),
  );
  await appendSpoolLines(spoolFile, scene.initialLines);
  return { scene, spoolFile, lines: scene.initialLines.length };
}

/** Lines of the initial burst of a scene with `agents` agents: session start, prompt, TechLead tool, 3 per other agent. */
export function sceneLineCount(agents: number): number {
  return 3 + 3 * Math.max(0, agents - 1);
}

/** Interval between swaps for a target event rate (a swap is two events). 0 or less: no churn. */
export function churnIntervalMs(eventsPerSecond: number): number | undefined {
  if (!Number.isFinite(eventsPerSecond) || eventsPerSecond <= 0) return undefined;
  return 1000 / (eventsPerSecond / 2);
}

export interface ChurnRunner {
  /** Stops the loop and resolves with the number of swaps written. */
  stop(): Promise<number>;
}

/** Appends a leaf-tool swap to the spool at the given event rate until stopped. */
export function startChurn(
  written: WrittenScene,
  eventsPerSecond: number,
  clock: () => number = Date.now,
): ChurnRunner {
  const interval = churnIntervalMs(eventsPerSecond);
  const churn = written.scene.createChurn();
  const state = { stopped: false };
  // Read through a function: the flag changes while the loop awaits, which the compiler cannot see.
  const isStopped = (): boolean => state.stopped;
  let wake: (() => void) | undefined;
  const loop = (async (): Promise<void> => {
    if (interval === undefined) return;
    let due = performance.now() + interval;
    while (!isStopped()) {
      const wait = due - performance.now();
      if (wait > 0) {
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, wait);
        });
      }
      if (isStopped()) break;
      await appendSpoolLines(written.spoolFile, churn.next(clock()));
      due += interval;
    }
  })();
  return {
    async stop() {
      state.stopped = true;
      wake?.();
      await loop;
      return churn.swaps;
    },
  };
}

/** Waits for the ingestor of the app to be `live` (it finished the catch-up of the spool). */
export async function waitForRuntimeLive(page: Page, timeoutMs: number): Promise<void> {
  try {
    await page.waitForFunction(
      async () => {
        const api = window.escritorio;
        const getState = api?.getConnectionState;
        if (typeof getState !== 'function') return false;
        const result = (await getState()) as { ok?: boolean; data?: { ingest?: string } };
        return result.ok === true && result.data?.ingest === 'live';
      },
      undefined,
      { timeout: timeoutMs, polling: 250 },
    );
  } catch (error) {
    throw new Error(`the ingestor did not become live within ${String(timeoutMs)} ms`, {
      cause: error,
    });
  }
}

/** Waits until the session is listed by the app (the ingestor stored its first events). */
export async function waitForSession(
  page: Page,
  sessionId: string,
  timeoutMs: number,
): Promise<void> {
  try {
    await page.waitForFunction(
      async (id) => {
        const api = window.escritorio;
        const list = api?.listSessions;
        if (typeof list !== 'function') return false;
        const result = (await list({})) as {
          ok?: boolean;
          data?: { items?: { sessionId?: string }[] };
        };
        return (
          result.ok === true && (result.data?.items ?? []).some((item) => item.sessionId === id)
        );
      },
      sessionId,
      { timeout: timeoutMs, polling: 250 },
    );
  } catch (error) {
    throw new Error(`the app did not list session ${sessionId} within ${String(timeoutMs)} ms`, {
      cause: error,
    });
  }
}

/** URL of the office of a session (`/sessao/?id=`, docs/design/ux/escritorio.md). */
export function sessionUrl(sessionId: string): string {
  return `${APP_ORIGIN}/sessao/?${new URLSearchParams({ id: sessionId }).toString()}`;
}

/** Opens the office of the session in the window. */
export async function openSession(page: Page, sessionId: string): Promise<void> {
  await page.goto(sessionUrl(sessionId), { waitUntil: 'load' });
}

export interface DbReading {
  readonly rows: number;
  readonly eventIds: readonly string[];
  readonly byKind: Readonly<Record<string, number>>;
  readonly bySource: Readonly<Record<string, number>>;
  readonly sessions: number;
  readonly integrity: string;
}

export function databaseFile(sandbox: Sandbox): string {
  return path.join(sandbox.dataDir, 'escritorio.db');
}

/** Reads the database of the sandbox read-only, in a child process. Call it after the app was closed. */
export async function readDatabase(sandbox: Sandbox): Promise<DbReading> {
  const script = path.join(PERF_DIR, 'scripts', 'read-db.mjs');
  const { stdout } = await execFileAsync(process.execPath, [script, databaseFile(sandbox)], {
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim()) as DbReading;
}

/** Events the app reports stored (`eventCount` of `listSessions`) for the given sessions. */
export async function ingestedCount(page: Page, sessionIds: readonly string[]): Promise<number> {
  return page.evaluate(async (ids) => {
    const list = window.escritorio?.listSessions;
    if (typeof list !== 'function') return 0;
    const result = (await list({})) as {
      ok?: boolean;
      data?: { items?: { sessionId?: string; eventCount?: number }[] };
    };
    const items = result.ok === true ? (result.data?.items ?? []) : [];
    return items
      .filter((item) => item.sessionId !== undefined && ids.includes(item.sessionId))
      .reduce((sum, item) => sum + (item.eventCount ?? 0), 0);
  }, sessionIds);
}

export interface IngestWait {
  readonly reached: boolean;
  readonly count: number;
  /** Why the wait ended: the count reached the target, did not move for `stallMs`, or the overall timeout passed. */
  readonly reason: 'reached' | 'stalled' | 'timeout';
}

/**
 * Waits until the app reports at least `target` stored events for the sessions. Ends early when the count has not moved for
 * `stallMs` (the ingestor is idle: waiting more would not help), so a lost event shows as a missing id, not as a hang.
 */
export async function waitForIngested(
  page: Page,
  sessionIds: readonly string[],
  target: number,
  options: { readonly timeoutMs: number; readonly stallMs: number; readonly pollMs?: number },
): Promise<IngestWait> {
  const started = performance.now();
  let count = await ingestedCount(page, sessionIds);
  let lastMove = performance.now();
  while (count < target) {
    if (performance.now() - started > options.timeoutMs)
      return { reached: false, count, reason: 'timeout' };
    if (performance.now() - lastMove > options.stallMs)
      return { reached: false, count, reason: 'stalled' };
    await new Promise<void>((resolve) => setTimeout(resolve, options.pollMs ?? 250));
    const next = await ingestedCount(page, sessionIds);
    if (next !== count) lastMove = performance.now();
    count = next;
  }
  return { reached: true, count, reason: 'reached' };
}
