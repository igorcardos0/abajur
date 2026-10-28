// The production catalog (packages/core/redact/rules.json): schema, regex subset, vectors of every rule (reference
// semantics of ONE rule, as `applyRule` in packages/contracts), the full engine on the same vectors, the keyword list
// and the corpus coverage table (SR-057). No value of the corpus is copied into the file.
import { readFileSync } from 'node:fs';
import {
  RedactRulesFileSchema,
  findRegexSubsetViolations,
  namedGroups,
  type RedactRule,
  type RedactRulesFile,
} from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';
import { createRedactor, shannonMillibits } from './engine.ts';
import { RULES_FILE, redactText } from './index.ts';
import { RULES_PATH, loadCorpus } from './test-utils/corpus.ts';

const fileText = readFileSync(RULES_PATH, 'utf8');
const file: RedactRulesFile = RedactRulesFileSchema.parse(RULES_FILE);

const flags = (ci: boolean): string => `gud${ci ? 'i' : ''}`;
const fullMatch = (patterns: readonly { pattern: string }[], text: string): boolean =>
  patterns.some((e) => new RegExp(e.pattern, 'u').test(text));

/** Reference semantics of one rule (same as packages/contracts/src/redact-rules.test.ts `applyRule`). */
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
    output += `${input.slice(last, start)}[REDACTED:${rule.marker_type}]`;
    last = end;
  }
  return { output: output + input.slice(last), masked: spans.map(([s, e]) => input.slice(s, e)) };
}

