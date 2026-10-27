/**
 * Deterministic JSON writer whose output is already in Prettier style (printWidth 100, 2 spaces, LF), so the
 * generated `*.expected.json` pass `prettier --check` without running Prettier. Rules: objects always expanded;
 * arrays of strings/booleans/null on one line when they fit, otherwise one item per line; arrays with objects
 * always expanded. Numbers never appear inside arrays in our files (Prettier would "fill" them).
 */
const WIDTH = 100;

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

function isScalar(v: Json): v is string | number | boolean | null {
  return v === null || typeof v !== 'object';
}

function write(value: Json, indent: string, column: number, trailing: number): string {
  if (isScalar(value)) return JSON.stringify(value);
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every(isScalar)) {
      if (value.some((v) => typeof v === 'number'))
        throw new Error('json-format: arrays of numbers are not supported (Prettier fill)');
      const flat = `[${value.map((v) => JSON.stringify(v)).join(', ')}]`;
      if (column + flat.length + trailing <= WIDTH) return flat;
    }
    const items = value.map(
      (v, i) => `${inner}${write(v, inner, inner.length, i < value.length - 1 ? 1 : 0)}`,
    );
    return `[\n${items.join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return '{}';
  const items = entries.map(([k, v], i) => {
    const prefix = `${inner}${JSON.stringify(k)}: `;
    return `${prefix}${write(v, inner, prefix.length, i < entries.length - 1 ? 1 : 0)}`;
  });
  return `{\n${items.join(',\n')}\n${indent}}`;
}

export function formatJson(value: unknown): string {
  return `${write(JSON.parse(JSON.stringify(value)) as Json, '', 0, 0)}\n`;
}
