// Bench dos hooks nativos: roda cada executável como o Claude Code roda (spawn, payload no stdin, fecha o stdin,
// espera o fim) e mede p50/p95/p99/máx do tempo de parede, mais o tempo interno (`--trace`: t= desde o main()).
//
// node bench/hooks-bench.mjs [--n 300] [--warmup 5] [--bin-dir <pasta com os .exe>] [--no-trace]
//
// Condições (intercaladas a cada rodada, para o ruído da máquina afetar todas igual):
//   floor          escritorio-hook-ctl.exe sem argumentos (sai na hora: piso de criação de processo)
//   observe-real   escritorio-hook.exe observe, payload real (PreToolUse.main-bash.json)
//   observe-rules  escritorio-hook.exe observe, payload com strings que acionam regras (sintéticas, geradas aqui)
//   ctl-up         escritorio-hook-ctl.exe ctl com o servidor de teste de pé (--mode pass)
//   ctl-down       escritorio-hook-ctl.exe ctl sem servidor (pipe ausente)
// Metas do techlead: ctl total − piso ≤ 10 ms no p95; observe ≤ 50 ms p95 absoluto.
// Saída: tabela em stdout e um JSONL em bench/results/ (gitignored). Spool, pipe, chave e LOCALAPPDATA temporários.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, release, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const argv = process.argv.slice(2);
const opt = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d;
};
const N = Number(opt('--n', '300'));
const WARMUP = Number(opt('--warmup', '5'));
const binDir = opt('--bin-dir', join(here, '..', 'native', 'target', 'release'));
const trace = !argv.includes('--no-trace');
const HOOK = join(binDir, 'escritorio-hook.exe');
const CTL = join(binDir, 'escritorio-hook-ctl.exe');
for (const f of [HOOK, CTL]) {
  if (!existsSync(f)) {
    process.stderr.write(`missing ${f}: run cargo build --release in packages/hooks/native\n`);
    process.exit(2);
  }
}

// Anonimização de caminhos nas evidências (usuário → "usuario").
const USER = process.env.USERNAME ?? '';
const anon = (s) => (USER ? String(s).split(USER).join('usuario') : String(s));

const work = mkdtempSync(join(tmpdir(), 'escritorio-bench-'));
const spool = join(work, 'spool');
const keyFile = join(work, 'ctl.key');
const pipe = `\\\\.\\pipe\\escritorio-bench-${process.pid}`;
const absentPipe = `\\\\.\\pipe\\escritorio-bench-absent-${process.pid}`;
const noConfig = join(work, 'absent-config.json');
const childEnv = { ...process.env, LOCALAPPDATA: work };
delete childEnv.CLAUDE_PROJECT_DIR;

const realPayload = readFileSync(
  join(root, 'tests', 'fixtures', 'spike', 'payloads', 'hooks', 'PreToolUse.main-bash.json'),
);
// Strings sintéticas no formato de segredos (geradas em tempo de execução: nada parecido com segredo no código-fonte).
const alnum = (n) =>
  Array.from({ length: n }, (_, i) => 'Ab3Xk9Qz7Lm2Np5Rt8Vw4Yc6'[i % 24]).join('');
const upper = (n) => Array.from({ length: n }, (_, i) => 'QWERTY2345ZXCV67'[i % 16]).join('');
const rulesPayload = (() => {
  const p = JSON.parse(realPayload.toString('utf8'));
  p.tool_input = {
    command: [
      `export GITHUB_TOKEN=${'ghp_'}${alnum(36)}`,
      `aws configure set aws_access_key_id ${'AKIA'}${upper(16)}`,
      `curl -H "Authorization: Bearer ${alnum(40)}" https://example.invalid`,
      `ANTHROPIC_API_KEY=${'sk-ant-'}api03-${alnum(80)}`,
      `postgres://app:${alnum(20)}@db.example.invalid:5432/x`,
    ].join(' && '),
    description: 'bench: payload que aciona regras de redact',
  };
  return Buffer.from(JSON.stringify(p));
})();

function runOnce(exe, args, input) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const p = spawn(exe, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: childEnv,
    });
    let out = 0;
    let err = '';
    p.stdout.on('data', (d) => (out += d.length));
    p.stderr.on('data', (d) => (err += d));
    p.stdin.on('error', () => {
      /* o piso sai sem ler o stdin (EPIPE): ignorado */
    });
    p.on('close', (code) => {
      const ms = performance.now() - t0;
      const t = /t=(\d+)ms/.exec(err);
      const k = /peak_ws_kb=(\d+)/.exec(err);
      const reason = /^[^:]+: (\S+) /.exec(err);
      resolve({
        ms,
        code,
        out,
        inner: t ? Number(t[1]) : null,
        peakKb: k ? Number(k[1]) : null,
        reason: reason ? reason[1] : null,
      });
    });
    p.stdin.end(input);
  });
}

const tr = trace ? ['--trace'] : [];
const conditions = [
  { label: 'floor', exe: CTL, args: [], input: realPayload },
  {
    label: 'observe-real',
    exe: HOOK,
    args: ['observe', '--escritorio-hook=v1', '--config', noConfig, '--spool-dir', spool, ...tr],
    input: realPayload,
  },
  {
    label: 'observe-rules',
    exe: HOOK,
    args: ['observe', '--escritorio-hook=v1', '--config', noConfig, '--spool-dir', spool, ...tr],
    input: rulesPayload,
  },
  {
    label: 'ctl-up',
    exe: CTL,
    args: [
      'ctl',
      '--escritorio-hook=v1',
      '--config',
      noConfig,
      '--pipe',
      pipe,
      '--key-file',
      keyFile,
      '--allow',
      process.execPath,
      ...tr,
    ],
    input: realPayload,
  },
  {
    label: 'ctl-down',
    exe: CTL,
    args: [
      'ctl',
      '--escritorio-hook=v1',
      '--config',
      noConfig,
      '--pipe',
      absentPipe,
      '--key-file',
      keyFile,
      ...tr,
    ],
    input: realPayload,
  },
];

