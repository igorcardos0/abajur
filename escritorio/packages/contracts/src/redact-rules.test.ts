import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  RedactRulesFileSchema,
  canonicalJson,
  canonicalizeRedactRules,
  findRegexSubsetViolations,
  namedGroups,
  type RedactRule,
  type RedactRulesFile,
  type RegexSubsetViolation,
} from './redact-rules.ts';

const EXAMPLE_PATH = fileURLToPath(new URL('../redact/rules.v0.example.json', import.meta.url));
const CORPUS = fileURLToPath(
  new URL('../../../docs/seguranca/corpus-segredos.md', import.meta.url),
);
const exampleText = readFileSync(EXAMPLE_PATH, 'utf8');
const raw = JSON.parse(exampleText) as unknown;
const file: RedactRulesFile = RedactRulesFileSchema.parse(raw);

const flags = (ci: boolean): string => `gud${ci ? 'i' : ''}`;

function shannonMillibits(text: string): number {
  const counts = new Map<string, number>();
  // Code points (Rust: `str::chars`), not UTF-16 units.
  const chars = Array.from(text);
  for (const c of chars) counts.set(c, (counts.get(c) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / chars.length;
    h -= p * Math.log2(p);
  }
  return Math.floor(h * 1000);
}

const fullMatch = (patterns: readonly { pattern: string }[], text: string): boolean =>
  patterns.some((e) => new RegExp(e.pattern, 'u').test(text));

/**
 * Reference semantics of ONE rule (docs/contratos/redact-regras.md §6): literal pre-filter, non-overlapping
 * leftmost-first matches, post-filters (entropy, identifier and reference exclusions) on the masked group, and the
 * mask group replaced by `[REDACTED:<marker_type>]`. The full engine (all rules, views, priorities) is O1 work.
 */
function applyRule(rule: RedactRule, input: string): { output: string; masked: string[] } {
  const haystack = rule.case_insensitive ? input.toLowerCase() : input;
  if (!rule.literals.some((l) => haystack.includes(l))) return { output: input, masked: [] };
  const spans: [number, number][] = [];
  for (const m of input.matchAll(new RegExp(rule.pattern, flags(rule.case_insensitive)))) {
    const value = m.groups?.[rule.mask_group];
    const at = m.indices?.groups?.[rule.mask_group];
    if (value === undefined || value === '' || at === undefined) continue;
    if (rule.entropy_filter) {
      if (Array.from(value).length < file.entropy.min_length) continue;
      if (shannonMillibits(value) < file.entropy.min_millibits_per_char) continue;
    }
    if (rule.identifier_exclusions && fullMatch(file.identifier_exclusions, value)) continue;
    if (rule.reference_exclusions && fullMatch(file.reference_exclusions, value)) continue;
    spans.push(at);
  }
  let output = '';
  let last = 0;
  for (const [start, end] of spans) {
    output += `${input.slice(last, start)}${file.marker.prefix}${rule.marker_type}${file.marker.suffix}`;
    last = end;
  }
  output += input.slice(last);
  return { output, masked: spans.map(([s, e]) => input.slice(s, e)) };
}

describe('rules.v0.example.json', () => {
  it('validates in the schema and covers every rule kind', () => {
    expect(RedactRulesFileSchema.safeParse(raw).success).toBe(true);
    expect(new Set(file.rules.map((r) => r.kind))).toEqual(
      new Set([
        'prefix',
        'format',
        'assignment',
        'pem_block',
        'jwt',
        'url_userinfo',
        'header',
        'entropy',
      ]),
    );
    expect(file.rules.length).toBeGreaterThanOrEqual(10);
  });

  const allPatterns = [
    ...file.rules.map((r) => ({ id: `rule:${r.id}`, pattern: r.pattern, ci: r.case_insensitive })),
    ...file.identifier_exclusions.map((e) => ({
      id: `identifier:${e.id}`,
      pattern: e.pattern,
      ci: false,
    })),
    ...file.reference_exclusions.map((e) => ({
      id: `reference:${e.id}`,
      pattern: e.pattern,
      ci: false,
    })),
  ];

  it.each(allPatterns)(
    '$id compiles in JS (flag u) and respects the common subset',
    ({ pattern, ci }) => {
      expect(() => new RegExp(pattern, flags(ci))).not.toThrow();
      expect(findRegexSubsetViolations(pattern)).toEqual([]);
      expect(new RegExp(`^(?:${pattern})$`, `u${ci ? 'i' : ''}`).test('')).toBe(false);
    },
  );

  it.each(file.rules)(
    'rule $id: positive vectors mask exactly the expected text, keep the context',
    (rule) => {
      for (const v of rule.tests.positive) {
        const { output, masked } = applyRule(rule, v.input);
        expect(masked).toEqual(v.masked);
        for (const m of v.masked) expect(output).not.toContain(m);
        for (const p of v.preserved) expect(output).toContain(p);
        expect(output).toContain(`[REDACTED:${rule.marker_type}]`);
        // Idempotent (SR-056): the marker is never matched again.
        expect(applyRule(rule, output).output).toBe(output);
        // The literal pre-filter never drops a positive.
        const hay = rule.case_insensitive ? v.input.toLowerCase() : v.input;
        expect(rule.literals.some((l) => hay.includes(l))).toBe(true);
      }
    },
  );

  it.each(file.rules)('rule $id: negative vectors stay untouched', (rule) => {
    for (const n of rule.tests.negative) expect(applyRule(rule, n).output).toBe(n);
  });

  it.each([...file.identifier_exclusions, ...file.reference_exclusions])(
    'exclusion $id: matches and non-matches',
    (e) => {
      for (const m of e.tests.match) expect(new RegExp(e.pattern, 'u').test(m)).toBe(true);
      for (const n of e.tests.no_match) expect(new RegExp(e.pattern, 'u').test(n)).toBe(false);
    },
  );

  it('declares only named groups that exist and keeps marker types in the closed list', () => {
    for (const r of file.rules) {
      expect(namedGroups(r.pattern)).toContain(r.mask_group);
      expect(file.marker_types).toContain(r.marker_type);
    }
  });

  it('copies no value of the secrets corpus (vectors are synthetic)', () => {
    const md = readFileSync(CORPUS, 'utf8');
    const block =
      /^<!-- corpus:begin -->\r?\n([\s\S]*?)^<!-- corpus:end -->\r?$/m.exec(md)?.[1] ?? '';
    const body = block.slice(block.indexOf('```jsonl') + 8, block.lastIndexOf('```'));
    const leaked = body
      .split(/\r?\n/)
      .filter((l) => l.trim() !== '')
      .flatMap((l) => {
        const c = JSON.parse(l) as { id: string; mascarar: string[] };
        return c.mascarar.filter((s) => exampleText.includes(s)).map(() => c.id);
      });
    expect(leaked).toEqual([]);
  });
});

describe('regex subset checker', () => {
  const forbidden: [string, RegexSubsetViolation][] = [
    ['(?<=key=)[a-z]{1,9}', 'lookaround'],
    ['(?!x)[a-z]{1,9}', 'lookaround'],
    ['(?<a>x)\\k<a>', 'backreference'],
    ['(?<a>x)\\1', 'backreference'],
    ['\\w{1,9}', 'shorthand_class'],
    ['[\\d]{1,9}', 'shorthand_class'],
    ['\\s', 'shorthand_class'],
    ['\\btoken', 'word_boundary'],
    ['\\p{L}{1,4}', 'unicode_property'],
    ['a.b', 'dot'],
    ['[a-z]+', 'unbounded_quantifier'],
    ['x*', 'unbounded_quantifier'],
    ['[a-z]{3,}', 'unbounded_quantifier'],
    ['[a-z]{1,99999}', 'quantifier_too_large'],
    ['(?:[a-z]{1,3}){1,9}', 'nested_quantifier'],
    ['(?:a|ab){1,9}', 'quantified_alternation'],
    ['(?:(?:a|b)c){2,4}', 'quantified_alternation'],
    ['(?i)token', 'inline_flags'],
    ['(abc)', 'unnamed_group'],
    ['(?P<n>abc)', 'python_named_group'],
    ['(?<1bad>abc)', 'invalid_group_name'],
    ['\\/', 'escape_not_allowed'],
    ['\\-', 'escape_not_allowed'],
    ['\\x4', 'escape_not_allowed'],
    ['a{', 'literal_brace'],
    ['a}', 'literal_brace'],
    ['[a[b]]', 'nested_class'],
    ['[a-z&&[^x]]', 'class_set_operation'],
    ['[a--b]', 'class_set_operation'],
    ['[]a]', 'ambiguous_class_bracket'],
    ['[^]', 'empty_class'],
    ['(?:abc', 'unterminated'],
    ['[abc', 'unterminated'],
  ];

  it.each(forbidden)('rejects %s (%s)', (pattern, code) => {
    expect(findRegexSubsetViolations(pattern).map((i) => i.code)).toContain(code);
  });

  const allowed = [
    '(?<lead>^|[^A-Za-z0-9_])(?<secret>ghp_[A-Za-z0-9]{36,255})',
    '(?:[A-Z]{2,10} )?PRIVATE',
    '[\\-a-z]{1,4}',
    '\\x41\\u00e9\\t\\r\\n\\.\\$\\{\\}',
    '[A-Za-z0-9+/=]{4,8}?',
    '^abc$',
  ];
  it.each(allowed)('accepts %s', (pattern) => {
    expect(findRegexSubsetViolations(pattern)).toEqual([]);
    expect(() => new RegExp(pattern, 'u')).not.toThrow();
  });

  it('the schema rejects a rule with a forbidden pattern', () => {
    const bad = structuredClone(raw) as { rules: { pattern: string }[] };
    const first = bad.rules[0];
    if (!first) throw new Error('no rule');
    first.pattern = '(?<secret>\\w+)';
    expect(RedactRulesFileSchema.safeParse(bad).success).toBe(false);
  });
});

describe('canonical form (REDACT_VERSION input)', () => {
  it('sorts keys, has no whitespace and does not depend on the key order of the file', () => {
    const canonical = canonicalizeRedactRules(raw);
    expect(canonical.startsWith('{"catalog_version":"0.1.0","entropy":{')).toBe(true);
    expect(canonical).not.toMatch(/\n/);
    const reverseKeys = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(reverseKeys);
      if (v === null || typeof v !== 'object') return v;
      const entries = Object.entries(v).reverse();
      return Object.fromEntries(entries.map(([k, x]) => [k, reverseKeys(x)]));
    };
    expect(canonicalJson(reverseKeys(raw))).toBe(canonical);
    expect(canonicalizeRedactRules(JSON.parse(canonical))).toBe(canonical);
  });

  it('changes when any rule changes (SR-067)', () => {
    const changed = structuredClone(raw) as { rules: { priority: number }[] };
    const first = changed.rules[0];
    if (!first) throw new Error('no rule');
    first.priority += 1;
    expect(canonicalizeRedactRules(changed)).not.toBe(canonicalizeRedactRules(raw));
  });

  it('serializes like RFC 8785 for strings with control and non-ASCII characters', () => {
    expect(canonicalJson({ b: 'é\u001b\n"\\', a: [1, true, null] })).toBe(
      '{"a":[1,true,null],"b":"é\\u001b\\n\\"\\\\"}',
    );
  });
});
