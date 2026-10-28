// Frame meter: collects the frames of a page of an Electron window from two independent sources over the same
// window of time and reduces both with frame-stats.ts.
//
//   (a) PRIMARY  Chromium trace through CDP (`Tracing.start` on the page session, which records every process,
//       renderer and GPU included). Frame = event `DrawFrame` of the renderer that owns the page.
//   (b) REFERENCE  a requestAnimationFrame sampler injected in the page.
//
// Empirical findings behind the choice of events (Electron 45 / Chromium 156, Windows, 144 Hz display, light
// canvas page at 144 fps and a heavy page at ~31 fps; full table in README.md, "Which trace events"):
//   - `DrawFrame` (category disabled-by-default-devtools.timeline.frame, instant event on the renderer's
//     Compositor thread): 434 events in a 3 s window against 434 rAF callbacks; 94 against 95 on the heavy
//     page. It follows the real draw cadence, carries `layerTreeId`, and the pid ties it to the page.
//   - `BeginFrame` (same category) fires on EVERY vsync even when the page cannot keep up (432 events in 3 s on
//     the 31 fps page): it measures the display, not the page. Do not use it as a frame.
//   - `Display::DrawAndSwap` (category viz, GPU process) matches DrawFrame (434 / 95) but the `viz` category
//     adds ~4x more events and visibly slows the page, and the event has no argument tying it to a window.
//   - `PipelineReporter` async events come in pairs per frame (a FORKED duplicate) and describe latency, not
//     cadence.
// The categories enabled are therefore only `disabled-by-default-devtools.timeline.frame` (DrawFrame) and
// `blink.user_timing` (the two performance marks that delimit the window and identify the renderer pid).
import { setTimeout as delay } from 'node:timers/promises';

import type { CDPSession, ElectronApplication, Page } from 'playwright-core';

import {
  crossCheckSummaries,
  summarizeFrames,
  type CrossCheck,
  type FrameSummary,
} from './frame-stats.ts';

export const MARK_START = 'escritorio-perf:start';
export const MARK_END = 'escritorio-perf:end';
export const TRACE_CATEGORIES = [
  'disabled-by-default-devtools.timeline.frame',
  'blink.user_timing',
] as const;

/** Maximum wait for Chromium to flush the trace after `Tracing.end`. */
const TRACE_FLUSH_TIMEOUT_MS = 60_000;

export interface TraceFrames {
  /** Timestamps (ms, trace clock) of the DrawFrame events inside the window, ascending. */
  readonly timestampsMs: readonly number[];
  /** Window delimited by the two marks (ms, trace clock). */
  readonly windowStartMs: number;
  readonly windowEndMs: number;
  readonly rendererPid: number;
  readonly layerTreeId: number | undefined;
  /** DrawFrame events of the renderer inside the window that belong to other layer trees (0 = just one). */
  readonly otherLayerTreeFrames: number;
}

interface RawEvent {
  readonly name: string;
  readonly ph: string;
  readonly ts: number;
  readonly pid: number;
  readonly layerTreeId: number | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Keeps the events the meter needs, with the fields it needs; ignores anything malformed. */
function toRawEvents(events: readonly unknown[]): RawEvent[] {
  const result: RawEvent[] = [];
  for (const event of events) {
    if (!isRecord(event)) continue;
    const { name, ph, ts, pid, args } = event;
    if (typeof name !== 'string' || typeof ph !== 'string') continue;
    if (typeof ts !== 'number' || typeof pid !== 'number') continue;
    const layerTreeId =
      isRecord(args) && typeof args.layerTreeId === 'number' ? args.layerTreeId : undefined;
    result.push({ name, ph, ts, pid, layerTreeId });
  }
  return result;
}

/**
 * Pure: extracts the frames of the measured page from the trace events (the `value` payloads of
 * `Tracing.dataCollected`, concatenated). The window and the renderer pid come from the two performance marks
 * the sampler emits; of the layer trees of that renderer, the one with the most DrawFrame events in the window
 * is the page (a second tree would be e.g. a detached DevTools).
 */
export function extractTraceFrames(events: readonly unknown[]): TraceFrames {
  const raw = toRawEvents(events);
  const isMark = (event: RawEvent, name: string): boolean =>
    event.name === name && (event.ph === 'I' || event.ph === 'R' || event.ph === 'i');
  const start = raw.findLast((event) => isMark(event, MARK_START));
  if (start === undefined)
    throw new Error(`Trace has no "${MARK_START}" mark (blink.user_timing).`);
  const end = raw.findLast((event) => isMark(event, MARK_END) && event.pid === start.pid);
  if (end === undefined)
    throw new Error(`Trace has no "${MARK_END}" mark in the renderer ${String(start.pid)}.`);
  if (end.ts <= start.ts) throw new Error('Trace marks are out of order.');

  const draws = raw.filter(
    (event) =>
      event.name === 'DrawFrame' &&
      event.pid === start.pid &&
      event.ts >= start.ts &&
      event.ts <= end.ts,
  );
  const perTree = new Map<number | undefined, number>();
  for (const draw of draws) perTree.set(draw.layerTreeId, (perTree.get(draw.layerTreeId) ?? 0) + 1);
  let layerTreeId: number | undefined;
  let best = 0;
  for (const [tree, count] of perTree) {
    if (count > best) {
      best = count;
      layerTreeId = tree;
    }
  }
  const frames = draws.filter((draw) => draw.layerTreeId === layerTreeId);
  return {
    timestampsMs: frames.map((draw) => draw.ts / 1000).sort((a, b) => a - b),
    windowStartMs: start.ts / 1000,
    windowEndMs: end.ts / 1000,
    rendererPid: start.pid,
    layerTreeId,
    otherLayerTreeFrames: draws.length - frames.length,
  };
}

export interface RafSample {
  /** performance.now() when the window opened (same moment as the start mark). */
  readonly startMs: number;
  readonly endMs: number;
  /** requestAnimationFrame callback timestamps (ms, performance.now clock). */
  readonly timestampsMs: readonly number[];
}

/**
 * Runs INSIDE the page (serialised by Playwright, so it must not close over anything): opens the window with a
 * performance mark, records the timestamp of every requestAnimationFrame callback for `totalMs`, closes the
 * window with a second mark. Waiting is driven by the frames themselves, not by a timer.
 */
export function rafSampler(args: {
  readonly totalMs: number;
  readonly markStart: string;
  readonly markEnd: string;
}): Promise<RafSample> {
  return new Promise((resolve) => {
    const timestampsMs: number[] = [];
    performance.mark(args.markStart);
    const startMs = performance.now();
    const onFrame = (time: number): void => {
      timestampsMs.push(time);
      if (time - startMs >= args.totalMs) {
        performance.mark(args.markEnd);
        resolve({ startMs, endMs: performance.now(), timestampsMs });
        return;
      }
      requestAnimationFrame(onFrame);
    };
    requestAnimationFrame(onFrame);
  });
}

/** Rejects after `ms`, cancelling the timer when `work` settles first. */
async function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  const controller = new AbortController();
  const timer = delay(ms, undefined, { signal: controller.signal }).then(() => {
    throw new Error(`${what} did not finish within ${String(ms)} ms`);
  });
  try {
    return await Promise.race([work, timer]);
  } finally {
    controller.abort();
    timer.catch(() => undefined);
  }
}

