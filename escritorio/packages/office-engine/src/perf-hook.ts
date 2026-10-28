// window.__escritorioPerf: read-only probe for the RNF-04 frame-rate meter of tests/perf (request P-8 in
// docs/techlead/pedidos/O1-QA-00.md). Only the three documented fields are exposed. The host decides when to call
// exposePerfHook (dev pages, test runs, ESCRITORIO_PERF=1); it is never installed by createOffice itself.
import type { Office } from './api.ts';

export interface EscritorioPerfHook {
  /** True (and latched) once a frame was drawn with every expected agent on the scene. */
  readonly ready: boolean;
  /** Agents drawn on the scene right now (the meter requires 33). */
  readonly agentCount: number;
  /** Where the animation time comes from (free form, e.g. { mode: 'free-running' }). */
  readonly clock: Readonly<Record<string, unknown>>;
}

export interface PerfHookOptions {
  /** Number of agents that must be drawn before `ready` turns true (default: any agent drawn). */
  readonly expectedAgents?: number | (() => number);
  /** Default: { mode: 'free-running' } (rAF ticker). Pass { mode: 'manual-ticker', seed } in deterministic mode. */
  readonly clock?: Readonly<Record<string, unknown>>;
  /** Object that receives the property (default: globalThis, i.e. window). */
  readonly target?: object;
}

export const PERF_HOOK_KEY = '__escritorioPerf';

/**
 * Installs `target.__escritorioPerf` with live getters backed by `office.getStats()`. Returns a function that
 * removes it (call it before `office.destroy()`; after destroy `agentCount` reads 0).
 */
export function exposePerfHook(office: Office, options: PerfHookOptions = {}): () => void {
  const target = options.target ?? globalThis;
  const clock = Object.freeze({ ...(options.clock ?? { mode: 'free-running' }) });
  const expected = options.expectedAgents;
  let latched = false;
  const count = (): { agents: number; drawn: boolean } => {
    try {
      const s = office.getStats();
      return { agents: s.agents, drawn: s.frameMs.max > 0 || s.fps > 0 };
    } catch {
      return { agents: 0, drawn: false };
    }
  };
  const hook: EscritorioPerfHook = Object.freeze({
    get ready(): boolean {
      if (latched) return true;
      const { agents, drawn } = count();
      const want = typeof expected === 'function' ? expected() : expected;
      latched = drawn && agents > 0 && (want === undefined || agents >= want);
      return latched;
    },
    get agentCount(): number {
      return count().agents;
    },
    clock,
  });
  Object.defineProperty(target, PERF_HOOK_KEY, {
    value: hook,
    configurable: true,
    enumerable: false,
  });
  return () => {
    if ((target as Record<string, unknown>)[PERF_HOOK_KEY] === hook) {
      Reflect.deleteProperty(target, PERF_HOOK_KEY);
    }
  };
}
