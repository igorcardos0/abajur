// SEC-006 / COD-04 (revisão O3 antecipada): the reducer must stay linear (or n log n) in the cardinality of agents,
// files, sessions and dedup keys. Before the fix: 4 000 agents 13–39 s, 16 000 files read 2,4–5,2 s, 4 000 sessions
// 3,5–7,1 s. Budgets from the finding (generous for a loaded machine), plus the equivalence of the transient batch
// (`reduceMany`) with the copy-on-write path (`reduceOffice` one event at a time) and no mutation of the input.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RedactedEvent } from '../ports.ts';
import { dedupAdd, dedupHas, emptyDedupSet, fnv1a32 } from './dedup.ts';
import {
  buildSeekIndex,
  createOfficeState,
  reduceAll,
  reduceMany,
  reduceOffice,
  seek,
} from './index.ts';
import { runBatch } from './transient.ts';
import { act, deepFreeze, ev, FIXTURES, loadFixture } from './test-utils/events.ts';
import { BUDGET_RUN, expectWithinBudget } from '../test-utils/budget.ts';

const agents = (n: number, type = 'frontend-ui'): RedactedEvent[] =>
  Array.from({ length: n }, (_, i) =>
    ev('agent_start', i, { agent_id: `a${i.toString(36).padStart(6, '0')}`, agent_type: type }),
  );
const filesRead = (n: number): RedactedEvent[] =>
  Array.from({ length: n }, (_, i) =>
    ev('tool_end', i, {
      tool: 'Read',
      tool_use_id: `t${String(i)}`,
      target: `C:\\p\\f${String(i)}.ts`,
    }),
  );
const sessions = (n: number): RedactedEvent[] =>
  Array.from({ length: n }, (_, i) =>
    ev('session_start', i, { session_id: `sess-${i.toString().padStart(8, '0')}` }),
  );
/** Same agent name started and ended in turn: every new run is a first instance and supersedes the last. */
const churn = (n: number): RedactedEvent[] =>
  Array.from({ length: n }, (_, i) => {
    const agent_id = `c${i.toString(36).padStart(6, '0')}`;
    return [
      ev('agent_start', 2 * i, { agent_id, agent_type: 'lead-qa' }),
      ev('agent_end', 2 * i + 1, { agent_id, agent_type: 'lead-qa' }),
    ];
  }).flat();
/** Many running agents waiting for a permission, then permission prompts of the main thread. */
const waiting = (n: number): RedactedEvent[] => [
  ...Array.from({ length: n }, (_, i) =>
    ev('permission_request', i, {
      agent_id: `w${i.toString(36).padStart(6, '0')}`,
      agent_type: 'backend-api',
      tool: 'Bash',
      tool_use_id: `p${String(i)}`,
    }),
  ),
  ...Array.from({ length: n }, (_, i) =>
    ev('notification', n + i, { payload: { notification_type: 'permission_prompt' } }),
  ),
];

function timed(events: readonly RedactedEvent[]): number {
  const start = performance.now();
  reduceAll(events);
  return performance.now() - start;
}

/** Best of 3 (the first run pays the JIT). */
function best(events: readonly RedactedEvent[]): number {
  return Math.min(timed(events), timed(events), timed(events));
}

function stepwise(events: readonly RedactedEvent[]): ReturnType<typeof reduceAll> {
  let state = createOfficeState();
  for (const e of events) state = reduceOffice(state, e);
  return state;
}

describe('office-state cardinality (SEC-006)', () => {
  const cases: [string, RedactedEvent[], number][] = [
    ['4 000 agent_start distintos', agents(4_000), 500],
    ['16 000 Read com alvos distintos', filesRead(16_000), 300],
    ['4 000 sessões', sessions(4_000), 500],
    ['4 000 execuções do mesmo agente (supersede)', churn(4_000), 500],
    ['4 000 agentes esperando permissão + 4 000 avisos', waiting(4_000), 500],
  ];
  for (const [label, events, budget] of cases) {
    it(`${label}: ≤ ${String(budget)} ms`, () => {
      const ms = best(events);
      process.stdout.write(
        `cardinalidade ${label}: ${ms.toFixed(1)} ms (orçamento ${String(budget)})\n`,
      );
      expectWithinBudget(ms, budget, `cardinalidade ${label}`);
    });
  }

  it('grows at most n log n: 4× the agents costs < 8× the time', () => {
    const small = best(agents(1_000));
    const large = best(agents(4_000));
    process.stdout.write(
      `cardinalidade agentes 1 000 → 4 000: ${small.toFixed(1)} → ${large.toFixed(1)} ms\n`,
    );
    // QA-105: 8x (budget run) separates n log n (≈4.6x) from n² (16x); the ordinary run keeps 12x, which still
    // catches a quadratic reducer.
    expect(large).toBeLessThan(BUDGET_RUN ? Math.max(8 * small, 40) : Math.max(12 * small, 60));
  });

  it('4 000 dedup keys in the same 12-bit bucket: ≤ 200 ms inside a batch, exact membership', () => {
    const keys: string[] = [];
    for (let i = 0; keys.length < 4_000; i += 1) {
      const key = `tool|t${String(i)}|end`;
      if ((fnv1a32(key) & 0xfff) === 0) keys.push(key);
    }
    const start = performance.now();
    const set = runBatch(() => keys.reduce(dedupAdd, emptyDedupSet()));
    const ms = performance.now() - start;
    process.stdout.write(`cardinalidade dedup 4 000 colisões: ${ms.toFixed(1)} ms\n`);
    expectWithinBudget(ms, 200, 'cardinalidade dedup 4 000 colisões');
    expect(set.size).toBe(4_000);
    expect(keys.every((k) => dedupHas(set, k))).toBe(true);
    expect(dedupHas(set, 'tool|t-1|end')).toBe(false);
  }, 60_000); // finding 4 000 colliding keys takes ~16 M hashes
});