/** Records a Chromium trace while `run` executes and returns the collected events. */
async function recordTrace<T>(
  session: CDPSession,
  run: () => Promise<T>,
): Promise<{ readonly value: T; readonly events: unknown[] }> {
  const events: unknown[] = [];
  session.on('Tracing.dataCollected', (payload: unknown) => {
    if (isRecord(payload) && Array.isArray(payload.value))
      events.push(...(payload.value as unknown[]));
  });
  const complete = new Promise<{ dataLossOccurred: boolean }>((resolve) => {
    session.on('Tracing.tracingComplete', (payload: unknown) => {
      resolve({ dataLossOccurred: isRecord(payload) && payload.dataLossOccurred === true });
    });
  });
  await session.send('Tracing.start', {
    traceConfig: { includedCategories: [...TRACE_CATEGORIES], recordMode: 'recordContinuously' },
    transferMode: 'ReportEvents',
  });
  let value: T;
  try {
    value = await run();
  } finally {
    await session.send('Tracing.end');
  }
  const { dataLossOccurred } = await withTimeout(
    complete,
    TRACE_FLUSH_TIMEOUT_MS,
    'Tracing.tracingComplete',
  );
  if (dataLossOccurred)
    throw new Error('Chromium reported data loss in the trace buffer; shorten the run.');
  return { value, events };
}

export interface MeterOptions {
  /** Measured time, after the warm-up (ms). */
  readonly durationMs: number;
  /** Warm-up discarded from the start of both sources (ms). */
  readonly warmupMs: number;
  /** Refresh rate of the display (Hz), when known: sets the quantum of the p95 cross-check. */
  readonly refreshHz?: number | undefined;
}

export interface SourceReport {
  readonly summary: FrameSummary;
  /** Frames before the warm-up discard. */
  readonly rawFrames: number;
}

export interface FpsMeasurement {
  readonly options: MeterOptions;
  readonly trace: SourceReport & {
    readonly source: 'DrawFrame';
    readonly rendererPid: number;
    readonly layerTreeId: number | undefined;
    readonly otherLayerTreeFrames: number;
  };
  readonly raf: SourceReport & { readonly source: 'requestAnimationFrame' };
  readonly crossCheck: CrossCheck;
}

/**
 * Measures the frames of `page` for `warmupMs + durationMs` with both sources and returns their summaries and
 * the divergence between them. The scene must already be running (call after `window.__escritorioPerf.ready`).
 */
export async function measureFps(
  app: ElectronApplication,
  page: Page,
  options: MeterOptions,
): Promise<FpsMeasurement> {
  const session = await app.context().newCDPSession(page);
  try {
    const { value: sample, events } = await recordTrace(session, () =>
      page.evaluate(rafSampler, {
        totalMs: options.warmupMs + options.durationMs,
        markStart: MARK_START,
        markEnd: MARK_END,
      }),
    );
    const traceFrames = extractTraceFrames(events);
    const trace = summarizeFrames(traceFrames.timestampsMs, {
      windowStartMs: traceFrames.windowStartMs,
      warmupMs: options.warmupMs,
    });
    const raf = summarizeFrames(sample.timestampsMs, {
      windowStartMs: sample.startMs,
      warmupMs: options.warmupMs,
    });
    return {
      options,
      trace: {
        source: 'DrawFrame',
        summary: trace,
        rawFrames: traceFrames.timestampsMs.length,
        rendererPid: traceFrames.rendererPid,
        layerTreeId: traceFrames.layerTreeId,
        otherLayerTreeFrames: traceFrames.otherLayerTreeFrames,
      },
      raf: { source: 'requestAnimationFrame', summary: raf, rawFrames: sample.timestampsMs.length },
      crossCheck: crossCheckSummaries(trace, raf, options.refreshHz),
    };
  } finally {
    await session.detach().catch(() => undefined);
  }
}
