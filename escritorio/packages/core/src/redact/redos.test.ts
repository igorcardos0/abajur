// ReDoS (SR-071): static analysis with recheck 4.5.0 of every regex of rules.json (rules and exclusions) and an
// adversarial test of 1 MiB per rule (prefix repeated, a×N, =×N, %×N, \×N, -----BEGIN ×N, eyJ×N, …) in ≤ 50 ms;
// the full engine on the same inputs stays within the SR-062 worst case (≤ 200 ms).
import { RedactRulesFileSchema } from '@escritorio/contracts';
import { check } from 'recheck';
import { describe, expect, it } from 'vitest';
import { RULES_FILE, redactText } from './index.ts';

const file = RedactRulesFileSchema.parse(RULES_FILE);
/** recheck's fuzzer is randomized: a fixed seed makes the verdict reproducible (it changed between runs without it). */
const RECHECK_SEED = 20261028;
const MiB = 1 << 20;
const fill = (s: string): string => s.repeat(Math.ceil(MiB / s.length)).slice(0, MiB);

const BASE = [
  'a',
  '=',
  '%',
  '\\',
  '-----BEGIN ',
  'eyJ',
  'A',
  '0',
  '-',
  '_',
  ' ',
  '"',
  "'",
  ':',
  '\n',
  '://',
  'eyJa.',
  'a=',
];
/** SR-071 set: the listed patterns, each literal (prefix) repeated, and the prefix followed by a near-token. */
const inputsFor = (literals: readonly string[]): string[] => [
  ...BASE,
  ...literals,
  ...literals.map((l) => `${l}${'A'.repeat(15)} `),
];
/** Match-dense inputs (one real match every few characters): per-match cost, gated by the SR-062 worst case. */
const denseFor = (literals: readonly string[]): string[] => [
  ...literals.map((l) => `${l}=`),
  ...literals.map((l) => `${l}: `),
  ...literals.map((l) => `${l}: "x`),
];

/**
 * CPU time (ms) of one full scan, best of 3 (the first one pays the regex compilation / JIT tier-up). CPU time of
 * this process, not wall time: other test files and recheck's native processes run in parallel and would inflate
 * the wall clock. Wall time is reported too.
 */
function timeRule(re: RegExp, text: string): { cpu: number; wall: number } {
  let cpu = Number.POSITIVE_INFINITY;
  let wall = Number.POSITIVE_INFINITY;
  for (let k = 0; k < 3; k++) {
    const c = process.cpuUsage();
    const t = performance.now();
    let n = 0;
    re.lastIndex = 0;
    for (let m = re.exec(text); m !== null; m = re.exec(text)) n += m.indices ? 1 : 0;
    wall = Math.min(wall, performance.now() - t);
    const d = process.cpuUsage(c);
    cpu = Math.min(cpu, (d.user + d.system) / 1000);
    expect(n).toBeGreaterThanOrEqual(0);
  }
  return { cpu, wall };
}

describe('ReDoS — static analysis (recheck 4.5.0)', () => {
  const patterns = [
    ...file.rules.map((r) => ({
      id: `rule:${r.id}`,
      pattern: r.pattern,
      flags: r.case_insensitive ? 'iu' : 'u',
    })),
    ...[...file.identifier_exclusions, ...file.reference_exclusions].map((e) => ({
      id: `exclusion:${e.id}`,
      pattern: e.pattern,
      flags: 'u',
    })),
  ];
  it(`all ${String(patterns.length)} regexes are safe`, async () => {
    const results: { id: string; status: string; complexity: string }[] = [];
    // Bounded parallelism: recheck spawns a native process per call.
    const queue = [...patterns];
    const worker = async (): Promise<void> => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        const d = await check(p.pattern, p.flags, { timeout: 180_000, randomSeed: RECHECK_SEED });
        results.push({
          id: p.id,
          status: d.status,
          complexity: d.status === 'unknown' ? d.error.kind : d.complexity.type,
        });
      }
    };
    await Promise.all(Array.from({ length: 2 }, worker));
    const unsafe = results.filter((r) => r.status !== 'safe');
    process.stdout.write(
      `recheck: ${String(results.length - unsafe.length)}/${String(results.length)} safe${unsafe.length ? `; não seguras: ${unsafe.map((u) => `${u.id} (${u.status}, ${u.complexity})`).join(', ')}` : ''}\n`,
    );
    expect(unsafe).toEqual([]);
  }, 600_000);
});

describe('ReDoS — adversarial 1 MiB per rule (≤ 50 ms)', () => {
  const worst: { id: string; ms: number; wall: number; dense: number; input: string }[] = [];
  it.each(file.rules)(
    'rule $id',
    (rule) => {
      const re = new RegExp(rule.pattern, `gud${rule.case_insensitive ? 'i' : ''}`);
      let max = 0;
      let maxWall = 0;
      let which = '';
      for (const s of inputsFor(rule.literals)) {
        const { cpu, wall } = timeRule(re, fill(s));
        if (cpu > max) [max, which] = [cpu, s];
        maxWall = Math.max(maxWall, wall);
      }
      let dense = 0;
      for (const s of denseFor(rule.literals)) dense = Math.max(dense, timeRule(re, fill(s)).cpu);
      worst.push({ id: rule.id, ms: max, wall: maxWall, dense, input: JSON.stringify(which) });
      expect(dense, `${rule.id} denso`).toBeLessThanOrEqual(200);
      expect(max, `${rule.id} ${JSON.stringify(which)}`).toBeLessThanOrEqual(50);
    },
    120_000,
  );

  it('the full engine handles every adversarial input within the worst-case budget (≤ 200 ms)', () => {
    const lits = file.rules.flatMap((r) => r.literals);
    const inputs = [...new Set([...inputsFor(lits), ...denseFor(lits)])];
    let max = 0;
    let which = '';
    for (const s of inputs) {
      const text = fill(s);
      redactText(text.slice(0, 4096)); // warm-up
      const c = process.cpuUsage();
      const out = redactText(text, { budgetMs: 10_000 });
      const d = process.cpuUsage(c);
      const ms = (d.user + d.system) / 1000;
      expect(out.length).toBeGreaterThan(0);
      if (ms > max) [max, which] = [ms, s];
    }
    const top = [...worst].sort((a, b) => b.ms - a.ms).slice(0, 5);
    process.stdout.write(
      `adversarial: ${String(inputs.length)} entradas de 1 MiB; pior regra: ${top.map((w) => `${w.id} ${w.ms.toFixed(1)} ms CPU (${w.wall.toFixed(1)} ms parede) ${w.input}, denso ${w.dense.toFixed(0)} ms`).join('; ')}; pior engine completo: ${max.toFixed(0)} ms CPU ${JSON.stringify(which)}\n`,
    );
    expect(max).toBeLessThanOrEqual(200);
  }, 600_000);
});
