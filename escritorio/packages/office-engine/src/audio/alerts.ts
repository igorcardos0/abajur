// Repeat rules of `precisa-de-voce` (sons.md §3.5): while a request stays pending it chimes again every
// `intervalMs`, at most `maxRepeats` times; repeats due within the coalescence window share one chime.
// Time is the engine's injected clock in ms.

interface Pending {
  nextAt: number;
  repeats: number;
}

export class NeedsYouTracker {
  private readonly pending = new Map<string, Pending>();

  private readonly intervalMs: number;
  private readonly maxRepeats: number;
  private readonly coalesceWindowMs: number;

  constructor(intervalMs: number, maxRepeats: number, coalesceWindowMs: number) {
    this.intervalMs = intervalMs;
    this.maxRepeats = maxRepeats;
    this.coalesceWindowMs = coalesceWindowMs;
  }

  /** Starts tracking a request. False when that key is already pending (or exhausted): nothing new to announce. */
  open(key: string, now: number): boolean {
    if (this.pending.has(key)) return false;
    this.pending.set(key, { nextAt: now + this.intervalMs, repeats: 0 });
    return true;
  }

  /** Stops the repeats of one request (answered, agent left the state) or of all of them (no key). */
  close(key?: string): void {
    if (key === undefined) this.pending.clear();
    else this.pending.delete(key);
  }

  has(key: string): boolean {
    return this.pending.has(key);
  }

  /**
   * Repeats that are due. Returns how many requests are served by this chime: every pending request whose repeat
   * falls inside the coalescence window of the first due one is advanced together (one chime for all).
   * 0 means nothing is due. Requests that used all their repeats stay tracked (silent) until closed.
   */
  collectDue(now: number): number {
    let due = false;
    for (const p of this.pending.values()) {
      if (p.repeats < this.maxRepeats && p.nextAt <= now) {
        due = true;
        break;
      }
    }
    if (!due) return 0;
    let served = 0;
    for (const p of this.pending.values()) {
      if (p.repeats < this.maxRepeats && p.nextAt <= now + this.coalesceWindowMs) {
        p.repeats += 1;
        p.nextAt = now + this.intervalMs;
        served += 1;
      }
    }
    return served;
  }
}
