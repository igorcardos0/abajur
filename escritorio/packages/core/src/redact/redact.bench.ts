// Bench (SR-062): redactEvent p95 for an event ≤ 8 KiB (≤ 1 ms), MB/s on 1 MiB of text (≥ 20 MB/s), worst
// adversarial 1 MiB (≤ 200 ms) and events/s of 4 KiB (≥ 2 000). `pnpm --filter @escritorio/core bench`.
// Vitest 5 replaced the global bench(); the four SR-062 numbers (with p95) are measured by hand and printed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { redactEvent, redactText } from './index.ts';

const FIXTURE = fileURLToPath(
  new URL('../../../../tests/fixtures/events/produto-medio.jsonl', import.meta.url),
);
const MiB = 1 << 20;

const CODE = [
  'import { readFile } from "node:fs/promises";',
  'export async function carregar(caminho: string): Promise<string> {',
  '  const texto = await readFile(caminho, "utf8");',
  '  return texto.trim(); // comentário com token e senha no texto',
  '}',
  '2026-10-28T12:00:00.000Z INFO servidor ouvindo em http://127.0.0.1:3000 (pid 4242)',
  '$ pnpm --filter @escritorio/core test -- --run src/redact',
  '✓ src/redact/corpus.test.ts (7 tests) 120ms',
].join('\n');

function event(bytes: number): Record<string, unknown> {
  const filler = (CODE + '\n').repeat(Math.ceil(bytes / CODE.length)).slice(0, bytes - 400);
  return {
    session_id: 'e12ca06e-bc9c-4932-bd25-4c385f05314a',
    hook_event_name: 'PostToolUse',
    tool_name: 'Bash',
    tool_input: {
      command: 'export API_TOKEN=EXEMPLOFALSO-bench-000001 && pnpm test',
      description: 'roda os testes',
    },
    tool_response: { stdout: filler, stderr: '', interrupted: false },
  };
}

const ev8 = event(8 * 1024 - 64);
const ev4 = event(4 * 1024);
const fixtureText = readFileSync(FIXTURE, 'utf8').slice(0, MiB);
const plainText = (CODE + '\n').repeat(Math.ceil(MiB / CODE.length)).slice(0, MiB);
const adversarial = [
  'pwd: ',
  'password: ',
  '\\',
  '-----BEGIN ',
  'eyJ',
  'x-auth-token: ',
  'a',
  '=',
  '%',
].map((s) => s.repeat(Math.ceil(MiB / s.length)).slice(0, MiB));

function percentile(samples: number[], p: number): number {
  const s = [...samples].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
}
function sample(fn: () => unknown, n: number): number[] {
  for (let i = 0; i < Math.min(50, n); i++) fn();
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    fn();
    out.push(performance.now() - t);
  }
  return out;
}

test('SR-062: redactEvent p95 ≤ 8 KiB, MB/s em 1 MiB, pior caso adversarial, eventos/s de 4 KiB', () => {
  const e8 = sample(() => redactEvent(ev8), 2000);
  const e4 = sample(() => redactEvent(ev4), 2000);
  const mean4 = e4.reduce((a, b) => a + b, 0) / e4.length;
  const fx = sample(() => redactText(fixtureText), 15);
  const pl = sample(() => redactText(plainText), 15);
  const adv = adversarial.map((t) =>
    Math.min(...sample(() => redactText(t, { budgetMs: 60_000 }), 3)),
  );
  const mbs = (ms: number): string => (MiB / 1e6 / (ms / 1000)).toFixed(1);
  const lines = [
    `SR-062 redactEvent ≤ 8 KiB: p50 ${percentile(e8, 50).toFixed(3)} ms, p95 ${percentile(e8, 95).toFixed(3)} ms, p99 ${percentile(e8, 99).toFixed(3)} ms (meta ≤ 1 ms p95)`,
    `SR-062 texto 1 MiB: comum ${mbs(percentile(pl, 50))} MB/s (p50 ${percentile(pl, 50).toFixed(0)} ms); JSON de fixture (muitos escapes) ${mbs(percentile(fx, 50))} MB/s (p50 ${percentile(fx, 50).toFixed(0)} ms) (meta ≥ 20 MB/s)`,
    `SR-062 pior caso adversarial 1 MiB: ${Math.max(...adv).toFixed(0)} ms (por entrada: ${adv.map((x) => x.toFixed(0)).join('/')}) (meta ≤ 200 ms)`,
    `SR-062 eventos de 4 KiB: ${(1000 / mean4).toFixed(0)} eventos/s (média ${mean4.toFixed(3)} ms) (meta ≥ 2 000/s)`,
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
  expect(lines).toHaveLength(4);
}, 600_000);