describe('transient batch ≡ copy-on-write (SEC-006)', () => {
  const streams: [string, RedactedEvent[]][] = [
    ...FIXTURES.map((name): [string, RedactedEvent[]] => [name, loadFixture(name).events]),
    ['agentes', agents(300)],
    ['visitantes', agents(300, 'Explore')],
    ['churn', churn(200)],
    ['permissões', waiting(200)],
    ['arquivos', filesRead(500)],
    ['sessões', sessions(200)],
  ];
  for (const [label, events] of streams) {
    it(`${label}: reduceMany equals reduceOffice step by step`, () => {
      expect(reduceAll(events)).toEqual(stepwise(events));
    });
  }

  it('never mutates the input state, even when the batch continues from it', () => {
    const { events } = loadFixture('produto-medio');
    const half = Math.floor(events.length / 2);
    const base = reduceAll(events.slice(0, half));
    const frozen = deepFreeze(structuredClone(base));
    const copy = JSON.stringify(base);
    const continued = reduceMany(base, events.slice(half));
    const fromFrozen = reduceMany(frozen, events.slice(half));
    expect(JSON.stringify(base)).toBe(copy);
    expect(fromFrozen).toEqual(continued);
    expect(continued).toEqual(reduceAll(events));
  });

  it('seek checkpoints are not touched by later batches', () => {
    const { events } = loadFixture('com-erro-e-correcao');
    const index = buildSeekIndex(events, { every: 7 });
    const before = index.checkpoints.map((c) => JSON.stringify(c));
    for (let p = 0; p <= events.length; p += Math.ceil(events.length / 40)) {
      expect(seek(index, events, p)).toEqual(reduceAll(events.slice(0, p)));
    }
    expect(index.checkpoints.map((c) => JSON.stringify(c))).toEqual(before);
  });

  it('property: random streams (identities learned late, ends, resumes, stops) give the same state', () => {
    const ids = ['a000001', 'a000002', 'a000003', 'a000004', 'a000005', 'a000006'];
    const types = [undefined, 'frontend-ui', 'lead-frontend', 'Explore', 'lead-qa', ''];
    const step = fc.record({
      kind: fc.constantFrom(
        'agent_start',
        'agent_end',
        'tool_start',
        'tool_end',
        'permission_request',
        'notification',
        'prompt',
        'session_end',
        'session_start',
        'stop',
        'stop_agent',
      ),
      agent: fc.option(fc.constantFrom(...ids), { nil: undefined }),
      type: fc.constantFrom(...types),
      tool: fc.integer({ min: 0, max: 3 }),
    });
    fc.assert(
      fc.property(fc.array(step, { maxLength: 60 }), (steps) => {
        const events = steps.map((st, i): RedactedEvent => {
          const who: Record<string, unknown> = {};
          if (st.agent !== undefined) who.agent_id = st.agent;
          if (st.type !== undefined && st.agent !== undefined) who.agent_type = st.type;
          if (st.kind === 'stop_agent') return act('stop_agent', 'applied', i * 10, who);
          if (
            st.kind === 'tool_start' ||
            st.kind === 'tool_end' ||
            st.kind === 'permission_request'
          )
            return ev(st.kind, i * 10, {
              ...who,
              tool: st.tool === 0 ? 'Agent' : 'Read',
              tool_use_id: `u${String(st.tool)}${st.agent ?? 'm'}`,
              target: st.tool === 0 ? 'frontend-ui' : `f${String(st.tool)}.ts`,
            });
          if (st.kind === 'notification')
            return ev('notification', i * 10, {
              ...who,
              payload: { notification_type: 'permission_prompt' },
            });
          if (st.kind === 'prompt')
            return ev('prompt', i * 10, {
              payload: { prompt: st.tool === 0 ? '/techlead x' : 'oi' },
            });
          return ev(st.kind, i * 10, who);
        });
        expect(reduceAll(events)).toEqual(stepwise(events));
        const index = buildSeekIndex(events, { every: 4 });
        const at = Math.floor(events.length / 2);
        expect(seek(index, events, at)).toEqual(stepwise(events.slice(0, at)));
      }),
      { numRuns: 400, seed: 20261028 },
    );
  });
});
