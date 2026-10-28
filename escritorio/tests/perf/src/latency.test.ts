import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  computeLatencies,
  estimateClockOffset,
  installMarkerWatcher,
  planProbes,
  readMarkers,
  type ClockSample,
} from './latency.ts';

describe('planProbes', () => {
  it('starts at 0, is strictly increasing and each gap is the interval plus at most the jitter', () => {
    const offsets = planProbes(300, 500, 250, 1);
    expect(offsets).toHaveLength(300);
    expect(offsets[0]).toBe(0);
    for (let index = 1; index < offsets.length; index += 1) {
      const gap = (offsets[index] ?? 0) - (offsets[index - 1] ?? 0);
      expect(gap).toBeGreaterThanOrEqual(500);
      expect(gap).toBeLessThanOrEqual(750);
    }
  });

  it('is deterministic for a seed, and the jitter is real (not all gaps equal)', () => {
    expect(planProbes(50, 500, 250, 9)).toEqual(planProbes(50, 500, 250, 9));
    expect(planProbes(50, 500, 250, 9)).not.toEqual(planProbes(50, 500, 250, 10));
    const gaps = new Set(
      planProbes(50, 500, 250, 9)
        .slice(1)
        .map((value, i, list) => value - (i === 0 ? 0 : (list[i - 1] ?? 0))),
    );
    expect(gaps.size).toBeGreaterThan(5);
  });

  it('has no jitter when asked for none', () => {
    expect(planProbes(4, 100, 0, 1)).toEqual([0, 100, 200, 300]);
  });
});

describe('estimateClockOffset', () => {
  it('takes the renderer answer to be in the middle of the shortest round trip', () => {
    // The renderer clock runs 1000 ms ahead of Node's. The 2 ms round trip wins over the 40 ms one.
    const samples: ClockSample[] = [
      { beforeMs: 100, pageMs: 1100 + 25, afterMs: 150 },
      { beforeMs: 200, pageMs: 1201, afterMs: 202 },
      { beforeMs: 300, pageMs: 1340, afterMs: 360 },
    ];
    const offset = estimateClockOffset(samples);
    expect(offset.offsetMs).toBe(1000);
    expect(offset.errorMs).toBe(1);
    expect(offset.samples).toBe(3);
  });

  it('rejects an empty list: there is nothing to estimate', () => {
    expect(() => estimateClockOffset([])).toThrow(RangeError);
  });
});

describe('computeLatencies', () => {
  const written = new Map([
    [0, 1000],
    [1, 2000],
    [2, 3000],
  ]);

  it('subtracts the write time and the clock offset from the time on screen', () => {
    // renderer clock = node clock + 500
    const reading = computeLatencies(
      written,
      [
        { n: 0, domMs: 1500 + 120, paintMs: 1500 + 131 },
        { n: 1, domMs: 2500 + 300, paintMs: 2500 + 310 },
        { n: 2, domMs: 3500 + 80, paintMs: 3500 + 90 },
      ],
      500,
    );
    expect(reading.usedPaint).toBe(true);
    expect(reading.latenciesMs).toEqual([131, 310, 90]);
    expect(reading.domLatenciesMs).toEqual([120, 300, 80]);
    expect(reading.lost).toEqual([]);
  });

  it('falls back to the DOM time for everybody when one sample has no frame (hidden window)', () => {
    const reading = computeLatencies(
      written,
      [
        { n: 0, domMs: 1100, paintMs: 1111 },
        { n: 1, domMs: 2200, paintMs: null },
        { n: 2, domMs: 3300, paintMs: 3311 },
      ],
      0,
    );
    expect(reading.usedPaint).toBe(false);
    expect(reading.latenciesMs).toEqual([100, 200, 300]);
  });

  it('lists the probes that never showed up as lost', () => {
    const reading = computeLatencies(written, [{ n: 1, domMs: 2100, paintMs: null }], 0);
    expect(reading.lost).toEqual([0, 2]);
    expect(reading.latenciesMs).toHaveLength(1);
  });

  it('flags a marker "seen" before it was written (clock error): the run is not to be trusted', () => {
    const reading = computeLatencies(written, [{ n: 0, domMs: 990, paintMs: null }], 0);
    expect(reading.negative).toEqual([0]);
  });

  it('keeps the first sighting of a marker and reports markers nobody wrote', () => {
    const reading = computeLatencies(
      written,
      [
        { n: 0, domMs: 1100, paintMs: null },
        { n: 0, domMs: 5000, paintMs: null },
        { n: 99, domMs: 1200, paintMs: null },
      ],
      0,
    );
    expect(reading.latenciesMs).toEqual([100]);
    expect(reading.unknown).toEqual([99]);
  });
});

describe('installMarkerWatcher (the page side, with a fake DOM)', () => {
  type Callback = (mutations: unknown[]) => void;
  let callback: Callback | undefined;
  let frames: (() => void)[] = [];

  function installFakeDom(initialText = ''): void {
    callback = undefined;
    frames = [];
    const fakeWindow: Record<string, unknown> = {};
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', { body: { textContent: initialText } });
    vi.stubGlobal(
      'MutationObserver',
      class {
        constructor(cb: Callback) {
          callback = cb;
        }
        observe(): void {
          // the fake never observes: the test calls the callback itself
        }
      },
    );
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      frames.push(cb);
      return frames.length;
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('records a marker once, at its first appearance, with a paint time after the next frame', () => {
    installFakeDom();
    installMarkerWatcher();
    const text = (value: string) => ({ type: 'characterData', target: { textContent: value } });
    callback?.([text('Lendo apps/.../probe-0007.txt')]);
    callback?.([text('Lendo apps/.../probe-0007.txt')]);
    expect(readMarkers()).toHaveLength(1);
    expect(readMarkers()[0]).toMatchObject({ n: 7, paintMs: null });
    for (const frame of frames) frame();
    const marker = readMarkers()[0];
    expect(marker?.paintMs).not.toBeNull();
    expect((marker?.paintMs ?? 0) >= (marker?.domMs ?? 1)).toBe(true);
  });

  it('finds markers in added nodes and ignores text without a marker', () => {
    installFakeDom();
    installMarkerWatcher();
    callback?.([
      { type: 'childList', addedNodes: [{ textContent: 'Editando docs/schema.ts' }] },
      {
        type: 'childList',
        addedNodes: [{ textContent: 'Lendo .../probe-0012.txt e probe-0013.txt' }],
      },
    ]);
    expect(readMarkers().map((marker) => marker.n)).toEqual([12, 13]);
  });

  it('counts a marker already on the page when the watcher starts', () => {
    installFakeDom('... probe-0001.txt ...');
    installMarkerWatcher();
    expect(readMarkers().map((marker) => marker.n)).toEqual([1]);
  });

  it('readMarkers returns copies: the page can keep filling its own list', () => {
    installFakeDom();
    installMarkerWatcher();
    callback?.([{ type: 'characterData', target: { textContent: 'probe-0002.txt' } }]);
    const copy = readMarkers();
    for (const frame of frames) frame();
    expect(copy[0]?.paintMs).toBeNull();
  });
});
