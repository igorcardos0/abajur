// ReDoS (SR-071): static analysis with recheck 4.5.0 of every regex of rules.json (rules and exclusions) and an
// adversarial test of 1 MiB per rule (prefix repeated, a×N, =×N, %×N, \×N, -----BEGIN ×N, eyJ×N, …) in ≤ 50 ms;
// the full engine on the same inputs stays within the SR-062 worst case (≤ 200 ms).
import { RedactRulesFileSchema } from '@escritorio/contracts';
import { check } from 'recheck';
import { describe, expect, it } from 'vitest';
import { expectWithinBudget } from '../test-utils/budget.ts';
import { RULES_FILE, redactText } from './index.ts';

const file = RedactRulesFileSchema.parse(RULES_FILE);
/**
 * recheck backend. "auto" tries the native binary (not installed on Windows), then `java -jar recheck-jar` (the JAR in
 * node_modules is corrupt: "Invalid or corrupt jarfile") and only then falls back to a 1-worker pool. "pure" runs the
 * same Scala.js checker in-thread: same verdicts, no child process, no JAR error. Read by recheck at call time.
 */
process.env.RECHECK_BACKEND ??= 'pure';
/** recheck's fuzzer is randomized: a fixed seed makes the verdict reproducible (it changed between runs without it). */
/** Three seeds (SEC-017): one seed alone hides or reveals a polynomial case by chance. */
const RECHECK_SEEDS = [20261028, 1, 42] as const;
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
/**
 * Attack strings recheck reported for keyword-window patterns (regression, SR-072 spirit): 1.0.3
 * `entropy_near_keyword` was "3rd degree polynomial" with `'token\x00passwd'.repeat(910) + …`; a 4-word, 8-char
 * candidate was "2nd degree" with `'a\x00senha'.repeat(20702) + …`. They are keyword chains (one attempt every few
 * characters), so they go with the dense inputs.
 */
const RECHECK_ATTACKS = ['token\u0000passwd', 'a\u0000senha'];
/** SR-071 set: the listed patterns, each literal (prefix) repeated, and the prefix followed by a near-token. */
const inputsFor = (literals: readonly string[]): string[] => [
  ...BASE,
  ...literals,
  ...literals.map((l) => `${l}${'A'.repeat(15)} `),
];
const CHAIN_SEPARATORS = ['\u0000', ' ', ': ', ' é '];
const CHAIN_PADS = [7, 9, 10, 12];
/**
 * Keyword chains (the worst case of a "keyword + up to N short words + token" rule): every keyword starts an attempt
 * that walks the following words. Keyword alone, keyword padded to 7/9/10/12 characters and two keywords glued
 * together, each followed by a separator and repeated.
 */
const chainsFor = (literals: readonly string[]): string[] => {
  const out = new Set<string>();
  for (const sep of CHAIN_SEPARATORS) {
    for (const a of literals) {
      out.add(`${a}${sep}`);
      for (const n of CHAIN_PADS)
        if (n > a.length) out.add(`${a}${'x'.repeat(n - a.length)}${sep}`);
      for (const b of literals) if (a.length + b.length <= 12) out.add(`${a}${b}${sep}`);
    }
  }
  return [...out];
};
/**
 * Match-dense inputs (a real match or an attempt every few characters): per-match cost, gated by the SR-062 worst
 * case (≤ 200 ms), not by the 50 ms of SR-071. Keyword chains only for the rules that have a word window.
 */
const denseFor = (literals: readonly string[], kind?: string): string[] => [
  ...literals.map((l) => `${l}=`),
  ...literals.map((l) => `${l}: `),
  ...literals.map((l) => `${l}: "x`),
  ...RECHECK_ATTACKS,
  ...(kind === 'entropy' ? chainsFor(literals) : []),
];

/**
 * Cost of one full scan of `text`: one warm-up scan (regex compilation / JIT tier-up), then `runs` timed scans.
 * `cpu` is the mean CPU time of **this thread** per scan (`process.threadCpuUsage`, Node ≥ 23.9: the process-wide
 * `cpuUsage` also counts GC helper threads and other workers, and read 55 ms CPU for a 35 ms scan). On Windows the
 * counter ticks every 15.6 ms, so one scan alone would read 0/15.6/31.2/46.9 ms; the mean over several scans is
 * finer. `wall` is the best wall time. CPU is the gate: other test files running in parallel inflate the wall clock.
 */
