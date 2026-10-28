// node cov-run.mjs <packages/x|apps/x> [extra vitest args...]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';

const REPO = 'C:/Users/igord/Desktop/AGENTES/escritorio';
const SCRATCH = 'C:/Users/igord/AppData/Local/Temp/claude/C--Users-igord-Desktop-AGENTES/5113c7d8-1c77-4ca6-85c3-79f482003985/scratchpad';
const [rel, ...extra] = process.argv.slice(2);
const pkgRoot = `${REPO}/${rel}`;
const name = rel.replace('/', '_');
const out = `${SCRATCH}/cov/out/${name}`;
mkdirSync(out, { recursive: true });
const isCore = rel === 'packages/core';
const args = [
  `${pkgRoot}/node_modules/vitest/vitest.mjs`,
  'run',
  ...(isCore
    ? ['--coverage', '--coverage.reporter=json-summary', `--coverage.reportsDirectory=${out}`]
    : ['--config', `${SCRATCH}/cov/cov.config.mjs`, '--root', pkgRoot]),
  '--maxWorkers=2',
  '--reporter=default',
  ...extra,
];
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', COV_PKG: pkgRoot, COV_OUT: out };
const t0 = Date.now();
const child = spawn(process.execPath, args, { cwd: pkgRoot, env, windowsHide: true });
try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
let buf = '';
child.stdout.on('data', (d) => (buf += d));
child.stderr.on('data', (d) => (buf += d));
child.on('close', (code) => {
  writeFileSync(`${SCRATCH}/cov/out/${name}.log`, buf);
  const clean = buf.replace(/\u001b\[[0-9;]*m/g, '');
  const tail = clean.split('\n').filter((l) => /Test Files|Tests |Duration|Error|FAIL/.test(l)).slice(-8).join('\n');
  console.log(`${rel} exit=${code} wall=${((Date.now() - t0) / 1000).toFixed(1)}s\n${tail}`);
});
