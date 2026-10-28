/**
 * Safe access to records keyed by ids that come from events. `agent_id` and `tool_use_id` accept `__proto__` and
 * `constructor` (pattern `[A-Za-z0-9_-]`), so plain `record[key]` could read `Object.prototype` or call its setter.
 */
export function getOwn<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Defines an own enumerable property (never the `__proto__` setter). Only for records this module created. */
export function setOwn<T>(record: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(record, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/** Copy of `record` with `key` set (own property even for `__proto__`). */
export function withOwn<T>(
  record: Readonly<Record<string, T>>,
  key: string,
  value: T,
): Record<string, T> {
  const next: Record<string, T> = { ...record };
  setOwn(next, key, value);
  return next;
}
