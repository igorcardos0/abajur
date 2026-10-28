// Sliding-window rate limiter (SR-039), keyed. Pure: the clock is injected.

export interface RateLimiter {
  /** Records one attempt for `key` and returns true, or returns false (and records nothing) when over the limit. */
  tryAcquire(key: string): boolean;
}

export function createRateLimiter(opts: {
  readonly max: number;
  readonly windowMs: number;
  readonly now: () => number;
  /** Keys kept at most (oldest evicted), so a flood of distinct keys cannot grow memory without bound. */
  readonly maxKeys?: number;
}): RateLimiter {
  const hits = new Map<string, number[]>();
  const maxKeys = opts.maxKeys ?? 10_000;
  return {
    tryAcquire(key) {
      const t = opts.now();
      const since = t - opts.windowMs;
      const list = (hits.get(key) ?? []).filter((at) => at > since);
      if (list.length >= opts.max) {
        hits.set(key, list);
        return false;
      }
      list.push(t);
      hits.delete(key);
      hits.set(key, list);
      if (hits.size > maxKeys) {
        const oldest = hits.keys().next();
        if (oldest.done !== true) hits.delete(oldest.value);
      }
      return true;
    },
  };
}
