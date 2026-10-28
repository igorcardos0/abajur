// SR-039: the `rateLimit` each method declares in IPC_CONTRACT, applied in the main (single process, in memory).
// Methods that declare the SAME limit object share its window or its lock (e.g. pause/resume/stop share the 30/min
// of CONTROL_LIMIT; answerQuestion/answerPermission the 5/10 s per session; the "one at a time" operations, which all
// open native dialogs or long operations, are mutually exclusive).
import type { RateLimit } from '@escritorio/contracts';

export type LimitVerdict = 'ok' | 'rate_limited' | 'in_progress';

export interface LimitTicket {
  readonly verdict: LimitVerdict;
  /** Releases the concurrency lock (no-op for windows). Idempotent. */
  release(): void;
}

/** Fields of a parsed input that select the bucket of a per-agent / per-session limit. */
export interface LimitScope {
  readonly sessionId?: unknown;
  readonly agentId?: unknown;
}

const NOOP = (): void => undefined;
const MAX_KEYS_PER_WINDOW = 10_000;

export interface Limiter {
  acquire(limit: RateLimit | null, scope: LimitScope): LimitTicket;
}

function bucketKey(per: 'agent' | 'session' | 'app', scope: LimitScope): string {
  const session = typeof scope.sessionId === 'string' ? scope.sessionId : '';
  if (per === 'app') return 'app';
  if (per === 'session') return session;
  const agent = typeof scope.agentId === 'string' ? scope.agentId : '';
  return `${session}\u0000${agent}`;
}

export function createLimiter(now: () => number): Limiter {
  const windows = new Map<RateLimit, Map<string, number[]>>();
  const locks = new Map<RateLimit, boolean>();

  return {
    acquire(limit, scope) {
      if (limit === null) return { verdict: 'ok', release: NOOP };
      if ('concurrency' in limit) {
        if (locks.get(limit) === true) return { verdict: 'in_progress', release: NOOP };
        locks.set(limit, true);
        let released = false;
        return {
          verdict: 'ok',
          release: () => {
            if (released) return;
            released = true;
            locks.set(limit, false);
          },
        };
      }
      let byKey = windows.get(limit);
      if (byKey === undefined) {
        byKey = new Map();
        windows.set(limit, byKey);
      }
      const key = bucketKey(limit.per, scope);
      const t = now();
      const recent = (byKey.get(key) ?? []).filter((at) => t - at < limit.windowMs);
      if (recent.length >= limit.max) {
        byKey.set(key, recent);
        return { verdict: 'rate_limited', release: NOOP };
      }
      recent.push(t);
      byKey.set(key, recent);
      if (byKey.size > MAX_KEYS_PER_WINDOW) {
        // Bounded memory: forget buckets whose window is over.
        for (const [k, v] of byKey) if (v.every((at) => t - at >= limit.windowMs)) byKey.delete(k);
      }
      return { verdict: 'ok', release: NOOP };
    },
  };
}
