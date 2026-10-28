// node oe-measure.mjs : measures the two office-engine tests that timed out under `turbo run test`, isolated and under synthetic CPU load.
// Real tests are run in place (read-only); probes (original vs proposed shape) live in the scratchpad.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';

const S = 'C:/Users/igord/AppData/Local/Temp/claude/C--Users-igord-Desktop-AGENTES/5113c7d8-1c77-4ca6-85c3-79f482003985/scratchpad';
const PKG = 'C:/Users/igord/Desktop/AGENTES/escritorio/packages/office-engine';
const VITEST = `${PKG}/node_modules/vitest/vitest.mjs`;
const OUT = `${S}/oe-out`;
mkdirSync(OUT, { recursive: true });

function runVitest(label, root, files, extra = []) {
  return new Promise((resolve) => {
    const json = `${OUT}/${label}.json`;
    const args = [VITEST, 'run', '--root', root, '--maxWorkers=1', '--reporter=json', `--outputFile.json=${json}`, '--fsModuleCache=false', ...extra, ...files];
    const t0 = performance.now();
    const c = spawn(process.execPath, args, { cwd: root, windowsHide: true, env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } });
    try { os.setPriority(c.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    let err = '';
    c.stderr.on('data', (d) => (err += d));
    c.stdout.on('data', () => {});
    c.on('close', () => {
      const wall = performance.now() - t0;
      let tests = [];
      try {
        const j = JSON.parse(readFileSync(json, 'utf8'));
        tests = j.testResults.flatMap((tr) => tr.assertionResults.map((a) => ({ name: a.title.slice(0, 60), status: a.status, ms: Math.round(a.duration ?? 0) })));
      } catch {}
      resolve({ label, wallMs: Math.round(wall), tests, probeLine: (err.match(/\[probe\][^\n]*/g) ?? []).join(' | ') });
    });
  });
}

function startLoad(n) {
  const procs = [];
  for (let i = 0; i < n; i++) {
    const p = spawn(process.execPath, ['-e', 'for(;;){}'], { windowsHide: true, stdio: 'ignore' });
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    procs.push(p);
  }
  return () => procs.forEach((p) => { try { p.kill(); } catch {} });
}

const results = [];
const real = ['src/index.test.ts', 'src/render/lights.test.ts'];
const probeDir = `${S}/oe-probe`;
const probes = (process.env.OE_ONLY === 'lights') ? ['lights.original.test.ts', 'lights.fixed.test.ts'] : ['lights.original.test.ts', 'lights.fixed.test.ts', 'index.dynamic.test.ts', 'index.static.test.ts'];

for (const mode of ['isolated', 'load']) {
  const stop = mode === 'load' ? startLoad(Number(process.env.OE_LOAD ?? 10)) : () => {};
  for (let i = 1; i <= 3; i++) {
    if (process.env.OE_ONLY !== 'lights') results.push({ mode, rep: i, kind: 'real', ...(await runVitest(`${mode}-real-${i}`, PKG, real, ['--reporter=json'])) });
    for (const p of probes) results.push({ mode, rep: i, kind: p, ...(await runVitest(`${mode}-${p}-${i}`, probeDir, [p])) });
  }
  stop();
}
writeFileSync(`${OUT}/results-${process.env.OE_ONLY ?? 'all'}.json`, JSON.stringify(results, null, 1));
for (const r of results) console.log(`${r.mode.padEnd(8)} #${r.rep} ${r.kind.padEnd(26)} wall=${String(r.wallMs).padStart(6)} ms  ${r.tests.map((t) => `${t.ms}ms ${t.status}`).join(', ')} ${r.probeLine}`);
