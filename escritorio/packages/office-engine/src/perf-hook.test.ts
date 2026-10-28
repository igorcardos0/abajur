import { describe, expect, it } from 'vitest';

import type { Office, OfficeStats } from './api.ts';
import { exposePerfHook, PERF_HOOK_KEY, type EscritorioPerfHook } from './perf-hook.ts';

function fakeOffice(stats: { agents: number; max: number; throws?: boolean }): Office {
  return {
    getStats(): OfficeStats {
      if (stats.throws === true) throw new Error('destroyed');
      return {
        fps: 0,
        frameMs: { p50: 0, p95: 0, max: stats.max },
        agents: stats.agents,
        visibleSprites: 0,
        drawCalls: null,
        textures: 0,
      };
    },
  } as unknown as Office;
}

const read = (t: object) => (t as Record<string, unknown>)[PERF_HOOK_KEY] as EscritorioPerfHook;

describe('exposePerfHook (tests/perf request P-8)', () => {
  it('exposes only ready, agentCount and clock', () => {
    const target = {};
    exposePerfHook(fakeOffice({ agents: 33, max: 1 }), { target });
    const hook = read(target);
    expect(Object.keys(Object.getOwnPropertyDescriptors(hook)).sort()).toEqual([
      'agentCount',
      'clock',
      'ready',
    ]);
    expect(hook.clock).toEqual({ mode: 'free-running' });
    expect(Object.keys(target)).toEqual([]); // not enumerable on window
  });

  it('turns ready only after a drawn frame with the expected agents, then latches', () => {
    const target = {};
    const s = { agents: 10, max: 0 };
    exposePerfHook(fakeOffice(s), { target, expectedAgents: 33 });
    const hook = read(target);
    expect(hook.ready).toBe(false);
    s.max = 2;
    expect(hook.ready).toBe(false);
    s.agents = 33;
    expect(hook.ready).toBe(true);
    expect(hook.agentCount).toBe(33);
    s.agents = 32;
    expect(hook.ready).toBe(true);
    expect(hook.agentCount).toBe(32);
  });

  it('survives a destroyed office and can be removed', () => {
    const target = {};
    const remove = exposePerfHook(fakeOffice({ agents: 0, max: 0, throws: true }), {
      target,
      clock: { mode: 'manual-ticker', seed: 42 },
    });
    expect(read(target).ready).toBe(false);
    expect(read(target).agentCount).toBe(0);
    expect(read(target).clock).toEqual({ mode: 'manual-ticker', seed: 42 });
    remove();
    expect(PERF_HOOK_KEY in target).toBe(false);
  });
});
