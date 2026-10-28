// Whole office-engine suite (maxWorkers=2, cold module cache) x3 isolated and x3 under synthetic CPU load; reports the two suspect tests.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';

const S = 'C:/Users/igord/AppData/Local/Temp/claude/C--Users-igord-Desktop-AGENTES/5113c7d8-1c77-4ca6-85c3-79f482003985/scratchpad';
const PKG = 'C:/Users/igord/Desktop/AGENTES/escritorio/packages/office-engine';
const OUT = `${S}/oe-out`;

function run(label) {
  return new Promise((resolve) => {
    const json = `${OUT}/suite-${label}.json`;
    const t0 = performance.now();
    const c = spawn(process.execPath, [`${PKG}/node_modules/vitest/vitest.mjs`, 'run', '--root', PKG, '--maxWorkers=2', '--reporter=json', `--outputFile.json=${json}`, '--fsModuleCache=false'], { cwd: PKG, windowsHide: true });
    try { os.setPriority(c.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    c.stdout.on('data', () => {});
    c.stderr.on('data', () => {});
    c.on('close', () => {
      const wall = Math.round(performance.now() - t0);
      const j = JSON.parse(readFileSync(json, 'utf8'));
      const all = j.testResults.flatMap((tr) => tr.assertionResults.map((a) => ({ f: tr.name.split('/').slice(-2).join('/'), t: a.title, ms: Math.round(a.duration ?? 0), s: a.status })));
      const pick = (re) => all.find((a) => re.test(a.t));
      resolve({ label, wall, passed: j.numPassedTests, failed: j.numFailedTests, index: pick(/public entry points/), lights: pick(/baked images equal/) });
    });
  });
}
const load = (n) => {
  const ps = Array.from({ length: n }, () => {
    const p = spawn(process.execPath, ['-e', 'for(;;){}'], { windowsHide: true, stdio: 'ignore' });
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    return p;
  });
  return () => ps.forEach((p) => p.kill());
};
const rows = [];
for (const mode of ['isolated', 'load']) {
  const stop = mode === 'load' ? load(Number(process.env.OE_LOAD ?? 10)) : () => {};
  for (let i = 1; i <= 3; i++) rows.push({ mode, ...(await run(`${mode}-${i}`)) });
  stop();
}
writeFileSync(`${OUT}/suite-results.json`, JSON.stringify(rows, null, 1));
for (const r of rows) console.log(`${r.mode.padEnd(8)} wall=${String(r.wall).padStart(6)} ms  passed=${r.passed} failed=${r.failed}  index.test=${r.index?.ms} ms (${r.index?.s})  lights.test=${r.lights?.ms} ms (${r.lights?.s})`);
