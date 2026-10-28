// Narrowing helper for tests (the lint rules forbid the non-null assertion).
export function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`expected ${what} to exist`);
  return value;
}
