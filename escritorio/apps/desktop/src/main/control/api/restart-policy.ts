// Restart policy of the control server: at most `maxRestarts` restarts inside a sliding `windowMs`, with exponential
// backoff and jitter between them; beyond that the server stays down. Pure (clock and randomness injected).

export interface RestartPolicy {
  /** Delay before the next restart, or null when the limit was reached (give up). */
  next(): number | null;
}

export function createRestartPolicy(
  opts: {
    readonly maxRestarts?: number;
    readonly windowMs?: number;
    readonly baseDelayMs?: number;
    readonly maxDelayMs?: number;
    readonly now?: () => number;
    readonly random?: () => number;
  } = {},
): RestartPolicy {
  const maxRestarts = opts.maxRestarts ?? 5;
  const windowMs = opts.windowMs ?? 60_000;
  const base = opts.baseDelayMs ?? 250;
  const cap = opts.maxDelayMs ?? 8_000;
  const now = opts.now ?? Date.now;
  const random = opts.random ?? Math.random;
  let restarts: number[] = [];
  return {
    next() {
      const t = now();
      restarts = restarts.filter((at) => at > t - windowMs);
      if (restarts.length >= maxRestarts) return null;
      const exp = Math.min(cap, base * 2 ** restarts.length);
      restarts.push(t);
      // Full jitter on half of the delay: [exp/2, exp].
      return Math.round(exp / 2 + random() * (exp / 2));
    },
  };
}