// Servidor de teste (pass) para o ctl-up.
const ready = join(work, 'ready');
const server = spawn(
  process.execPath,
  [
    join(here, '..', 'test-server', 'ctl-test-server.mjs'),
    '--pipe',
    pipe,
    '--key-file',
    keyFile,
    '--mode',
    'pass',
    '--quiet',
    '--ready-file',
    ready,
  ],
  { stdio: 'ignore', windowsHide: true },
);
for (let i = 0; i < 1500 && !existsSync(ready); i++) await new Promise((r) => setTimeout(r, 10));
if (!existsSync(ready)) {
  server.kill();
  process.stderr.write('test server did not start\n');
  process.exit(2);
}

const results = Object.fromEntries(conditions.map((c) => [c.label, []]));
try {
  for (let i = 0; i < WARMUP; i++)
    for (const c of conditions) await runOnce(c.exe, c.args, c.input);
  for (let i = 0; i < N; i++) {
    for (const c of conditions) results[c.label].push(await runOnce(c.exe, c.args, c.input));
  }
} finally {
  server.kill();
}

const pct = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
const ts = new Date().toISOString();
const summaries = conditions.map((c) => {
  const rs = results[c.label];
  const ms = rs.map((r) => r.ms).sort((a, b) => a - b);
  const inner = rs
    .map((r) => r.inner)
    .filter((x) => x != null)
    .sort((a, b) => a - b);
  return {
    label: c.label,
    n: rs.length,
    p50: r2(pct(ms, 0.5)),
    p95: r2(pct(ms, 0.95)),
    p99: r2(pct(ms, 0.99)),
    max: r2(ms.at(-1)),
    min: r2(ms[0]),
    inner_p50: inner.length ? pct(inner, 0.5) : null,
    inner_p95: inner.length ? pct(inner, 0.95) : null,
    peak_ws_kb_max: Math.max(0, ...rs.map((r) => r.peakKb ?? 0)) || null,
    reasons: [...new Set(rs.map((r) => r.reason).filter(Boolean))].join(','),
    nonzero_exit: rs.filter((r) => r.code !== 0).length,
    stdout_bytes_total: rs.reduce((s, r) => s + r.out, 0),
  };
});
const floor = summaries[0];
for (const s of summaries) {
  s.p50_minus_floor = r2(s.p50 - floor.p50);
  s.p95_minus_floor = r2(s.p95 - floor.p95);
}

const machine = {
  os: release(),
  cpu: cpus()[0]?.model ?? '?',
  cores: cpus().length,
  node: process.version,
  bin_dir: anon(binDir),
  trace,
  n: N,
  warmup: WARMUP,
  ts,
};
const rulesBytes = rulesPayload.length;
const outDir = join(here, 'results');
mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `hooks-bench-${ts.replace(/[:.]/g, '-')}.jsonl`);
writeFileSync(
  outFile,
  [JSON.stringify({ machine }), ...summaries.map((s) => JSON.stringify({ ts, ...s }))].join('\n') +
    '\n',
);

const fmt = (x, w = 8) => String(x ?? '—').padStart(w);
const lines = [
  `hooks-bench ${ts}  N=${N} (+${WARMUP} aquecimento)  node ${process.version}  ${machine.cpu} x${machine.cores}`,
  `payload real ${realPayload.length} B; payload com regras ${rulesBytes} B; tempos de parede em ms (spawn + stdin + espera)`,
  '',
  `${'condição'.padEnd(14)}${fmt('p50')}${fmt('p95')}${fmt('p99')}${fmt('máx')}${fmt('p50−piso', 10)}${fmt('p95−piso', 10)}${fmt('int.p95', 9)}${fmt('pico KB', 9)}  ${'saída'.padEnd(7)} motivo`,
  ...summaries.map(
    (s) =>
      `${s.label.padEnd(14)}${fmt(s.p50)}${fmt(s.p95)}${fmt(s.p99)}${fmt(s.max)}${fmt(s.p50_minus_floor, 10)}${fmt(s.p95_minus_floor, 10)}${fmt(s.inner_p95, 9)}${fmt(s.peak_ws_kb_max, 9)}  ${(s.stdout_bytes_total === 0 && s.nonzero_exit === 0 ? 'vazia' : `ERRO(${s.stdout_bytes_total}B,${s.nonzero_exit}x)`).padEnd(7)} ${s.reasons}`,
  ),
  '',
  `metas: ctl-up/ctl-down p95−piso ≤ 10 ms → ${summaries
    .filter((s) => s.label.startsWith('ctl'))
    .map((s) => `${s.label} ${s.p95_minus_floor} ${s.p95_minus_floor <= 10 ? 'OK' : 'ACIMA'}`)
    .join('; ')}`,
  `       observe p95 ≤ 50 ms absoluto → ${summaries
    .filter((s) => s.label.startsWith('observe'))
    .map((s) => `${s.label} ${s.p95} ${s.p95 <= 50 ? 'OK' : 'ACIMA'}`)
    .join('; ')}`,
  `resultado: ${anon(outFile)}`,
];
process.stdout.write(lines.join('\n') + '\n');

rmSync(work, { recursive: true, force: true });
