// SEC-053 proof against the packaged binaries (task O4-IN-02.2, item 5). With EnableNodeCliInspectArguments OFF in the
// release build, the Node inspector must never open, whatever --inspect* switch is passed; the SR-086 refusal (or the
// crash) keeps the process from ever listening. The release exe is launched ONLY on the hidden desktop (item 3), so its
// error box and any crash dialog never reach the user. Counter-proof: the TEST build (fuse ON) does open the port with
// --inspect. Evidence is written to docs/infra/evidencias/O4-IN-02-sec053.txt.
//
//   pnpm electron:lock run --owner o4-in-02.2 -- node apps/desktop/scripts/sec053-probe.ts
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { cleanupHelper, runOnHiddenDesktopAsync } from './lib/hidden-desktop.ts';
import { probePort } from './lib/inspect-probe.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const REPO_ROOT = path.resolve(DESKTOP_DIR, '..', '..');
const EVIDENCE = path.join(REPO_ROOT, 'docs', 'infra', 'evidencias', 'O4-IN-02-sec053.txt');
const RELEASE_EXE = path.join(DESKTOP_DIR, 'release', 'release', 'win-unpacked', 'Abajur.exe');
const TEST_EXE = path.join(DESKTOP_DIR, 'release', 'test', 'win-unpacked', 'Abajur Teste.exe');

const lines: string[] = [];
const checks: { name: string; ok: boolean }[] = [];
function say(line: string): void {
  lines.push(line);
  process.stdout.write(`${line}\n`);
}
function check(name: string, ok: boolean, detail = ''): void {
  checks.push({ name, ok });
  say(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  (${detail})`}`);
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** An ephemeral free TCP port (closed again at once; a tiny race is fine for a local probe). */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

/** Full environment for an isolated packaged launch: real system vars, but data folders inside `tmp`. */
function isolatedEnv(tmp: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.toUpperCase().startsWith('ESCRITORIO_')) env[k] = v;
  }
  env.LOCALAPPDATA = path.join(tmp, 'local');
  env.APPDATA = path.join(tmp, 'roaming');
  env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
  env.ESCRITORIO_CLAUDE_SETTINGS_PATH = path.join(tmp, 'claude-settings', 'settings.json');
  for (const dir of ['local', 'roaming', 'claude'])
    mkdirSync(path.join(tmp, dir), { recursive: true });
  return env;
}

async function releaseInspect(switchArg: string): Promise<void> {
  if (!existsSync(RELEASE_EXE)) {
    check(`release exe exists for ${switchArg}`, false, RELEASE_EXE);
    return;
  }
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'esc-sec053-rel-'));
  try {
    const port = await freePort();
    const env = isolatedEnv(tmp);
    // Launch on the hidden desktop; give it 9 s (covers the 5 s probe; the helper kills the tree / error box at the end).
    const run = runOnHiddenDesktopAsync({
      exe: RELEASE_EXE,
      args: [`${switchArg}=${String(port)}`],
      cwd: tmp,
      env,
      timeoutMs: 9000,
    });
    const probe = await probePort({ port, durationMs: 5000, intervalMs: 100 });
    const result = await run.done;
    check(
      `release ${switchArg}=${String(port)}: the port never opened`,
      !probe.everOpen && !probe.inspectorAnswered,
      `attempts ${String(probe.attempts)}, everOpen ${String(probe.everOpen)}, /json/version ${String(probe.inspectorAnswered)}`,
    );
    check(
      `release ${switchArg}: no window reached the user desktop`,
      result.violations.length === 0,
      result.violations.map((v) => `${v.image}/${v.className}`).join(', '),
    );
    say(
      `      release ${switchArg}: launched=${String(result.launched)} exit=${String(result.exitCode)} timedOut=${String(result.timedOut)}`,
    );
    const err = result.stderr
      .trim()
      .split(/\r?\n/)
      .filter((l) => l !== '')
      .slice(-3)
      .join(' | ');
    const out = result.stdout
      .trim()
      .split(/\r?\n/)
      .filter((l) => l !== '')
      .slice(-3)
      .join(' | ');
    say(`      stdout(tail): ${out || '(empty)'}`);
    say(`      stderr(tail): ${err || '(empty)'}`);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

async function testCounterProof(): Promise<void> {
  if (!existsSync(TEST_EXE)) {
    check('test exe exists (counter-proof)', false, TEST_EXE);
    return;
  }
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'esc-sec053-test-'));
  try {
    const port = await freePort();
    const env = isolatedEnv(tmp);
    // The test build honours the hidden window and the temp userData; a normal windowsHide spawn is enough.
    env.ESCRITORIO_TEST_HIDE_WINDOW = '1';
    env.ESCRITORIO_USER_DATA_DIR = path.join(tmp, 'roaming', 'Escritorio');
    mkdirSync(path.join(tmp, 'roaming', 'Escritorio'), { recursive: true });
    let out = '';
    const child = spawn(TEST_EXE, [`--inspect=${String(port)}`], {
      cwd: tmp,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child.stdout.on('data', (c: Buffer) => (out += c.toString('utf8')));
    child.stderr.on('data', (c: Buffer) => (out += c.toString('utf8')));
    let exited: number | null | undefined;
    child.on('exit', (code) => (exited = code));
    const probe = await probePort({ port, durationMs: 6000, intervalMs: 100 });
    check(
      `test --inspect=${String(port)}: the port OPENS (fuse ON, counter-proof)`,
      probe.everOpen,
      `everOpen ${String(probe.everOpen)}, /json/version ${String(probe.inspectorAnswered)}, first at ${String(probe.firstOpenMs)} ms`,
    );
    // Close it.
    try {
      const { killTree } = await import('./lib/cdp.ts');
      killTree(child);
    } catch {
      child.kill();
    }
    const deadline = Date.now() + 10000;
    while (exited === undefined && Date.now() < deadline) await sleep(200);
    say(
      `      test build: exit=${String(exited)}; main log had "[main] test build": ${String(out.includes('[main] test build'))}`,
    );
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

try {
  say(`SEC-053 probe — ${new Date().toISOString()}`);
  say(`release exe: ${path.relative(REPO_ROOT, RELEASE_EXE)}`);
  say(`test exe:    ${path.relative(REPO_ROOT, TEST_EXE)}`);
  say('');
  for (const sw of ['--inspect-brk', '--inspect-brk-node', '--inspect']) {
    await releaseInspect(sw);
    say('');
  }
  await testCounterProof();
} finally {
  cleanupHelper();
}

const failed = checks.filter((c) => !c.ok);
say('');
say(
  `${failed.length === 0 ? 'OK' : 'FAILED'}: ${String(checks.length - failed.length)}/${String(checks.length)} checks`,
);
mkdirSync(path.dirname(EVIDENCE), { recursive: true });
writeFileSync(EVIDENCE, `${lines.join('\n')}\n`, 'utf8');
process.stdout.write(`\nevidence: ${path.relative(REPO_ROOT, EVIDENCE)}\n`);
process.exit(failed.length === 0 ? 0 : 1);
