// Keystroke bursts of a typing agent (sons.md §3.1): 6–11 keys/s, bursts of 4–18 keys, pauses of 250–900 ms.
// Independent of the animation frames (also with reduced motion). Randomness only from the injected RNG.

import type { Random } from '../internal/contracts.ts';

export const KEY_RATE_MIN = 6;
export const KEY_RATE_MAX = 11;
export const BURST_MIN = 4;
export const BURST_MAX = 18;
export const PAUSE_MIN_MS = 250;
export const PAUSE_MAX_MS = 900;

export class KeyBursts {
  private active = false;
  private remaining = 0;
  /** Time until the next key (ms). */
  private wait = 0;

  /** Stops the generator; the next `advance` starts a new burst. */
  reset(): void {
    this.active = false;
  }

  get running(): boolean {
    return this.active;
  }

  /** Advances by `dtMs`; returns how many keys were pressed in that interval. */
  advance(dtMs: number, random: Random): number {
    if (!this.active) {
      this.active = true;
      this.remaining = burstSize(random);
      // First key within one key interval, so typing starts right away but not in lockstep with others.
      this.wait = random() * keyInterval(random);
    }
    let budget = dtMs;
    let keys = 0;
    while (this.wait <= budget) {
      budget -= this.wait;
      keys++;
      this.remaining--;
      if (this.remaining <= 0) {
        this.remaining = burstSize(random);
        this.wait = PAUSE_MIN_MS + random() * (PAUSE_MAX_MS - PAUSE_MIN_MS);
      } else {
        this.wait = keyInterval(random);
      }
    }
    this.wait -= budget;
    return keys;
  }
}

function keyInterval(random: Random): number {
  return 1000 / (KEY_RATE_MIN + random() * (KEY_RATE_MAX - KEY_RATE_MIN));
}

function burstSize(random: Random): number {
  return (
    BURST_MIN + Math.min(BURST_MAX - BURST_MIN, Math.floor(random() * (BURST_MAX - BURST_MIN + 1)))
  );
}
