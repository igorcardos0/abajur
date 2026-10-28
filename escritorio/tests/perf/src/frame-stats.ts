// Pure statistics for frame timestamps (no I/O, no Playwright): percentiles, fps, long frames, warm-up
// discard, the RNF-04 limits and the cross-check between two measurement sources. Everything here is
// covered by frame-stats.test.ts with synthetic series whose result is known.
//
// Terminology
//   timestamp   moment (ms) a frame was produced/drawn, from one source (Chromium trace or rAF sampler).
//   interval    ms between two consecutive frames. This is what the user perceives as "ms per frame".
//   fps         1000 / interval, per frame (instantaneous), not averaged over a window.

/**
 * Percentile method used everywhere: linear interpolation between order statistics, rank = (n - 1) * p / 100
 * (Hyndman & Fan type 7; same as numpy.percentile default and Excel PERCENTILE.INC). It is exact for
 * constant series, never invents values outside [min, max] and p50 of an even-sized series is the mean of the
 * two middle values.
 */
export const PERCENTILE_METHOD =
  'linear interpolation, rank = (n - 1) * p / 100 (Hyndman-Fan type 7)';

/** RNF-04 (PLANO section 6): 33 agents animated at 1080p. */
export const RNF04 = {
  /** Number of agents the scene must animate during the measurement. */
  agents: 33,
  viewport: { width: 1920, height: 1080 },
  /** fps p50 must be at least this. */
  fpsP50Min: 55,
  /** fps p5 must be at least this (the slowest 5 % of frames). */
  fpsP5Min: 45,
  /** Interval p95 must be at most this many ms (literal text of the requirement). */
  frameMsP95Max: 16,
} as const;

/**
 * A display cannot show frames faster than its refresh rate, so on a 60 Hz panel the interval floor is 16.67 ms
 * and a literal "p95 <= 16 ms" could never hold (jitter puts p95 near 17 ms). The budget actually enforced is
 * therefore max(16 ms, one refresh period * VSYNC_SLACK_FACTOR). On a 144 Hz display (6.9 ms) it stays at the
 * literal 16 ms; on 60 Hz it becomes 17.5 ms. The report always prints the literal verdict too.
 */
export const VSYNC_SLACK_FACTOR = 1.05;

/** A frame longer than this is a "long frame" (same threshold as the Long Animation Frames API). */
export const LONG_FRAME_MS = 50;

/**
 * Agreement required between the trace (primary) and the requestAnimationFrame sampler (reference) for the same
 * window. Calibrated on repeated runs of the canvas benchmark (see README): residual differences come from the
 * window edges (a frame or two) and from the rAF callback time being the begin-frame time while the trace
 * records the draw time of the compositor.
 */
export const CROSS_CHECK_TOLERANCE = {
  /** Relative difference of the frame count, with an absolute floor in frames for short windows. */
  frameCountRel: 0.02,
  frameCountAbs: 3,
  /** Relative difference of the average fps (frames / second over the window). */
  fpsMeanRel: 0.02,
  /**
   * Difference of the interval p95: the largest of this many ms, this fraction of the reference, or one
   * refresh period of the display. Intervals are quantised in refresh periods (a frame takes 4 or 5 vsyncs at
   * 144 Hz), so a tail percentile can legitimately sit one quantum apart in two correct sources; count and
   * average fps are the strict part of the check.
   */
  frameMsP95AbsMs: 1,
  frameMsP95Rel: 0.1,
} as const;

function minOf(values: readonly number[]): number {
  return values.reduce((min, value) => (value < min ? value : min), Infinity);
}

function maxOf(values: readonly number[]): number {
  return values.reduce((max, value) => (value > max ? value : max), -Infinity);
}

export interface FrameSummary {
  /** Frames kept after the warm-up discard. */
  readonly frames: number;
  /** Time between the first and the last kept frame, in ms. */
  readonly windowMs: number;
  readonly fps: {
    readonly p5: number;
    readonly p50: number;
    /** Average fps of the window: intervals / seconds (not the mean of the per-frame values). */
    readonly mean: number;
    readonly min: number;
  };
  /** Frame interval in ms. */
  readonly frameMs: {
    readonly p50: number;
    readonly p95: number;
    readonly p99: number;
    readonly max: number;
  };
  readonly longFrames: number;
  readonly longFrameThresholdMs: number;
}