function timeRule(re: RegExp, text: string, runs = 4): { cpu: number; wall: number } {
  let wall = Number.POSITIVE_INFINITY;
  let n = 0;
  const scan = (): void => {
    re.lastIndex = 0;
    for (let m = re.exec(text); m !== null; m = re.exec(text)) n += m.indices ? 1 : 0;
  };
  scan();
  const c = process.threadCpuUsage();
  for (let k = 0; k < runs; k++) {
    const t = performance.now();
    scan();
    wall = Math.min(wall, performance.now() - t);
  }
  const d = process.threadCpuUsage(c);
  expect(n).toBeGreaterThanOrEqual(0);
  return { cpu: (d.user + d.system) / 1000 / runs, wall };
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
  it(`all ${String(patterns.length)} regexes are safe (${String(RECHECK_SEEDS.length)} seeds)`, async () => {
    const results: { id: string; status: string; complexity: string; attack: string }[] = [];
    // Two queues: with the native/Java backend they run in parallel; with "pure" they simply alternate.
    const queue = [...patterns];
    const worker = async (): Promise<void> => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        for (const randomSeed of RECHECK_SEEDS) {
          // QA-104: recheck's fuzzer also stops on WALL-CLOCK limits (`incubationTimeout` 250 ms, `attackTimeout`
          // 1 s, `seedingTimeout` 100 ms by default): on a loaded machine a slow-but-linear run crossed them and became
          // "vulnerable, polynomial" in 2 of 4 suite runs (0 of 18 isolated). With them off, every decision comes from
          // the step limits (`incubationLimit`, `attackLimit`): the same seed gives the same verdict under any load.
          const d = await check(p.pattern, p.flags, {
            timeout: 180_000,
            randomSeed,
            incubationTimeout: null,
            attackTimeout: null,
            seedingTimeout: null,
          });
          results.push({
            id: `${p.id}@${String(randomSeed)}`,
            status: d.status,
            complexity: d.status === 'unknown' ? d.error.kind : d.complexity.type,
            // QA-104: the attack string recheck found, so a real finding can be reproduced (synthetic, no secrets).
            attack:
              d.status === 'vulnerable'
                ? JSON.stringify(d.attack.pattern).slice(0, 300)
                : '',
          });
        }
      }
    };
    await Promise.all(Array.from({ length: 2 }, worker));
    const unsafe = results.filter((r) => r.status !== 'safe');
    process.stdout.write(
      `recheck: ${String(results.length - unsafe.length)}/${String(results.length)} safe${unsafe.length ? `; não seguras: ${unsafe.map((u) => `${u.id} (${u.status}, ${u.complexity}${u.attack ? `, ataque ${u.attack}` : ''})`).join(', ')}` : ''}\n`,
    );
    expect(unsafe).toEqual([]);
  }, 1_500_000); // 3 seeds × 69 regexes with the pure backend: ~7 min on this machine
});

describe('ReDoS — adversarial 1 MiB per rule (≤ 50 ms)', () => {
  const worst: {
    id: string;
    ms: number;
    wall: number;
    input: string;
    dense: number;
    denseWall: number;
    denseInput: string;
  }[] = [];
  /** The 5 costliest dense inputs of each rule, replayed through the full engine below. */
  const denseTop = new Set<string>();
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
      const denseCost = denseFor(rule.literals, rule.kind).map((s) => ({
        s,
        ...timeRule(re, fill(s), 2),
      }));
      denseCost.sort((a, b) => b.cpu - a.cpu);
      for (const d of denseCost.slice(0, 5)) denseTop.add(d.s);
      const top = denseCost[0] ?? { s: '', cpu: 0, wall: 0 };
      const dense = top.cpu;
      worst.push({
        id: rule.id,
        ms: max,
        wall: maxWall,
        input: JSON.stringify(which),
        dense,
        denseWall: top.wall,
        denseInput: JSON.stringify(top.s),
      });
      expectWithinBudget(dense, 200, `${rule.id} denso`);
      expectWithinBudget(max, 50, `${rule.id} ${JSON.stringify(which)}`);
    },
    120_000,
  );

  it('the full engine handles every adversarial input within the worst-case budget (≤ 200 ms)', () => {
    const lits = file.rules.flatMap((r) => r.literals);
    const inputs = [...new Set([...inputsFor(lits), ...denseFor(lits), ...denseTop])];
    let max = 0;
    let which = '';
    for (const s of inputs) {
      const text = fill(s);
      redactText(text.slice(0, 4096)); // warm-up
      const c = process.threadCpuUsage();
      const out = redactText(text, { budgetMs: 10_000 });
      const d = process.threadCpuUsage(c);
      const ms = (d.user + d.system) / 1000;
      expect(out.length).toBeGreaterThan(0);
      if (ms > max) [max, which] = [ms, s];
    }
    const top = [...worst].sort((a, b) => b.ms - a.ms).slice(0, 5);
    const topDense = [...worst].sort((a, b) => b.dense - a.dense).slice(0, 5);
    process.stdout.write(
      `adversarial: ${String(inputs.length)} entradas de 1 MiB no engine completo\n` +
        `pior regra (SR-071): ${top.map((w) => `${w.id} ${w.ms.toFixed(1)} ms CPU / ${w.wall.toFixed(1)} ms parede ${w.input}`).join('; ')}\n` +
        `pior denso: ${topDense.map((w) => `${w.id} ${w.dense.toFixed(1)} ms CPU / ${w.denseWall.toFixed(1)} ms parede ${w.denseInput}`).join('; ')}\n` +
        `pior engine completo: ${max.toFixed(0)} ms CPU ${JSON.stringify(which)}\n`,
    );
    expectWithinBudget(max, 200, `pior engine completo: ${JSON.stringify(which)}`);
  }, 600_000);
});
