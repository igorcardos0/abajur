// RNF-02 (event -> screen): the pure parts. A probe is a spool line whose file name carries a unique marker
// (`probe-0042.txt`); the page watches the DOM for the first appearance of every marker; the latency of a probe is
// "when the marker was first on screen" minus "when the line was about to be appended to the spool", both on the
// wall clock of the same host (`performance.timeOrigin + performance.now()` in Node and in the renderer).
//
// Measurement error, stated up front (the report repeats it):
//   * clock offset between the two processes: estimated before the run with round trips (the sample with the shortest
//     round trip wins); the remaining error is at most half of that round trip (a few milliseconds at most);
//   * the DOM time is when React changed the DOM (MutationObserver), the paint time is the first animation frame after
//     it: the paint time is up to one frame (7-16 ms) later and is what the verdict uses when every sample has it;
//   * the write time is taken immediately BEFORE the append call, so the file system write is inside the latency.
import { createRng } from './rng.ts';

/** Offsets (ms from the start of the run) at which probe 0..count-1 are written: `intervalMs` plus up to `jitterMs`. */
export function planProbes(
  count: number,
  intervalMs: number,
  jitterMs: number,
  seed: number,
): number[] {
  const rng = createRng(seed);
  const offsets: number[] = [];
  let at = 0;
  for (let index = 0; index < count; index += 1) {
    offsets.push(at);
    at += intervalMs + Math.floor(rng() * (jitterMs + 1));
  }
  return offsets;
}

export interface ClockSample {
  /** Node wall clock just before asking the page. */
  readonly beforeMs: number;
  /** Renderer wall clock when it answered. */
  readonly pageMs: number;
  /** Node wall clock just after the answer. */
  readonly afterMs: number;
}

export interface ClockOffset {
  /** `rendererClock - nodeClock`: subtract it from a renderer time to get the Node time. */
  readonly offsetMs: number;
  /** Half of the shortest round trip: the bound of the error of the estimate. */
  readonly errorMs: number;
  readonly samples: number;
}

/** The sample with the shortest round trip gives the offset (the answer was taken in the middle of it). */
export function estimateClockOffset(samples: readonly ClockSample[]): ClockOffset {
  if (samples.length === 0) throw new RangeError('estimateClockOffset needs at least one sample');
  let best = samples[0];
  for (const sample of samples) {
    if (best === undefined || sample.afterMs - sample.beforeMs < best.afterMs - best.beforeMs)
      best = sample;
  }
  if (best === undefined) throw new RangeError('estimateClockOffset needs at least one sample');
  const roundTrip = best.afterMs - best.beforeMs;
  return {
    offsetMs: best.pageMs - (best.beforeMs + best.afterMs) / 2,
    errorMs: roundTrip / 2,
    samples: samples.length,
  };
}

/** What the page recorded for a marker. */
export interface SeenMarker {
  readonly n: number;
  /** Renderer clock when the marker reached the DOM. */
  readonly domMs: number;
  /** Renderer clock of the first animation frame after it (null when no frame came: hidden window). */
  readonly paintMs: number | null;
}

export interface LatencyReading {
  /** Latency of each probe seen: paint time when every sample has it, else DOM time. */
  readonly latenciesMs: readonly number[];
  readonly domLatenciesMs: readonly number[];
  readonly usedPaint: boolean;
  /** Markers written whose text never showed up. */
  readonly lost: readonly number[];
  /** Markers that appear to have shown BEFORE they were written (clock error or a wrong marker): the run is invalid. */
  readonly negative: readonly number[];
  /** Markers seen that were never written. */
  readonly unknown: readonly number[];
}

/**
 * `writtenAtMs`: probe n -> Node clock just before its append. `seen`: what the page saw, on the renderer clock.
 */
export function computeLatencies(
  writtenAtMs: ReadonlyMap<number, number>,
  seen: readonly SeenMarker[],
  offsetMs: number,
): LatencyReading {
  const byN = new Map<number, SeenMarker>();
  for (const marker of seen) if (!byN.has(marker.n)) byN.set(marker.n, marker);
  const lost = [...writtenAtMs.keys()].filter((n) => !byN.has(n)).sort((a, b) => a - b);
  const unknown = [...byN.keys()].filter((n) => !writtenAtMs.has(n)).sort((a, b) => a - b);
  const matched = [...byN.values()].filter((marker) => writtenAtMs.has(marker.n));
  const usedPaint = matched.length > 0 && matched.every((marker) => marker.paintMs !== null);
  const dom: number[] = [];
  const shown: number[] = [];
  const negative: number[] = [];
  for (const marker of matched) {
    const written = writtenAtMs.get(marker.n);
    if (written === undefined) continue;
    const domLatency = marker.domMs - offsetMs - written;
    const shownLatency =
      (usedPaint && marker.paintMs !== null ? marker.paintMs : marker.domMs) - offsetMs - written;
    if (domLatency < 0) negative.push(marker.n);
    dom.push(domLatency);
    shown.push(shownLatency);
  }
  return {
    latenciesMs: shown,
    domLatenciesMs: dom,
    usedPaint,
    lost,
    negative: negative.sort((a, b) => a - b),
    unknown,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Page side (evaluated inside the renderer by Playwright). DOM types only; nothing here runs in Node.

declare global {
  interface Window {
    __perfMarkers?: { n: number; domMs: number; paintMs: number | null }[];
  }
}

/** Starts watching the DOM for `probe-NNNN` markers; every marker is recorded once, at its first appearance. */
export function installMarkerWatcher(): void {
  const pattern = /probe-(\d{4})/g;
  const list: { n: number; domMs: number; paintMs: number | null }[] = [];
  const found = new Set<number>();
  window.__perfMarkers = list;
  const record = (text: string, now: number): void => {
    for (const match of text.matchAll(pattern)) {
      const n = Number(match[1]);
      if (found.has(n)) continue;
      found.add(n);
      const entry: { n: number; domMs: number; paintMs: number | null } = {
        n,
        domMs: now,
        paintMs: null,
      };
      list.push(entry);
      requestAnimationFrame(() => {
        entry.paintMs = performance.timeOrigin + performance.now();
      });
    }
  };
  const observer = new MutationObserver((mutations) => {
    const now = performance.timeOrigin + performance.now();
    for (const mutation of mutations) {
      if (mutation.type === 'characterData') record(mutation.target.textContent ?? '', now);
      else for (const node of mutation.addedNodes) record(node.textContent ?? '', now);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  // A marker already on screen (the page was open before the watcher) counts from now.
  record(document.body.textContent, performance.timeOrigin + performance.now());
}

/** The markers recorded so far (a copy: the page keeps filling the list). */
export function readMarkers(): { n: number; domMs: number; paintMs: number | null }[] {
  return (window.__perfMarkers ?? []).map((entry) => ({ ...entry }));
}

/** The renderer wall clock, for the offset estimate. */
export function rendererNow(): number {
  return performance.timeOrigin + performance.now();
}
