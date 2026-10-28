// Rate limits declared by the contract (`IPC_CONTRACT[method].rateLimit`, SR-039), applied by the fixture adapter the way
// the main does: a sliding window per agent / session / app, or one operation at a time.
import { problem, type Problem, type RateLimit } from '@escritorio/contracts';

import type { FixtureClock } from './clock';

export interface RateLimiter {
  /** `null` = allowed (and counted). A problem = refused. */
  check(method: string, spec: RateLimit | null, scopeKey: string): Problem | null;
  /** For `{ concurrency: 1 }`: returns the release function, or a problem when the method is already running. */
  acquire(method: string): (() => void) | Problem;
}

export function createRateLimiter(clock: FixtureClock): RateLimiter {
  const windows = new Map<string, number[]>();
  const running = new Set<string>();
  return {
    check(method, spec, scopeKey) {
      if (spec === null || 'concurrency' in spec) return null;
      const key = `${method}|${scopeKey}`;
      const now = clock.now();
      const recent = (windows.get(key) ?? []).filter((at) => now - at < spec.windowMs);
      if (recent.length >= spec.max) {
        windows.set(key, recent);
        return problem('RATE_LIMITED', {
          detail: `No máximo ${String(spec.max)} ações a cada ${String(Math.round(spec.windowMs / 1000))} s.`,
        });
      }
      recent.push(now);
      windows.set(key, recent);
      return null;
    },
    acquire(method) {
      if (running.has(method)) return problem('OPERATION_IN_PROGRESS');
      running.add(method);
      return () => {
        running.delete(method);
      };
    },
  };
}
