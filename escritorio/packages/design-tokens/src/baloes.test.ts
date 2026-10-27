import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BALOES_JSON, validateBaloes } from '../scripts/lib/baloes-schema.ts';
import {
  type BalloonDictionary,
  type BalloonInput,
  type BalloonOutput,
  createBalloonMapper,
} from '../scripts/lib/balloon-reference.ts';

interface Example {
  id: string;
  input: BalloonInput;
  expected: BalloonOutput;
}

const data = JSON.parse(readFileSync(BALOES_JSON, 'utf8')) as BalloonDictionary & {
  examples: Example[];
  categories: Record<string, unknown>;
  rules: { id: string; category: string; template: string | null; fallbackTemplate?: string }[];
};
const map = createBalloonMapper(data);
/** Controls, bidi and zero-width ranges that must never reach a balloon (code points). */
const FORBIDDEN: readonly (readonly [number, number])[] = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
];

describe('docs/design/ux/baloes.json', () => {
  it('is valid against baloes.schema.json (ajv, JSON Schema 2020-12)', () => {
    const result = validateBaloes(data);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('has at least 40 examples and a fallback for unknown tools and for no tool', () => {
    expect(data.examples.length).toBeGreaterThanOrEqual(40);
    const last = data.rules.at(-1);
    expect(last?.id).toBe('unknown-tool');
    expect(data.rules.some((r) => r.id === 'thinking')).toBe(true);
  });

  it('compiles every regular expression it declares', () => {
    const { extraction } = data;
    for (const pattern of [
      extraction.file.extensionPattern,
      extraction.program.pattern,
      extraction.server.connectorPattern,
      extraction.server.pattern,
      extraction.skill.pattern,
      extraction.tool.pattern,
    ]) {
      expect(() => new RegExp(pattern)).not.toThrow();
    }
  });

  it('keeps every fixed text and every template without placeholder within 28 characters', () => {
    const texts = [
      ...data.rules.flatMap((r) => [r.template, r.fallbackTemplate]),
      ...data.commandClasses.map((c) => c.text),
      data.genericCommand.fallbackTemplate,
    ].filter((t): t is string => typeof t === 'string');
    for (const text of texts) {
      expect(Array.from(text.replace(/\{\w+\}/, '')).length, text).toBeLessThanOrEqual(
        data.maxChars,
      );
      expect(text).not.toContain('...');
    }
  });

  it('uses only declared categories', () => {
    const declared = new Set(Object.keys(data.categories));
    const used = [
      ...data.rules.map((r) => r.category),
      ...data.commandClasses.map((c) => c.category),
      data.genericCommand.category,
    ];
    expect(used.filter((c) => !declared.has(c))).toEqual([]);
  });

  it('badgeLabels match the shared contract (≤ 10 characters, 33 agents)', () => {
    expect(Object.keys(data.badgeLabels)).toHaveLength(33);
    for (const label of Object.values(data.badgeLabels))
      expect(Array.from(label).length).toBeLessThanOrEqual(10);
  });

  it.each(data.examples.map((e) => [e.id, e] as const))(
    'example %s → expected balloon',
    (_id, example) => {
      expect(map(example.input)).toEqual(example.expected);
    },
  );

  it('never leaks argument text, search text or secret markers in any example output', () => {
    for (const example of data.examples) {
      const text = map(example.input).text ?? '';
      expect(Array.from(text).length).toBeLessThanOrEqual(data.maxChars);
      expect(text).not.toMatch(/REDACTED|Bearer|senha|token=|password|--/i);
      const forbidden = Array.from(text).filter((ch) => {
        const cp = ch.codePointAt(0) ?? 0;
        return FORBIDDEN.some(([a, b]) => cp >= a && cp <= b);
      });
      expect(forbidden).toEqual([]);
    }
  });
});
