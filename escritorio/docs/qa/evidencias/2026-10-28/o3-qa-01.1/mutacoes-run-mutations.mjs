// node run-mutations.mjs <spec.json> <out.json> [id,id,...]
// spec: [{ id, rule, pkg:'packages/contracts', file:'packages/contracts/src/ipc.ts', from, to, filters:[...optional test path filters], note }]
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = 'C:/Users/igord/Desktop/AGENTES/escritorio';
const CFG = path.join(import.meta.dirname, 'mutate.config.mjs');
const [specPath, outPath, only] = process.argv.slice(2);
const spec = JSON.parse(readFileSync(specPath, 'utf8'));
const wanted = only ? new Set(only.split(',')) : null;
const results = existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf8')) : {};

function run(m) {
  return new Promise((resolve) => {
    const pkgRoot = `${REPO}/${m.pkg}`;
    const vitestBin = `${pkgRoot}/node_modules/vitest/vitest.mjs`;
    const args = [vitestBin, 'run', '--config', CFG, '--root', pkgRoot, ...(m.noBail ? [] : ['--bail=1']), '--reporter=default', '--maxWorkers=2', ...(m.noExclude ? [] : ['--exclude', '**/e2e/**', '--exclude', '**/integration/**', '--exclude', '**/*.exe.test.ts', '--exclude', '**/ingest/worker.test.ts', '--exclude', '**/ingest/watchdog.test.ts', '--exclude', '**/perf.test.ts']), ...(m.extraExcludes ?? []).flatMap((e) => ['--exclude', e]), ...(m.filters ?? [])];
    const env = {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: '1',
      MUT_PKG: pkgRoot,
      MUT_FILE: m.file,
      MUT_FROM: m.from,
      MUT_TO: m.to,
    };
    const t0 = Date.now();
    const child = spawn(process.execPath, args, { cwd: pkgRoot, env, windowsHide: true });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => {
      const clean = out.replace(/\u001b\[[0-9;]*m/g, '');
      const applied = /\[mut\] applied/.test(clean);
      const anchorErr = /\[mut\] anchor/.test(clean);
      const fails = [...clean.matchAll(/^\s*(?:FAIL|×)\s+(.+)$/gm)].map((x) => x[1].trim()).slice(0, 6);
      const summary = (clean.match(/Tests\s+.*$/m) ?? [''])[0].trim();
      const files = (clean.match(/Test Files\s+.*$/m) ?? [''])[0].trim();
      resolve({ id: m.id, rule: m.rule, pkg: m.pkg, filters: m.filters ?? [], exit: code, applied, anchorErr, killed: applied && code !== 0 && !anchorErr, fails, summary, files, ms: Date.now() - t0, tail: clean.split('\n').slice(-12).join('\n') });
    });
  });
}

for (const m of spec) {
  if (wanted && !wanted.has(m.id)) continue;
  process.stdout.write(`running ${m.id} (${m.rule}) in ${m.pkg}\n`);
  const r = await run(m);
  results[m.id + (m.variant ? `:${m.variant}` : '')] = r;
  writeFileSync(outPath, JSON.stringify(results, null, 1));
  process.stdout.write(`  -> ${r.killed ? 'KILLED' : r.anchorErr ? 'ANCHOR-ERROR' : 'SURVIVED'} exit=${r.exit} ${r.summary} ${r.ms}ms ${r.fails.join(' | ')}\n`);
}