/** Percentile `p` (0..100) of `values`, see PERCENTILE_METHOD. Throws on empty input or `p` out of range. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) throw new RangeError('percentile of an empty series is undefined');
  if (!Number.isFinite(p) || p < 0 || p > 100) {
    throw new RangeError(`percentile p must be within 0..100, received ${String(p)}`);
  }
  const sorted = Float64Array.from(values).sort();
  if (sorted.some((value) => !Number.isFinite(value))) {
    throw new RangeError('percentile requires finite values');
  }
  const rank = ((sorted.length - 1) * p) / 100;
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const low = sorted[lower] ?? NaN;
  const high = sorted[upper] ?? NaN;
  return low + (high - low) * (rank - lower);
}

/**
 * Drops the frames of the warm-up: keeps timestamps >= `windowStartMs + warmupMs`. `windowStartMs` is when the
 * measurement window opened (not the first frame), so both sources use the same rule.
 */
export function discardWarmup(
  timestampsMs: readonly number[],
  windowStartMs: number,
  warmupMs: number,
): number[] {
  if (!Number.isFinite(windowStartMs) || !Number.isFinite(warmupMs) || warmupMs < 0) {
    throw new RangeError('windowStartMs must be finite and warmupMs must be finite and >= 0');
  }
  const threshold = windowStartMs + warmupMs;
  return timestampsMs.filter((timestamp) => timestamp >= threshold);
}

/**
 * Intervals (ms) between consecutive frames. Timestamps are sorted first (trace events of different threads
 * can arrive out of order); equal timestamps are the same frame reported twice and are collapsed, so an
 * interval is never 0 (which would turn into infinite fps).
 */
export function frameIntervalsMs(timestampsMs: readonly number[]): number[] {
  const sorted = Float64Array.from(timestampsMs).sort();
  if (sorted.some((value) => !Number.isFinite(value))) {
    throw new RangeError('timestamps must be finite');
  }
  const intervals: number[] = [];
  let previous = sorted[0];
  for (let index = 1; index < sorted.length; index += 1) {
    const current = sorted[index] ?? NaN;
    if (previous !== undefined && current > previous) intervals.push(current - previous);
    previous = current;
  }
  return intervals;
}

/** Instantaneous fps of each interval (1000 / interval). Intervals must be > 0. */
export function fpsFromIntervals(intervalsMs: readonly number[]): number[] {
  return intervalsMs.map((interval) => {
    if (!(interval > 0) || !Number.isFinite(interval)) {
      throw new RangeError(
        `frame interval must be a finite number > 0, received ${String(interval)}`,
      );
    }
    return 1000 / interval;
  });
}

/** Number of intervals strictly longer than `thresholdMs`. */
export function countLongFrames(intervalsMs: readonly number[], thresholdMs: number): number {
  return intervalsMs.filter((interval) => interval > thresholdMs).length;
}

export interface SummarizeOptions {
  /** Start of the measurement window in the same clock as the timestamps (ms). Default: 0. */
  readonly windowStartMs?: number;
  /** Warm-up to discard from the start of the window (ms). Default: 0. */
  readonly warmupMs?: number;
  /** Long-frame threshold (ms). Default: LONG_FRAME_MS. */
  readonly longFrameMs?: number;
}

/**
 * fps p5/p50, interval p50/p95/p99/max and long frames of a series of frame timestamps, after discarding the
 * warm-up. Needs at least 3 frames (2 intervals) after the discard, otherwise a percentile would mean nothing.
 */
export function summarizeFrames(
  timestampsMs: readonly number[],
  options: SummarizeOptions = {},
): FrameSummary {
  const longFrameThresholdMs = options.longFrameMs ?? LONG_FRAME_MS;
  const kept = discardWarmup(timestampsMs, options.windowStartMs ?? 0, options.warmupMs ?? 0);
  const intervals = frameIntervalsMs(kept);
  if (intervals.length < 2) {
    throw new RangeError(
      `at least 3 distinct frames are needed after the warm-up, got ${String(intervals.length + 1)}`,
    );
  }
  const fps = fpsFromIntervals(intervals);
  const first = minOf(kept);
  const last = maxOf(kept);
  return {
    frames: intervals.length + 1,
    windowMs: last - first,
    fps: {
      p5: percentile(fps, 5),
      p50: percentile(fps, 50),
      mean: (intervals.length * 1000) / (last - first),
      min: minOf(fps),
    },
    frameMs: {
      p50: percentile(intervals, 50),
      p95: percentile(intervals, 95),
      p99: percentile(intervals, 99),
      max: maxOf(intervals),
    },
    longFrames: countLongFrames(intervals, longFrameThresholdMs),
    longFrameThresholdMs,
  };
}

