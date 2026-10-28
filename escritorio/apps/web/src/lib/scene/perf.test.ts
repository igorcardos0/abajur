// RNF-05: opening a session of 20 thousand events in at most 2 s, and a seek in at most 200 ms; no block of the main thread
// above 50 ms while the events are read. The input is the generated session (21,664 events, 123 agents):
//   node tests/fixtures/generator/generate.ts --scenario produto-medio --scale 5      (not versioned)
// Without it the test is skipped and says so; with it, it measures through the same path as the screen (the contract
// pages of 200 events, the reducer, the checkpoints, the markers), and prints the numbers.
import { readFileSync } from 'node:fs';

import { afterAll, describe, expect, it, vi } from 'vitest';

import { createManualClock } from '@/lib/fixtures/clock';
import { createFixtureApi } from '@/lib/fixtures/create-api';
import { createTextFixtureSource, type FixtureManifest } from '@/lib/fixtures/source';
import { GENERATED_DIR, largeFixturePath } from '@/lib/fixtures/testing';

import { browserEnv, createSceneStore } from './store';

const path = largeFixturePath();

interface Expected {
  readonly sessions: readonly string[];
  readonly events: number;
  readonly first_ts: string;
  readonly last_ts: string;
}

const report: string[] = [];
afterAll(() => {
  if (report.length > 0)
    console.warn(`RNF-05 (desktop jsdom, Node ${process.version}):\n${report.join('\n')}`);
});

/** Longest stretch the main thread went without a turn, sampled by a 1 ms timer. */
function watchBlocks() {
  let last = performance.now();
  let worst = 0;
  const id = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
  }, 1);
  return {
    stop: () => {
      clearInterval(id);
      return worst;
    },
  };
}

describe.skipIf(path === null)('RNF-05, a session of 20 thousand events', () => {
  it('opens in at most 2 s and seeks in at most 200 ms', async () => {
    // RNF-05 measures the screen. The secret tripwire (SR-116) is a development alarm that scans every string of the 21 thousand
    // events; it is off here, as it is in the real app.
    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_TRIPWIRE', '0');
    const expected = JSON.parse(
      readFileSync(`${GENERATED_DIR}/produto-medio-x5.expected.json`, 'utf8'),
    ) as Expected;
    const text = readFileSync(path ?? '', 'utf8');
    const sessionId = expected.sessions[0] ?? '';
    const manifest: FixtureManifest = {
      version: 1,
      fixtures: [
        {
          name: 'produto-medio-x5',
          file: 'produto-medio-x5.jsonl',
          bytes: text.length,
          sessionId,
          projectDir: 'C:\\Users\\usuario\\projetos\\bistro-pedidos',
          firstTs: expected.first_ts,
          lastTs: expected.last_ts,
          events: expected.events,
          agents: 123,
          activity: [],
        },
      ],
    };
    const clock = createManualClock();
    const api = createFixtureApi({
      source: createTextFixtureSource(manifest, { 'produto-medio-x5.jsonl': text }),
      clock,
      speed: 'instant',
      liveFixture: null,
      waitingFixture: 'produto-medio-x5',
    });

    // The fixture adapter stands in for the main + SQLite: its own parse of 32 MB is not the screen's cost, so it is
    // measured apart and done before the screen opens.
    const parseBlocks = watchBlocks();
    const parseStart = performance.now();
    await api.fixture.ready();
    const warm = await api.getSessionTimeline({ sessionId, limit: 1 });
    expect(warm.ok).toBe(true);
    const parseMs = performance.now() - parseStart;
    const worstParseBlock = parseBlocks.stop();

    const blocks = watchBlocks();
    const store = createSceneStore({ api, sessionId, mode: 'replay', env: { ...browserEnv } });
    const openStart = performance.now();
    store.start();
    let readyMs = -1;
    for (;;) {
      const snapshot = store.getSnapshot();
      if (readyMs < 0 && snapshot.status === 'ready') readyMs = performance.now() - openStart;
      if (snapshot.progress?.total !== null && snapshot.progress?.total !== undefined) break;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const openMs = performance.now() - openStart;
    const worstBlock = blocks.stop();

    const loaded = store.getSnapshot();
    expect(loaded.progress).toEqual({ loaded: expected.events, total: expected.events });
    expect(loaded.clock.durationMs).toBe(
      Date.parse(expected.last_ts) - Date.parse(expected.first_ts),
    );

    // Seeks: forwards, backwards, near the checkpoints and far from them.
    const seeks: number[] = [];
    for (const fraction of [0.5, 0.1, 0.93, 0.02, 0.77, 0.34, 1, 0.5001, 0.499]) {
      const started = performance.now();
      store.getSnapshot().clock.seek(Math.floor(loaded.clock.durationMs * fraction));
      const snapshot = store.getSnapshot();
      seeks.push(performance.now() - started);
      expect(snapshot.agents.length).toBeGreaterThan(0);
    }
    const worstSeek = Math.max(...seeks);

    report.push(
      `  fixture parse + validation (adapter, 32 MB): ${parseMs.toFixed(0)} ms, longest main-thread block ${worstParseBlock.toFixed(0)} ms`,
      `  open to "ready to play" (first page): ${readyMs.toFixed(0)} ms`,
      `  open to every event read, reduced and marked: ${openMs.toFixed(0)} ms for ${String(expected.events)} events`,
      `  longest main-thread block while opening (1 ms sampler): ${worstBlock.toFixed(0)} ms`,
      `  seek: worst ${worstSeek.toFixed(1)} ms, median ${[...seeks].sort((a, b) => a - b)[Math.floor(seeks.length / 2)]?.toFixed(1) ?? '?'} ms (${String(seeks.length)} seeks)`,
    );

    expect(openMs).toBeLessThanOrEqual(2000);
    expect(worstSeek).toBeLessThanOrEqual(200);
    // The slice is 8 ms; a 1 ms sampler on a loaded machine adds scheduler and GC noise, so the guard is twice the 50 ms budget
    // (the number printed above is the one that counts).
    expect(worstBlock).toBeLessThanOrEqual(100);
    expect(worstParseBlock).toBeLessThanOrEqual(100);
    store.stop();
    api.fixture.dispose();
    vi.unstubAllEnvs();
  }, 120_000);
});

describe.skipIf(path !== null)('RNF-05 input missing', () => {
  it('asks for the generated fixture', () => {
    console.warn(
      'RNF-05 bench skipped: run "node tests/fixtures/generator/generate.ts --scenario produto-medio --scale 5"',
    );
    expect(path).toBeNull();
  });
});
