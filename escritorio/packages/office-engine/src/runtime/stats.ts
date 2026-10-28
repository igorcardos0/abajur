// Frame statistics (API.md §9, RNF-04). Percentiles use the nearest-rank method on the sorted sample:
// p-th percentile = the value at rank ceil(p / 100 · n) (1-based). Same method in getStats() and in the bench.

/** Nearest-rank percentile of an ascending array (NaN for an empty one). */
export function percentile(sorted: ArrayLike<number>, p: number): number {
  const n = sorted.length;
  if (n === 0) return Number.NaN;
  const rank = Math.min(n, Math.max(1, Math.ceil((p / 100) * n)));
  return sorted[rank - 1] ?? Number.NaN;
}

export function sortedCopy(values: ArrayLike<number>): Float64Array {
  return Float64Array.from(values).sort();
}

export interface FrameSummary {
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
}

/**
 * Rolling frame statistics: frame timestamps of the last second (fps) and CPU time of the last `capacity` frames.
 * Allocation free on `record` (ring buffers).
 */
export class FrameStats {
  private readonly cpu: Float64Array;
  private cpuCount = 0;
  private cpuNext = 0;
  private readonly stamps: Float64Array;
  private stampCount = 0;
  private stampNext = 0;
  readonly capacity: number;

  constructor(capacity = 300, maxFps = 1000) {
    this.capacity = capacity;
    this.cpu = new Float64Array(capacity);
    this.stamps = new Float64Array(maxFps);
  }

  /** One drawn frame: its start time (ms, monotonic) and its CPU time (ms). */
  record(startMs: number, cpuMs: number): void {
    this.cpu[this.cpuNext] = cpuMs;
    this.cpuNext = (this.cpuNext + 1) % this.capacity;
    this.cpuCount = Math.min(this.cpuCount + 1, this.capacity);
    this.stamps[this.stampNext] = startMs;
    this.stampNext = (this.stampNext + 1) % this.stamps.length;
    this.stampCount = Math.min(this.stampCount + 1, this.stamps.length);
  }

  /** Frames drawn during the second that ends at `nowMs`. */
  fps(nowMs: number): number {
    let n = 0;
    for (let i = 0; i < this.stampCount; i++) {
      const t = this.stamps[i] ?? Number.NEGATIVE_INFINITY;
      if (t > nowMs - 1000 && t <= nowMs) n++;
    }
    return n;
  }

  frameMs(): FrameSummary {
    if (this.cpuCount === 0) return { p50: 0, p95: 0, max: 0 };
    const sorted = sortedCopy(this.cpu.subarray(0, this.cpuCount));
    return {
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      max: sorted[sorted.length - 1] ?? 0,
    };
  }

  reset(): void {
    this.cpuCount = 0;
    this.cpuNext = 0;
    this.stampCount = 0;
    this.stampNext = 0;
  }
}
