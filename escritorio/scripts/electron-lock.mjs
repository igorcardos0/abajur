// One Electron run at a time per user (QA-306).
//
// The control pipe and the single-instance lock of the app are per user, so two Electron runs of the same user (an
// E2E from one agent, a smoke from another) fight for them and distort latency, CPU and fps. This script is a mutex
// around any command that opens the app:
//
//   node scripts/electron-lock.mjs run -- pnpm --filter @escritorio/desktop smoke
//   node scripts/electron-lock.mjs run --wait 600 --owner qa-e2e -- pnpm exec playwright test
//   node scripts/electron-lock.mjs status         # who holds it, and which electron processes are alive (exit 1 if busy)
//
// The lock is a directory (mkdir is atomic) in %LOCALAPPDATA%\Temp, holding owner.json with the pid of this wrapper.
// A lock whose pid is dead is stale and is taken over. Exit code of `run`: the command's own, 75 when the wait ran out.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const LOCK_DIR = path.join(
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp') : tmpdir(),
  'escritorio-electron.lock',
);
export const EXIT_WAIT_TIMEOUT = 75;

/** @param {number} pid */
export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}

/** @param {string} lockDir */
export function readOwner(lockDir) {
  try {
    const owner = JSON.parse(readFileSync(path.join(lockDir, 'owner.json'), 'utf8'));
    return typeof owner?.pid === 'number' ? owner : null;
  } catch {
    return null;
  }
}

/**
 * Tries once. Returns 'acquired', or the owner that holds it.
 * @param {string} lockDir
 * @param {{ pid: number, owner: string, command: string }} me
 * @param {(pid: number) => boolean} [alive]
 * @returns {{ acquired: true } | { acquired: false, holder: any }}
 */
export function tryAcquire(lockDir, me, alive = isAlive) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      mkdirSync(lockDir);
      writeFileSync(
        path.join(lockDir, 'owner.json'),
        JSON.stringify({ ...me, since: new Date().toISOString() }),
      );
      return { acquired: true };
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      const holder = readOwner(lockDir);
      // A lock being created has no owner.json yet: give it one more turn before calling it broken.
      if (holder !== null && alive(holder.pid)) return { acquired: false, holder };
      if (holder === null && attempt === 0) continue;
      rmSync(lockDir, { recursive: true, force: true }); // stale: owner died
    }
  }
  return { acquired: false, holder: readOwner(lockDir) };
}

/** @param {string} lockDir @param {number} pid */
export function release(lockDir, pid) {
  if (readOwner(lockDir)?.pid === pid) rmSync(lockDir, { recursive: true, force: true });
}

/** Electron processes of this machine that are not children of this wrapper. Windows only; [] elsewhere. */
export function listElectronProcesses() {
  if (process.platform !== 'win32') return [];
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_Process -Filter "Name=\'electron.exe\'" | Select-Object -ExpandProperty ProcessId',
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  return (result.stdout ?? '')
    .split(/\r?\n/)
    .map((line) => Number.parseInt(line.trim(), 10))
    .filter((pid) => Number.isInteger(pid));
}

/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @param {string[]} command
 * @param {{ wait: number, owner: string, lockDir?: string }} options
 */
export async function runLocked(command, { wait, owner, lockDir = LOCK_DIR }) {
  const [file, ...args] = command;
  if (file === undefined) throw new Error('no command after --');
  const me = { pid: process.pid, owner, command: command.join(' ') };
  const deadline = Date.now() + wait * 1000;
  let announced = false;
  for (;;) {
    const attempt = tryAcquire(lockDir, me);
    if (attempt.acquired) break;
    if (!announced) {
      console.error(
        `electron-lock: busy, held by "${String(attempt.holder?.owner)}" (pid ${String(attempt.holder?.pid)}) since ${String(attempt.holder?.since)}: ${String(attempt.holder?.command)}`,
      );
      announced = true;
    }
    if (Date.now() >= deadline) return EXIT_WAIT_TIMEOUT;
    await sleep(2000);
  }
  const cleanup = () => {
    release(lockDir, process.pid);
  };
  process.on('exit', cleanup);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      cleanup();
      process.exit(130);
    });
  }
  return await new Promise((resolve) => {
    const child = spawn(file, args, {
      stdio: 'inherit',
      // pnpm and friends are .cmd shims on Windows; a plain node call needs no shell (and no DEP0190 warning).
      shell: process.platform === 'win32' && !/(^|[\\/])node(\.exe)?$/i.test(file),
      windowsHide: true,
    });
    child.on('error', (error) => {
      console.error(`electron-lock: ${error.message}`);
      cleanup();
      resolve(1);
    });
    child.on('close', (code) => {
      cleanup();
      resolve(code ?? 1);
    });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const split = argv.indexOf('--');
  const head = split === -1 ? argv : argv.slice(0, split);
  const command = split === -1 ? [] : argv.slice(split + 1);
  const { values, positionals } = parseArgs({
    args: head,
    allowPositionals: true,
    options: {
      wait: { type: 'string', default: '900' },
      owner: { type: 'string', default: 'unknown' },
    },
  });
  if (positionals[0] === 'status') {
    const holder = readOwner(LOCK_DIR);
    const held = holder !== null && isAlive(holder.pid);
    const electrons = listElectronProcesses();
    console.log(
      held
        ? `electron-lock: HELD by "${String(holder.owner)}" (pid ${String(holder.pid)}) since ${String(holder.since)}: ${String(holder.command)}`
        : 'electron-lock: free',
    );
    console.log(`electron processes alive: ${String(electrons.length)}`);
    return held || electrons.length > 0 ? 1 : 0;
  }
  if (positionals[0] === 'run') {
    return await runLocked(command, { wait: Number(values.wait), owner: values.owner });
  }
  console.error(
    'usage: node scripts/electron-lock.mjs run [--wait s] [--owner name] -- <command> | status',
  );
  return 2;
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exit(await main());
}
