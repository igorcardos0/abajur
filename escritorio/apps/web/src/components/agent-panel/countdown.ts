// Countdown text of the panel and of the console. Numbers only; the words around them come from `t()`.
const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** "9 min 12 s" (pause counter); below one minute "58 s". Rounds up so the counter never shows 0 s while it still holds. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / SECOND));
  if (total < 60) return `${String(total)} s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes)} min ${String(seconds)} s`;
}

/** "29 min" (validity of a request in the console); "1 h 05 min" above an hour; "menos de 1 min" at the end. */
export function formatExpiry(ms: number): string {
  const left = Math.max(0, ms);
  if (left < MINUTE) return `${String(Math.max(1, Math.ceil(left / SECOND)))} s`;
  const minutes = Math.floor(left / MINUTE);
  if (minutes < 60) return `${String(minutes)} min`;
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60).padStart(2, '0')} min`;
}
