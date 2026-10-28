// Scenario 9 (O2-BE-03b.3): cost added by the control server to a hook call, with the REAL exe.
// 300 calls answered `none`, interleaved with 300 "floor" calls (same exe, same stdin, pipe that does not exist:
// process creation + client startup, no server). Added p95 = p95(total) − p95(floor) must be ≤ 10 ms (RNF-01 as
// proposed in controle-pipe.md §8.1). Server internal time = connection accepted → response written (msFrom
// 'connection' of the pipe server log). Run this file alone: parallel test files distort the numbers.
//
// OPT-IN: the benchmark only runs with ESCRITORIO_CTL_BENCH=1 (in the default suite it shows up as skipped, because
// CPU contention from other test files makes the p95 flaky). Official command (from the repo root):
//   ESCRITORIO_CTL_BENCH=1 pnpm --filter @escritorio/desktop exec vitest run src/main/control/integration/latency.test.ts --maxWorkers=1
// PowerShell: $env:ESCRITORIO_CTL_BENCH='1'; pnpm --filter @escritorio/desktop exec vitest run src/main/control/integration/latency.test.ts --maxWorkers=1
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createControlService, type ControlService } from '../service/control-service.ts';
import {
  currentImage,
  ensureHookCtlExe,
  makePreToolUsePayload,
  runHookCtl,
  testSessionId,
  uniqueTestPipeName,
  writeTestKey,
} from '../testing/hook-ctl.ts';

const N = 300;
const WARMUP = 20;

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? Number.NaN;
}

function row(name: string, values: readonly number[]): string {
  const f = (v: number): string => v.toFixed(2).padStart(8);
  return `| ${name.padEnd(30)} | ${f(percentile(values, 50))} | ${f(percentile(values, 95))} | ${f(percentile(values, 99))} |`;
}

let exe = '';
let dir = '';
let svc: ControlService | undefined;

const BENCH = process.env.ESCRITORIO_CTL_BENCH === '1';

beforeAll(async () => {
  if (!BENCH) return;
  exe = await ensureHookCtlExe();
  dir = await mkdtemp(path.join(os.tmpdir(), 'escritorio-ctl-bench-'));
}, 600_000);

afterAll(async () => {
  await svc?.close();
  if (dir !== '') await rm(dir, { recursive: true, force: true });
});

describe.runIf(BENCH)('latency of the control server (real exe)', () => {
  it(`adds ≤ 10 ms at p95 over the process floor (${String(N)} + ${String(N)} calls)`, async () => {
    const { keyFile, key } = await writeTestKey(dir);
    const pipeName = uniqueTestPipeName();
    const absentPipe = uniqueTestPipeName();
    const serverMs: number[] = [];
    svc = await createControlService({
      pipeName,
      key,
      stateDir: path.join(dir, 'control'),
      onEvent: () => undefined,
      restrictAcl: false,
      pipeServerOptions: { msFrom: 'connection' },
      log: (r) => {
        if (r.status === 'none' && typeof r.ms === 'number') serverMs.push(r.ms);
      },
    });
    const sessionId = testSessionId();
    const allow = [currentImage()];
    const payload = JSON.stringify(
      makePreToolUsePayload({ session_id: sessionId, agent_id: 'agent-bench', agent_type: 'bench', tool_name: 'Read' }),
    );
    const run = (pipe: string) =>
      runHookCtl(exe, { pipeName: pipe, keyFile, allow, payload, localAppData: dir, timeoutMs: 30_000 });

    for (let i = 0; i < WARMUP; i++) {
      await run(pipeName);
      await run(absentPipe);
    }
    serverMs.length = 0;

    const total: number[] = [];
    const floor: number[] = [];
    const floorTraces = new Set<string | null>();
    for (let i = 0; i < N; i++) {
      // Alternate which one goes first so drift affects both series equally.
      const order = i % 2 === 0 ? [pipeName, absentPipe] : [absentPipe, pipeName];
      for (const pipe of order) {
        const r = await run(pipe);
        expect(r.stdout).toBe('');
        if (pipe === pipeName) {
          expect(r.trace).toBe('action-none');
          total.push(r.ms);
        } else {
          floorTraces.add(r.trace);
          floor.push(r.ms);
        }
      }
    }
    expect([...floorTraces]).toEqual(['pipe-absent']);
    expect(serverMs.length).toBe(N);

    const added = percentile(total, 95) - percentile(floor, 95);
    const table = [
      '',
      `Latência do controle — ${String(N)} chamadas none + ${String(N)} de piso, exe real (${new Date().toISOString()}, ${os.cpus()[0]?.model ?? 'cpu'}):`,
      '| Série (ms)                     |      p50 |      p95 |      p99 |',
      '|--------------------------------|---------:|---------:|---------:|',
      row('Total (com servidor, none)', total),
      row('Piso (pipe inexistente)', floor),
      row('Servidor (aceite → resposta)', serverMs),
      `| Acréscimo p95 (total − piso)   | ${added.toFixed(2).padStart(8)} |          |          |`,
      `Acréscimo p50: ${(percentile(total, 50) - percentile(floor, 50)).toFixed(2)} ms · p99: ${(percentile(total, 99) - percentile(floor, 99)).toFixed(2)} ms`,
      '',
    ].join('\n');
    process.stdout.write(`${table}\n`);
    await writeFile(
      path.join(os.tmpdir(), `escritorio-ctl-latency-${randomBytes(4).toString('hex')}.md`),
      table,
      'utf8',
    ).catch(() => undefined);
    expect(added).toBeLessThanOrEqual(10);
  }, 600_000);
});
