import { describe, expect, it } from 'vitest';

import {
  check,
  evaluateDbBenches,
  evaluateHooks,
  evaluateIntegrity,
  evaluateLatency,
  evaluateResources,
  median,
  medianOfExecutions,
  RNF_LIMITS,
  spread,
  verdictOf,
  type HookConditionSummary,
  type ResourceSample,
} from './rnf.ts';

/** `count` latencies evenly spread between `from` and `to` ms. */
function ramp(count: number, from: number, to: number): number[] {
  return Array.from({ length: count }, (_v, i) => from + ((to - from) * i) / (count - 1));
}

describe('check', () => {
  it('passes at the limit and fails past it, in both directions', () => {
    expect(check('a', 10, 10, 'max').pass).toBe(true);
    expect(check('a', 10.01, 10, 'max').pass).toBe(false);
    expect(check('a', 55, 55, 'min').pass).toBe(true);
    expect(check('a', 54.99, 55, 'min').pass).toBe(false);
  });

  it('never passes on NaN or infinity', () => {
    expect(check('a', Number.NaN, 10, 'max').pass).toBe(false);
    expect(check('a', Number.POSITIVE_INFINITY, 10, 'min').pass).toBe(false);
  });
});

describe('spread and median', () => {
  it('reports min, median, max and the range as a percentage of the median', () => {
    const s = spread([100, 110, 90]);
    expect(s).toMatchObject({ n: 3, min: 90, median: 100, max: 110 });
    expect(s.rangePercent).toBeCloseTo(20, 6);
  });

  it('is NaN for an empty list and for a zero median', () => {
    expect(Number.isNaN(spread([]).median)).toBe(true);
    expect(Number.isNaN(spread([0, 0, 0]).rangePercent)).toBe(true);
  });

  it('median of an even list is the mean of the middle pair', () => {
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
});

describe('evaluateLatency (RNF-02: p95 <= 1 s, p99 <= 2 s, N >= 200)', () => {
  it('passes 300 events that are all fast', () => {
    const verdict = evaluateLatency(ramp(300, 80, 700), 0);
    expect(verdict.pass).toBe(true);
    expect(verdict.p95Ms).toBeLessThan(1000);
  });

  it('fails on p95 above 1 s even when p99 is fine', () => {
    const slow = [...ramp(180, 100, 500), ...ramp(20, 1100, 1500)];
    const verdict = evaluateLatency(slow, 0);
    expect(verdict.p95Ms).toBeGreaterThan(1000);
    expect(verdict.p99Ms).toBeLessThan(2000);
    expect(verdict.pass).toBe(false);
  });

  it('fails on p99 above 2 s', () => {
    const tail = [...ramp(195, 100, 600), ...ramp(5, 2100, 2500)];
    const verdict = evaluateLatency(tail, 0);
    expect(verdict.p95Ms).toBeLessThan(1000);
    expect(verdict.p99Ms).toBeGreaterThan(2000);
    expect(verdict.pass).toBe(false);
  });

  it('fails with fewer than 200 events, however good they are', () => {
    expect(evaluateLatency(ramp(199, 10, 50), 0).pass).toBe(false);
    expect(evaluateLatency(ramp(200, 10, 50), 0).pass).toBe(true);
  });

  it('counts an event that never showed as a failure and as part of the 200', () => {
    expect(evaluateLatency(ramp(199, 10, 50), 1).pass).toBe(false);
    const verdict = evaluateLatency(ramp(199, 10, 50), 1);
    expect(verdict.lost).toBe(1);
    expect(verdict.checks.find((c) => c.label === 'events measured')?.pass).toBe(true);
    expect(verdict.checks.find((c) => c.label === 'events lost')?.pass).toBe(false);
  });

  it('does not pass with no sample at all', () => {
    const verdict = evaluateLatency([], 0);
    expect(verdict.pass).toBe(false);
    expect(Number.isNaN(verdict.p95Ms)).toBe(true);
  });

  it('uses the limits of the PLANO', () => {
    expect(RNF_LIMITS.rnf02).toEqual({ p95Ms: 1000, p99Ms: 2000, minSamples: 200 });
  });
});

describe('evaluateIntegrity (RNF-03: 0 lost, 0 duplicated)', () => {
  const ids = ['a', 'b', 'c', 'd'];

  it('passes when the database holds exactly the ids written', () => {
    const verdict = evaluateIntegrity(ids, { rows: 4, eventIds: ['d', 'c', 'b', 'a'] });
    expect(verdict.pass).toBe(true);
    expect(verdict.expected).toBe(4);
  });

  it('counts a line written twice on purpose once: the repeat is not "expected"', () => {
    const verdict = evaluateIntegrity([...ids, 'a', 'b'], { rows: 4, eventIds: ids });
    expect(verdict.expected).toBe(4);
    expect(verdict.pass).toBe(true);
  });

  it('fails and names the missing event', () => {
    const verdict = evaluateIntegrity(ids, { rows: 3, eventIds: ['a', 'b', 'c'] });
    expect(verdict.pass).toBe(false);
    expect(verdict.missing).toEqual(['d']);
  });

  it('fails and names an id that was stored twice', () => {
    const verdict = evaluateIntegrity(ids, { rows: 5, eventIds: ['a', 'b', 'c', 'd', 'd'] });
    expect(verdict.pass).toBe(false);
    expect(verdict.duplicated).toEqual(['d']);
  });

  it('fails on an event nobody wrote', () => {
    const verdict = evaluateIntegrity(ids, { rows: 5, eventIds: [...ids, 'zz'] });
    expect(verdict.pass).toBe(false);
    expect(verdict.unexpected).toEqual(['zz']);
  });

  it('fails when the row count disagrees with the ids (rows hidden from the id list)', () => {
    expect(evaluateIntegrity(ids, { rows: 5, eventIds: ids }).pass).toBe(false);
  });
});

describe('evaluateResources (RNF-06: <= 400 MB, <= 3 % CPU, cold start <= 3 s)', () => {
  /** 61 samples one second apart; the app burns `cpuPerSecond` CPU seconds every second. */
  function samples(ramMb: number, cpuPerSecond: number): ResourceSample[] {
    return Array.from({ length: 61 }, (_v, i) => ({
      tMs: i * 1000,
      ramMb,
      cpuSeconds: 5 + i * cpuPerSecond,
    }));
  }

  it('passes a quiet app: 250 MB, 0.06 core of 12 = 0.5 % of the machine, 1.8 s to start', () => {
    const verdict = evaluateResources(samples(250, 0.06), 12, 1800);
    expect(verdict.windowSeconds).toBe(60);
    expect(verdict.cpuOfOneCorePercent).toBeCloseTo(6, 6);
    expect(verdict.cpuOfMachinePercent).toBeCloseTo(0.5, 6);
    expect(verdict.pass).toBe(true);
  });

  it('judges the CPU as a share of the whole machine and still reports the share of one core', () => {
    // 0.5 core busy: 50 % of one core, 4.17 % of 12 threads -> above the limit.
    const verdict = evaluateResources(samples(250, 0.5), 12, 1800);
    expect(verdict.cpuOfOneCorePercent).toBeCloseTo(50, 6);
    expect(verdict.cpuOfMachinePercent).toBeCloseTo(4.17, 2);
    expect(verdict.pass).toBe(false);
  });

  it('fails above 400 MB, in the median or in the peak', () => {
    expect(evaluateResources(samples(401, 0.01), 12, 1000).pass).toBe(false);
    const spike = samples(300, 0.01).map((s, i) => (i === 30 ? { ...s, ramMb: 450 } : s));
    const verdict = evaluateResources(spike, 12, 1000);
    expect(verdict.ramMbMedian).toBe(300);
    expect(verdict.ramMbMax).toBe(450);
    expect(verdict.pass).toBe(false);
  });

  it('fails a cold start above 3 s', () => {
    expect(evaluateResources(samples(250, 0.01), 12, 3001).pass).toBe(false);
    expect(evaluateResources(samples(250, 0.01), 12, 3000).pass).toBe(true);
  });

  it('does not pass without samples', () => {
    expect(evaluateResources([], 12, 1000).pass).toBe(false);
  });
});

function summary(
  label: string,
  p50: number,
  p95: number,
  extra: Partial<HookConditionSummary> = {},
): HookConditionSummary {
  return {
    label,
    n: 300,
    p50,
    p95,
    p99: p95 + 5,
    max: p95 + 40,
    nonzero_exit: 0,
    stdout_bytes_total: 0,
    ...extra,
  };
}

/** The five conditions of the bench with a given floor (process-creation cost) and cost over it. */
function bench(
  floorP95: number,
  over: { observe: number; up: number; down: number },
): HookConditionSummary[] {
  return [
    summary('floor', floorP95 - 8, floorP95),
    summary('observe-real', floorP95 - 5, floorP95 + over.observe),
    summary('observe-rules', floorP95 - 2, floorP95 + over.observe + 6),
    summary('ctl-up', floorP95 - 4, floorP95 + over.up),
    summary('ctl-down', floorP95 - 7, floorP95 + over.down),
  ];
}

describe('evaluateHooks (RNF-01, decision L-QA-02)', () => {
  it('on a machine with a floor of 5 ms both criteria pass', () => {
    const verdict = evaluateHooks(bench(5, { observe: 5, up: 6, down: 2 }));
    expect(verdict.literalPass).toBe(true);
    expect(verdict.overFloorPass).toBe(true);
    expect(verdict.pass).toBe(true);
  });

  it('on a machine whose floor is above the literal limit only the increase over the floor passes (the spike case)', () => {
    const verdict = evaluateHooks(bench(33, { observe: 6, up: 7.5, down: 3 }));
    expect(verdict.literalPass).toBe(false);
    expect(verdict.overFloorPass).toBe(true);
    expect(verdict.pass).toBe(true);
    const down = verdict.rows.find((row) => row.label === 'ctl-down');
    expect(down?.literal?.limit).toBe(10);
    expect(down?.literal?.pass).toBe(false);
    expect(down?.p95OverFloorMs).toBe(3);
  });

  it('applies 20 ms to the app open and 10 ms to the app closed', () => {
    const verdict = evaluateHooks(bench(5, { observe: 4, up: 14, down: 9 }));
    expect(verdict.rows.find((r) => r.label === 'ctl-up')?.literal?.limit).toBe(20);
    expect(verdict.rows.find((r) => r.label === 'ctl-down')?.literal?.limit).toBe(10);
  });

  it('fails when a control hook costs more than 10 ms over the floor', () => {
    const verdict = evaluateHooks(bench(20, { observe: 4, up: 10.5, down: 2 }));
    expect(verdict.overFloorPass).toBe(false);
    expect(verdict.pass).toBe(false);
  });

  it('fails when the observation hook is above 50 ms p95', () => {
    const verdict = evaluateHooks(bench(30, { observe: 25, up: 3, down: 2 }));
    expect(verdict.rows.find((r) => r.label === 'observe-real')?.overFloor?.pass).toBe(false);
    expect(verdict.pass).toBe(false);
  });

  it('fails when a hook wrote to stdout or exited non-zero, however fast it was', () => {
    const noisy = bench(12, { observe: 3, up: 3, down: 2 }).map((s) =>
      s.label === 'ctl-up' ? { ...s, stdout_bytes_total: 12 } : s,
    );
    expect(evaluateHooks(noisy).pass).toBe(false);
    const crashed = bench(12, { observe: 3, up: 3, down: 2 }).map((s) =>
      s.label === 'observe-real' ? { ...s, nonzero_exit: 1 } : s,
    );
    expect(evaluateHooks(crashed).pass).toBe(false);
  });

  it('does not pass with a condition missing', () => {
    expect(
      evaluateHooks(bench(12, { observe: 3, up: 3, down: 2 }).filter((s) => s.label !== 'ctl-down'))
        .pass,
    ).toBe(false);
  });
});

describe('medianOfExecutions', () => {
  it('takes the median of each field over three executions and sums the failures', () => {
    const runs = [
      [summary('floor', 20, 30), summary('ctl-up', 22, 40, { nonzero_exit: 1 })],
      [summary('floor', 22, 35), summary('ctl-up', 25, 44)],
      [summary('floor', 21, 32), summary('ctl-up', 23, 41)],
    ];
    const merged = medianOfExecutions(runs);
    const up = merged.find((s) => s.label === 'ctl-up');
    expect(up?.p95).toBe(41);
    expect(up?.p50).toBe(23);
    expect(up?.n).toBe(900);
    expect(up?.nonzero_exit).toBe(1);
    expect(merged.find((s) => s.label === 'floor')?.p95).toBe(32);
  });
});

describe('evaluateDbBenches (RNF-05 and RNF-07, worst case of the repetitions)', () => {
  const replay = (open: number[], seekP99: number[], events = 20934) => ({
    dataset: { events },
    runs: open.map((coldOpenMs, i) => ({
      coldOpenMs,
      coldSeek: { p99: seekP99[i] ?? 0, max: (seekP99[i] ?? 0) + 40 },
    })),
  });
  const ingest = (rates: number[], lost = 0, integrity = 'ok') => ({
    rows: [
      {
        label: 'batch 500',
        runs: rates.map((avgEventsPerSecond) => ({ avgEventsPerSecond, lost, integrity })),
      },
    ],
  });
  const metrics = (cold: number, warm: number, total = 1_003_563) => ({
    totalEvents: total,
    results: { projectCold: { p95: cold }, projectWarm: { p95: warm } },
  });

  it('passes the numbers of the dados lead', () => {
    const out = evaluateDbBenches(
      replay([1060, 866], [72, 60]),
      ingest([2684, 2782]),
      metrics(126, 98),
    );
    expect(out.rnf05Pass).toBe(true);
    expect(out.rnf07Pass).toBe(true);
    expect(out.missing).toEqual([]);
  });

  it('judges the WORST repetition, not the best', () => {
    const out = evaluateDbBenches(
      replay([900, 2100], [50, 50]),
      ingest([900, 2000]),
      metrics(100, 100),
    );
    expect(out.rnf05Pass).toBe(false);
    const open = out.rnf05.find((item) => item.label.startsWith('open'));
    expect(open?.actual).toBe(2100);
  });

  it('fails a seek above 200 ms (p99 or max) and an ingestion below 500 ev/s', () => {
    expect(evaluateDbBenches(replay([100], [190]), ingest([900]), metrics(1, 1)).rnf05Pass).toBe(
      false,
    );
    expect(
      evaluateDbBenches(replay([100], [10]), ingest([450, 900]), metrics(1, 1)).rnf07Pass,
    ).toBe(false);
  });

  it('fails when the dataset is smaller than 20 mil events or the metrics database smaller than 1 million', () => {
    expect(
      evaluateDbBenches(replay([100], [10], 19_999), ingest([900]), metrics(1, 1)).rnf05Pass,
    ).toBe(false);
    expect(
      evaluateDbBenches(replay([100], [10]), ingest([900]), metrics(1, 1, 999_999)).rnf07Pass,
    ).toBe(false);
  });

  it('flags a lost event or a failed integrity_check in the ingestion', () => {
    const lost = evaluateDbBenches(replay([100], [10]), ingest([900], 1), metrics(1, 1));
    expect(lost.rnf03Ingest.every((c) => c.pass)).toBe(false);
    const broken = evaluateDbBenches(
      replay([100], [10]),
      ingest([900], 0, 'malformed'),
      metrics(1, 1),
    );
    expect(broken.rnf03Ingest.every((c) => c.pass)).toBe(false);
  });

  it('reports the missing inputs and does not pass what it could not read', () => {
    const out = evaluateDbBenches(undefined, {}, null);
    expect(out.missing).toEqual(['replay.json', 'ingest.json', 'metrics-result.json']);
    expect(out.rnf05Pass).toBe(false);
    expect(out.rnf07Pass).toBe(false);
  });
});

describe('verdictOf', () => {
  it('maps pass/fail and the indicative flag to the verdict words', () => {
    expect(verdictOf(true)).toBe('ATENDIDO');
    expect(verdictOf(true, true)).toBe('ATENDIDO_INDICATIVO');
    expect(verdictOf(false)).toBe('NAO_ATENDIDO');
    expect(verdictOf(false, true)).toBe('NAO_ATENDIDO');
  });
});
