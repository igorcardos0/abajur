/**
 * Bench of the `office-state` (O1-BE-02a.1, RNF-05: seek ≤ 200 ms with 20 thousand events; internal target 20 ms).
 * `pnpm --filter @escritorio/core bench`. The stream is generated in memory (`produto-medio` × 5, seed 202:
 * 21 664 events), never written to disk.
 */
import { cpus, totalmem } from 'node:os';
import { expect, test } from 'vitest';
import { produtoMedio } from '../../../../tests/fixtures/generator/scenarios/produto-medio.ts';
import { generate } from '../../../../tests/fixtures/generator/run.ts';
import type { NormalizedEvent } from '@escritorio/contracts';
import { assumeRedacted } from '../trusted.ts';

type RedactedEventBase = NormalizedEvent;
import { buildSeekIndex, deriveSessionView, reduceAll, seek } from './index.ts';

const EVENTS = generate(produtoMedio, 202, 5).events.map(assumeRedacted);
const EVERY = 500;
const INDEX = buildSeekIndex(EVENTS, { every: EVERY });

/** mulberry32: deterministic positions, the same on every run. */
function positions(count: number, seed: number): number[] {
  let a = seed >>> 0;
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    out.push(Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * (EVENTS.length + 1)));
  }
  return out;
}

function percentile(sorted: readonly number[], p: number): number {
  const at = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[at] ?? Number.NaN;
}

function measure(runs: number, fn: (i: number) => void): { p50: number; p95: number; max: number } {
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn(i);
    samples.push(performance.now() - start);
  }
  samples.sort((x, y) => x - y);
  return {
    p50: percentile(samples, 50),
    p95: percentile(samples, 95),
    max: samples.at(-1) ?? Number.NaN,
  };
}

test('office-state with ≥ 20 000 events: reduceAll, buildSeekIndex, seek p50/p95', async ({
  bench,
}) => {
  expect(EVENTS.length).toBeGreaterThanOrEqual(20_000);
  const seeks = positions(400, 2026);
  const reduceStats = measure(10, () => reduceAll(EVENTS));
  const indexStats = measure(10, () => buildSeekIndex(EVENTS, { every: EVERY }));
  const seekStats = measure(seeks.length, (i) => seek(INDEX, EVENTS, seeks[i] ?? 0));
  const sid = EVENTS[0]?.session_id ?? '';
  const final = reduceAll(EVENTS);
  const viewStats = measure(200, (i) =>
    deriveSessionView(final, sid, Date.parse(EVENTS[(i * 97) % EVENTS.length]?.ts ?? '')),
  );
  const fmt = (s: { p50: number; p95: number; max: number }): string =>
    `p50 ${s.p50.toFixed(2)} ms · p95 ${s.p95.toFixed(2)} ms · max ${s.max.toFixed(2)} ms`;
  console.warn(
    [
      `office-state bench: ${String(EVENTS.length)} events (produto-medio x5, seed 202), checkpoint every ${String(EVERY)}`,
      `machine: ${cpus()[0]?.model ?? 'unknown cpu'} x${String(cpus().length)}, ${(totalmem() / 2 ** 30).toFixed(1)} GiB, Node ${process.version}`,
      `reduceAll (10 runs):        ${fmt(reduceStats)}`,
      `buildSeekIndex (10 runs):   ${fmt(indexStats)}`,
      `seek (400 random positions): ${fmt(seekStats)}`,
      `deriveSessionView (200):    ${fmt(viewStats)}`,
    ].join('\n'),
  );
  // RNF-05: seek p95 ≤ 200 ms (the internal target is 20 ms).
  expect(seekStats.p95).toBeLessThanOrEqual(200);

  // Standard statistics of the Vitest bench reporter.
  let k = 0;
  await bench('seek (random position)', () => {
    k = (k + 1) % seeks.length;
    seek(INDEX, EVENTS, seeks[k] ?? 0);
  }).run({ iterations: 200 });
  await bench('reduceAll (21k events)', () => {
    reduceAll(EVENTS);
  }).run({ iterations: 10 });
});

/** SEC-006: cost by cardinality (agents, distinct files read, sessions), with the budgets of the security review. */
test('office-state cardinality: 4 000 agents, 16 000 files, 4 000 sessions', async ({ bench }) => {
  const agents = Array.from({ length: 4_000 }, (_, i) =>
    assumeRedacted({
      ...(EVENTS[0] as RedactedEventBase),
      event_id: `01900000-0000-7000-a000-${i.toString(16).padStart(12, '0')}`,
      kind: 'agent_start',
      agent_id: `a${i.toString(36).padStart(6, '0')}`,
      agent_type: 'frontend-ui',
    }),
  );
  const files = Array.from({ length: 16_000 }, (_, i) =>
    assumeRedacted({
      ...(EVENTS[0] as RedactedEventBase),
      event_id: `01900000-0000-7000-b000-${i.toString(16).padStart(12, '0')}`,
      kind: 'tool_end',
      tool: 'Read',
      tool_use_id: `t${String(i)}`,
      target: `C:/p/f${String(i)}.ts`,
    }),
  );
  const sessions = Array.from({ length: 4_000 }, (_, i) =>
    assumeRedacted({
      ...(EVENTS[0] as RedactedEventBase),
      event_id: `01900000-0000-7000-c000-${i.toString(16).padStart(12, '0')}`,
      kind: 'session_start',
      session_id: `sess-${i.toString().padStart(8, '0')}`,
    }),
  );
  const fmt = (s: { p50: number; p95: number; max: number }): string =>
    `p50 ${s.p50.toFixed(2)} ms · p95 ${s.p95.toFixed(2)} ms · max ${s.max.toFixed(2)} ms`;
  const a = measure(10, () => reduceAll(agents));
  const f = measure(10, () => reduceAll(files));
  const s = measure(10, () => reduceAll(sessions));
  console.warn(
    [
      'office-state cardinality (SEC-006, orçamentos 500 / 300 / 500 ms):',
      `4 000 agent_start:   ${fmt(a)}`,
      `16 000 Read:         ${fmt(f)}`,
      `4 000 session_start: ${fmt(s)}`,
    ].join('\n'),
  );
  expect(a.p95).toBeLessThanOrEqual(500);
  expect(f.p95).toBeLessThanOrEqual(300);
  expect(s.p95).toBeLessThanOrEqual(500);
  await bench('reduceAll (4 000 agents)', () => {
    reduceAll(agents);
  }).run({ iterations: 10 });
});
