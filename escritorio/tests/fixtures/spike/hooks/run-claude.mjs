// Spike runner: launches a nested `claude -p` session in the sandbox with a clean environment.
// Usage: node run-claude.mjs --run <id> [--template <file>] [--vars k=v,...] [--cwd <dir>] -- <claude args...>
// - Removes CLAUDECODE, CLAUDE_* and ANTHROPIC_BASE_URL inherited from the parent session (nested-session guard).
// - Renders the settings template ({{NODE}}, {{HOOKS}}, {{CTL}}, extra --vars) into %LOCALAPPDATA%\Escritorio-spike\run\
//   and passes it with --settings. Never touches ~/.claude.
// - Writes stdout/stderr/timing to hooks/evidencias/<id>.txt with the Windows user name anonymized.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { anonymize } from './anon.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const spikeRoot = resolve(here, '..');
const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const own = sep >= 0 ? argv.slice(0, sep) : argv;
const claudeArgs = sep >= 0 ? argv.slice(sep + 1) : [];
const opt = (name, def) => {
  const i = own.indexOf(name);
  return i >= 0 ? own[i + 1] : def;
};

const run = opt('--run', `run${Date.now()}`);
const template = opt('--template', join(here, 'settings.spike.template.json'));
const cwd = resolve(opt('--cwd', join(spikeRoot, 'sandbox')));
const extraVars = Object.fromEntries(
  (opt('--vars', '') || '')
    .split(',')
    .filter(Boolean)
    .map((kv) => kv.split('=')),
);
const claudeExe =
  process.env.SPIKE_CLAUDE || join(process.env.USERPROFILE, '.local', 'bin', 'claude.exe');
const spikeHome = join(process.env.LOCALAPPDATA, 'Escritorio-spike');
const runDir = join(spikeHome, 'run');
mkdirSync(runDir, { recursive: true });

const fwd = (p) => p.replaceAll('\\', '/');
let settingsPath = null;
if (template !== 'none') {
  let text = readFileSync(template, 'utf8')
    .replaceAll('{{NODE}}', fwd(process.execPath))
    .replaceAll('{{HOOKS}}', fwd(here))
    .replaceAll(
      '{{CTL}}',
      fwd(process.env.SPIKE_CTL_EXE || join(spikeHome, 'bin', 'escritorio-hook-ctl.exe')),
    );
  for (const [k, v] of Object.entries(extraVars)) {
    // "{{#K}}" (quoted in the template so it stays valid JSON) becomes a bare number.
    text = text.replaceAll(`"{{#${k}}}"`, String(Number(v))).replaceAll(`{{${k}}}`, fwd(v));
  }
  JSON.parse(text);
  settingsPath = join(runDir, `${run}.settings.json`);
  writeFileSync(settingsPath, text);
}

const env = { ...process.env };
const removed = [];
for (const k of Object.keys(env)) {
  if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_') || k === 'ANTHROPIC_BASE_URL') {
    removed.push(k);
    delete env[k];
  }
}
env.SPIKE_RUN = run;
// Explicit, documented additions for specific experiments: --setenv K=V,K2=V2
for (const kv of (opt('--setenv', '') || '').split(',').filter(Boolean)) {
  const [k, ...v] = kv.split('=');
  env[k] = v.join('=');
}

const args = [...(settingsPath ? ['--settings', settingsPath] : []), ...claudeArgs];
if (own.includes('--console')) {
  // Interactive TUI in a new console window (needed for Notification events). Not awaited; kill it by run id.
  const q = (a) => (/[\s"]/.test(a) ? `"${a.replaceAll('"', '\\"')}"` : a);
  const line = ['start', '"spike-' + run + '"', '/D', q(cwd), q(claudeExe), ...args.map(q)].join(
    ' ',
  );
  spawn('cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
    cwd,
    env,
    stdio: 'ignore',
    windowsVerbatimArguments: true,
    detached: true,
  }).unref();
  process.stdout.write(`started console session for run ${run}\n`);
  process.exit(0);
}
const t0 = performance.now();
const child = spawn(claudeExe, args, {
  cwd,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let out = '';
let err = '';
child.stdout.on('data', (d) => (out += d));
child.stderr.on('data', (d) => (err += d));
child.on('close', (code) => {
  const ms = Math.round(performance.now() - t0);
  const evDir = join(here, 'evidencias');
  mkdirSync(evDir, { recursive: true });
  const report = [
    `# run: ${run}`,
    `# started: ${new Date(Date.now() - ms).toISOString()}  elapsed_ms: ${ms}  exit: ${code}`,
    `# cwd: ${cwd}`,
    `# cmd: claude ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`,
    `# env removed (${removed.length}): ${removed.sort().join(' ')}`,
    `# env set: SPIKE_RUN ${opt('--setenv', '')}`,
    '## stdout',
    out,
    '## stderr',
    err,
  ].join('\n');
  writeFileSync(join(evDir, `${run}.txt`), anonymize(report));
  process.stdout.write(
    anonymize(
      `exit=${code} elapsed_ms=${ms}\n${out.slice(0, 4000)}\n${err ? 'STDERR: ' + err.slice(0, 2000) : ''}\n`,
    ),
  );
  process.exit(0);
});
