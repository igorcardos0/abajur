// Fuzz (SR-070): mutations of the corpus (≥ 200 000 by default; REDACT_FUZZ_RUNS to change), random bytes, lone
// surrogates, strings of 1 to 8 MiB (and 9 MiB → fail closed), objects with cycles, Buffer, BigInt, depth 1 000.
// Criteria: 0 unhandled exceptions, 0 budget overruns on valid input, output always of the expected type or the
// fail-closed form (SR-061). Prints the volume and the time; never prints an input.
import { describe, expect, it } from 'vitest';
import { getRedactStats, redactEvent, redactText, resetRedactStats } from './index.ts';
import { loadCorpus } from './test-utils/corpus.ts';

const RUNS = Math.max(1000, Number(process.env.REDACT_FUZZ_RUNS) || 200_000);
const SEED = 0x5eed2026;

/** mulberry32: small deterministic PRNG (the seed is printed; a failure is reproducible). */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOISE = [
  '​',
  ' ',
  '\u001b[31m',
  '\u001b[0m',
  '\r\n',
  '\\n',
  '\\"',
  '%40',
  '\ud800',
  '\udc00',
  '"',
  "'",
  '=',
  ':',
  ' ',
  '\u0000',
  '😀',
  'ﬁ',
  'K',
];

describe(`fuzz (SR-070): seed ${String(SEED)}`, () => {
  const corpus = loadCorpus().map((c) => c.entrada);

  it(`${String(RUNS)} corpus mutations: never throws, always a string, no budget overrun`, () => {
    const rnd = prng(SEED);
    const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)] as T;
    resetRedactStats();
    const t0 = performance.now();
    let bytes = 0;
    for (let i = 0; i < RUNS; i++) {
      let s = pick(corpus);
      const ops = 1 + Math.floor(rnd() * 4);
      for (let k = 0; k < ops; k++) {
        const at = Math.floor(rnd() * (s.length + 1));
        switch (Math.floor(rnd() * 7)) {
          case 0:
            s = s.slice(0, at) + pick(NOISE) + s.slice(at);
            break;
          case 1:
            s = s.slice(0, at) + s.slice(at + 1 + Math.floor(rnd() * 8));
            break;
          case 2:
            s = s.slice(0, at) + s.slice(Math.max(0, at - 16), at) + s.slice(at);
            break;
          case 3:
            s = s.slice(0, at);
            break;
          case 4:
            s = `${s} ${pick(corpus)}`;
            break;
          case 5:
            s = s.slice(0, at) + String.fromCharCode(Math.floor(rnd() * 0x10000)) + s.slice(at);
            break;
          default:
            s = s.slice(0, at) + JSON.stringify(s.slice(at));
        }
      }
      bytes += s.length;
      const out = redactText(s);
      expect(typeof out).toBe('string');
      if (i % 50 === 0) {
        const ev = redactEvent({ tool_input: { command: s }, arr: [s, 1, null] });
        expect(() => JSON.parse(JSON.stringify(ev)) as unknown).not.toThrow();
      }
    }
    const ms = performance.now() - t0;
    const st = getRedactStats();
    process.stdout.write(
      `fuzz mutações: ${String(RUNS)} entradas (${(bytes / 1e6).toFixed(1)} MB de texto), ${(ms / 1000).toFixed(1)} s; falha fechada: ${JSON.stringify(st.failClosed)}\n`,
    );
    expect(st.failClosed.budget_exceeded).toBe(0);
    expect(st.failClosed.exception).toBe(0);
  }, 1_800_000);

  it('random bytes and lone surrogates', () => {
    const rnd = prng(SEED + 1);
    resetRedactStats();
    for (let i = 0; i < 2000; i++) {
      const n = Math.floor(rnd() * 4096);
      let s = '';
      for (let k = 0; k < n; k++)
        s += String.fromCharCode(Math.floor(rnd() * (rnd() < 0.1 ? 0x10000 : 0x80)));
      expect(typeof redactText(s)).toBe('string');
      expect(typeof redactEvent(s)).toBe('string');
    }
    expect(getRedactStats().failClosed.exception).toBe(0);
  }, 120_000);

  // A time budget is meaningless under V8 coverage instrumentation (vitest.config.ts sets CORE_COVERAGE_RUN).
  it.skipIf(process.env.CORE_COVERAGE_RUN === '1')(
    'strings of 1, 4 and 8 MiB stay within the budget; 9 MiB fails closed',
    () => {
      const rnd = prng(SEED + 2);
      const alphabet = 'abcdefghij klmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789=:/._-"\n';
      const make = (n: number): string => {
        const parts: string[] = [];
        for (let k = 0; k < n; k += 4096) {
          let chunk = '';
          for (let j = 0; j < 4096; j++)
            chunk += alphabet[Math.floor(rnd() * alphabet.length)] ?? 'a';
          parts.push(chunk);
        }
        return parts.join('').slice(0, n);
      };
      resetRedactStats();
      const times: string[] = [];
      for (const mib of [1, 4, 8]) {
        const s = make(mib * 1024 * 1024 - 64);
        const t = performance.now();
        const out = redactText(s);
        times.push(`${String(mib)} MiB ${(performance.now() - t).toFixed(0)} ms`);
        expect(out).not.toBe('[REDACTED:falha_redact]');
      }
      expect(redactText(make(9 * 1024 * 1024))).toBe('[REDACTED:falha_redact]');
      process.stdout.write(`fuzz grandes: ${times.join(', ')}; 9 MiB → falha fechada\n`);
      const st = getRedactStats();
      expect(st.failClosed.budget_exceeded).toBe(0);
      expect(st.failClosed.too_large).toBe(1);
    },
    120_000,
  );

  it('hostile objects: cycles, Buffer, BigInt, depth 1 000, getters that throw, proxies', () => {
    const cyc: Record<string, unknown> = { a: 1 };
    cyc.b = { c: cyc };
    let deep: unknown = 'x';
    for (let i = 0; i < 1000; i++) deep = { d: deep };
    const throwing = Object.defineProperty({}, 'boom', {
      enumerable: true,
      get() {
        throw new Error('getter');
      },
    });
    const proxy = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('proxy');
        },
      },
    );
    const values: unknown[] = [
      cyc,
      deep,
      Buffer.from('token=EXEMPLOFALSO-0000'),
      { big: 12345678901234567890n },
      throwing,
      proxy,
      [undefined, () => 1, Symbol('s')],
      new Map([['k', 'v']]),
      Object.create(null) as unknown,
      Number.NaN,
      undefined,
    ];
    for (const v of values) {
      const out = redactEvent(v);
      expect(() => JSON.parse(JSON.stringify(out ?? null)) as unknown).not.toThrow();
      expect(JSON.stringify(out ?? null)).not.toContain('EXEMPLOFALSO');
    }
  });
});