/**
 * Interval budget (ms) enforced for the "p95 <= 16 ms" limit, see VSYNC_SLACK_FACTOR. With an unknown refresh
 * rate the literal limit is used.
 */
export function effectiveFrameBudgetMs(limitMs: number, refreshHz: number | undefined): number {
  if (refreshHz === undefined || !Number.isFinite(refreshHz) || refreshHz <= 0) return limitMs;
  return Math.max(limitMs, (1000 / refreshHz) * VSYNC_SLACK_FACTOR);
}

export interface CheckResult {
  readonly id: string;
  readonly label: string;
  readonly actual: number;
  /** "min": actual must be >= limit. "max": actual must be <= limit. */
  readonly kind: 'min' | 'max';
  readonly limit: number;
  readonly pass: boolean;
}

function check(
  id: string,
  label: string,
  kind: 'min' | 'max',
  actual: number,
  limit: number,
): CheckResult {
  return {
    id,
    label,
    actual,
    kind,
    limit,
    pass: kind === 'min' ? actual >= limit : actual <= limit,
  };
}

export interface Rnf04Verdict {
  /** Checks as enforced (interval budget adjusted to the display). */
  readonly checks: readonly CheckResult[];
  readonly pass: boolean;
  /** Same checks with the literal 16 ms budget, for the record. */
  readonly strictPass: boolean;
  readonly frameBudgetMs: number;
}

/** Applies the RNF-04 limits to a summary. `refreshHz` is the refresh rate of the display, when known. */
export function evaluateRnf04(summary: FrameSummary, refreshHz?: number): Rnf04Verdict {
  const frameBudgetMs = effectiveFrameBudgetMs(RNF04.frameMsP95Max, refreshHz);
  const checks = [
    check('fps-p50', 'fps p50', 'min', summary.fps.p50, RNF04.fpsP50Min),
    check('fps-p5', 'fps p5', 'min', summary.fps.p5, RNF04.fpsP5Min),
    check('frame-ms-p95', 'ms per frame p95', 'max', summary.frameMs.p95, frameBudgetMs),
  ];
  return {
    checks,
    pass: checks.every((item) => item.pass),
    strictPass:
      summary.fps.p50 >= RNF04.fpsP50Min &&
      summary.fps.p5 >= RNF04.fpsP5Min &&
      summary.frameMs.p95 <= RNF04.frameMsP95Max,
    frameBudgetMs,
  };
}

export interface Divergence {
  readonly name: string;
  readonly primary: number;
  readonly reference: number;
  /** |primary - reference|. */
  readonly difference: number;
  /** Largest difference accepted for this metric. */
  readonly allowed: number;
  readonly pass: boolean;
}

export interface CrossCheck {
  readonly divergences: readonly Divergence[];
  readonly pass: boolean;
}

function divergence(name: string, primary: number, reference: number, allowed: number): Divergence {
  const difference = Math.abs(primary - reference);
  return { name, primary, reference, difference, allowed, pass: difference <= allowed };
}

/**
 * Compares the primary source (trace) with the reference (rAF sampler) over the same window: frame count,
 * average fps and interval p95. The median is NOT compared: when frames land on two clusters (e.g. 4 or 5
 * vsyncs at 144 Hz) p50 flips between them from run to run and between sources, while count, average and
 * tail stay put.
 */
export function crossCheckSummaries(
  primary: FrameSummary,
  reference: FrameSummary,
  refreshHz?: number,
  tolerance: typeof CROSS_CHECK_TOLERANCE = CROSS_CHECK_TOLERANCE,
): CrossCheck {
  const refreshPeriodMs =
    refreshHz !== undefined && Number.isFinite(refreshHz) && refreshHz > 0 ? 1000 / refreshHz : 0;
  const divergences = [
    divergence(
      'frames',
      primary.frames,
      reference.frames,
      Math.max(tolerance.frameCountAbs, tolerance.frameCountRel * reference.frames),
    ),
    divergence(
      'fps mean',
      primary.fps.mean,
      reference.fps.mean,
      tolerance.fpsMeanRel * reference.fps.mean,
    ),
    divergence(
      'ms per frame p95',
      primary.frameMs.p95,
      reference.frameMs.p95,
      Math.max(
        tolerance.frameMsP95AbsMs,
        tolerance.frameMsP95Rel * reference.frameMs.p95,
        refreshPeriodMs,
      ),
    ),
  ];
  return { divergences, pass: divergences.every((item) => item.pass) };
}
