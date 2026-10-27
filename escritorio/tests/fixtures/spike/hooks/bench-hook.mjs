// Bench: runs the hook executable N times the way Claude Code does (spawn, write the payload to stdin, close stdin,
// wait for exit) and reports p50/p95/p99/max of the wall time, plus stdout/exit-code invariants.
// node bench-hook.mjs --label <name> --n 300 --payload <file.json> -- <exe> <args...>
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { anonymize } from './anon.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const own = argv.slice(0, sep);
const [exe, ...exeArgs] = argv.slice(sep + 1);
const opt = (n, d) => {
  const i = own.indexOf(n);
  return i >= 0 ? own[i + 1] : d;
};
const label = opt('--label', 'bench');
const n = Number(opt('--n', '300'));
const warm = Number(opt('--warmup', '5'));
const payload = readFileSync(
  opt('--payload', join(here, '..', 'payloads', 'hooks', 'PreToolUse.main-bash.json')),
);

function once() {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const p = spawn(exe, exeArgs, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = 0;
    let err = '';
    p.stdout.on('data', (d) => (out += d.length));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => {
      // With --trace the exe reports its own elapsed time since main() (excludes process creation/teardown).
      const m = err.match(/t=(\d+)ms/);
      const k = err.match(/peak_ws_kb=(\d+)/);
      resolve({
        ms: performance.now() - t0,
        code,
        out,
        inner: m ? Number(m[1]) : null,
        peakKb: k ? Number(k[1]) : null,
        reason: err.split(':')[1]?.trim().split(' ')[0],
      });
    });
    p.stdin.end(payload);
  });
}

const pct = (a, q) => a[Math.min(a.length - 1, Math.ceil(q * a.length) - 1)];
for (let i = 0; i < warm; i++) await once();
const res = [];
for (let i = 0; i < n; i++) res.push(await once());
const ms = res.map((r) => r.ms).sort((a, b) => a - b);
const inner = res
  .map((r) => r.inner)
  .filter((x) => x != null)
  .sort((a, b) => a - b);
const summary = {
  label,
  n,
  exe: anonymize(exe),
  args: exeArgs.map(anonymize).join(' '),
  p50: +pct(ms, 0.5).toFixed(2),
  p95: +pct(ms, 0.95).toFixed(2),
  p99: +pct(ms, 0.99).toFixed(2),
  max: +ms[ms.length - 1].toFixed(2),
  min: +ms[0].toFixed(2),
  inner_p50: inner.length ? pct(inner, 0.5) : null,
  inner_p95: inner.length ? pct(inner, 0.95) : null,
  peak_ws_kb_max: Math.max(0, ...res.map((r) => r.peakKb ?? 0)) || null,
  reasons: [...new Set(res.map((r) => r.reason).filter(Boolean))].join(','),
  nonzero_exit: res.filter((r) => r.code !== 0).length,
  stdout_bytes_total: res.reduce((s, r) => s + r.out, 0),
  ts: new Date().toISOString(),
};
const evDir = join(here, 'evidencias');
mkdirSync(evDir, { recursive: true });
appendFileSync(join(evDir, 'bench-results.jsonl'), JSON.stringify(summary) + '\n');
console.log(JSON.stringify(summary));
