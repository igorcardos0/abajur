// Injectable clock (API.md §7): epoch ms; the engine only uses differences and the local minute of the day.

import type { Clock } from '../api.ts';

export const systemClock: Clock = { now: () => Date.now() };

/** Local minute of the day (0–1439) of an epoch time. */
export function minuteOfDay(epochMs: number): number {
  const d = new Date(epochMs);
  return d.getHours() * 60 + d.getMinutes();
}