describe('rules.json 1.0.0 (catálogo de produção)', () => {
  it('validates in the contract schema, catalog_version >= 1.0.0', () => {
    expect(RedactRulesFileSchema.safeParse(JSON.parse(fileText)).success).toBe(true);
    const [major] = file.catalog_version.split('.').map(Number);
    expect(major).toBeGreaterThanOrEqual(1);
    expect(new Set(file.rules.map((r) => r.kind)).size).toBe(8);
  });

  const patterns = [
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
  it.each(patterns)(
    '$id compiles (flag u), is in the common subset and never matches ""',
    ({ pattern, ci }) => {
      expect(() => new RegExp(pattern, flags(ci))).not.toThrow();
      expect(findRegexSubsetViolations(pattern)).toEqual([]);
      expect(new RegExp(`^(?:${pattern})$`, `u${ci ? 'i' : ''}`).test('')).toBe(false);
    },
  );

  it.each(file.rules)(
    'rule $id: positive vectors mask exactly `masked` and keep `preserved`',
    (rule) => {
      for (const v of rule.tests.positive) {
        const { output, masked } = applyRule(rule, v.input);
        expect(masked).toEqual(v.masked);
        for (const m of v.masked) expect(output).not.toContain(m);
        for (const p of v.preserved) expect(output).toContain(p);
        expect(applyRule(rule, output).output).toBe(output);
        const hay = rule.case_insensitive ? v.input.toLowerCase() : v.input;
        expect(rule.literals.some((l) => hay.includes(l))).toBe(true);
        // The full engine (all rules, views) masks the same text too.
        const full = redactText(v.input);
        for (const m of v.masked) expect(full).not.toContain(m);
      }
    },
  );

  it.each(file.rules)('rule $id: negative vectors stay untouched by the rule alone', (rule) => {
    for (const n of rule.tests.negative) expect(applyRule(rule, n).output).toBe(n);
  });

  it.each(file.rules)('rule $id: alone in a redactor, the engine masks its positives', (rule) => {
    const single = createRedactor({ ...file, rules: [rule] });
    for (const v of rule.tests.positive) {
      const out = single.redactText(v.input);
      for (const m of v.masked) expect(out).not.toContain(m);
      for (const p of v.preserved) expect(out).toContain(p);
    }
  });

  it.each([...file.identifier_exclusions, ...file.reference_exclusions])('exclusion $id', (e) => {
    for (const m of e.tests.match) expect(new RegExp(e.pattern, 'u').test(m)).toBe(true);
    for (const n of e.tests.no_match) expect(new RegExp(e.pattern, 'u').test(n)).toBe(false);
  });

  it('declares named groups that exist and marker types of the closed list', () => {
    for (const r of file.rules) {
      expect(namedGroups(r.pattern)).toContain(r.mask_group);
      expect(file.marker_types).toContain(r.marker_type);
    }
    expect(file.marker_types).toEqual(
      expect.arrayContaining(['conhecido', 'nao_localizado', 'falha_redact']),
    );
  });

  it('assignment rules use exactly the keyword list of `keywords.assignment_suffixes` (SR-058)', () => {
    const suffixes = file.keywords.assignment_suffixes;
    for (const r of file.rules.filter((x) => x.id.startsWith('assignment_'))) {
      const alternations = [...r.pattern.matchAll(/\(\?:((?:[a-z_]{3,32}\|)+[a-z_]{3,32})\)/g)].map(
        (m) => m[1] ?? '',
      );
      const words = alternations.flatMap((a) => a.split('|'));
      expect(new Set(words)).toEqual(new Set(suffixes));
      // Every keyword is covered by a literal of the pre-filter.
      for (const w of suffixes) expect(r.literals.some((l) => w.includes(l))).toBe(true);
    }
    // Longest first inside each alternation (deterministic leftmost-first).
    const long = suffixes.slice(0, -2);
    expect([...long].sort((a, b) => b.length - a.length)).toEqual(long);
  });

  it('every limit is <= 1024 outside the PEM body, the JWT payload and the URL signature (Rust NFA cost)', () => {
    const big = new Set([
      'private_key_pem',
      'private_key_pem_truncated',
      'jwt',
      'jwt_long_payload',
      'url_signature',
    ]);
    for (const r of file.rules.filter((x) => !big.has(x.id))) {
      const limits = [...r.pattern.matchAll(/\{\d+,(\d+)\}/g)].map((m) => Number(m[1]));
      expect(Math.max(0, ...limits), r.id).toBeLessThanOrEqual(1024);
    }
  });

  it('covers the minimum catalog of SR-057 (rule × corpus cases)', () => {
    const corpusIds = new Set(loadCorpus().map((c) => c.id));
    const required: Record<string, string[]> = {
      aws_access_key_id: ['P-001'],
      github_token: ['P-006'],
      gitlab_token: ['P-012'],
      anthropic_api_key: ['P-013'],
      anthropic_oauth_token: ['P-017'],
      openai_api_key: ['P-019'],
      stripe_key: ['P-021'],
      stripe_webhook_secret: ['P-025'],
      slack_token: ['P-027'],
      webhook_url: ['P-029'],
      google_api_key: ['P-030'],
      jwt: ['P-032'],
      private_key_pem: ['P-035'],
      npm_token: ['P-079'],
      azure_storage_key: ['P-078'],
      telegram_bot_token: ['P-096'],
      url_userinfo: ['P-043'],
    };
    for (const [id, refs] of Object.entries(required)) {
      const rule = file.rules.find((r) => r.id === id);
      expect(rule, id).toBeDefined();
      for (const ref of refs) expect(rule?.tests.corpus_refs, id).toContain(ref);
    }
    for (const r of file.rules)
      for (const ref of r.tests.corpus_refs)
        expect(corpusIds.has(ref), `${r.id} ${ref}`).toBe(true);
    // SR-057 prefixes with a rule (xapp-, sk-svcacct-, sk-admin-, whsec_, AccountKey=).
    for (const lit of [
      'xapp-',
      'whsec_',
      'AccountKey=',
      'sk-ant-oat',
      'glpat-',
      'npm_',
      'AIza',
      ':AA',
    ]) {
      expect(
        file.rules.some((r) => r.literals.includes(lit)),
        lit,
      ).toBe(true);
    }
    expect(file.rules.find((r) => r.id === 'openai_api_key')?.pattern).toContain('svcacct-|admin-');
  });

  it('copies no value of the secrets corpus', () => {
    const leaked = loadCorpus().flatMap((c) =>
      c.mascarar.filter((s) => fileText.includes(s)).map(() => c.id),
    );
    expect(leaked).toEqual([]);
  });
});
