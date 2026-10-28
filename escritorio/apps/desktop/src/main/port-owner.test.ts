// SEC-037 / SR-080: who owns the dev renderer port. The decision is checked on hand-made process tables; one real case
// per outcome uses the system (PowerShell) with a throwaway server on an ephemeral port.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  ancestorChain,
  assertPortOwner,
  judgePortOwner,
  parseSnapshot,
  PortOwnerError,
  readSnapshot,
  type PortSnapshot,
  type ProcessInfo,
} from '../../scripts/lib/port-owner.ts';

const NEXT_CMD =
  'node.exe C:\\repo\\node_modules\\.pnpm\\next@16\\node_modules\\next\\dist\\bin\\next dev --hostname 127.0.0.1 --port 3417';
const DEV_CMD = 'node.exe scripts/dev.ts';

function proc(pid: number, ppid: number, name: string, commandLine = ''): ProcessInfo {
  return { pid, ppid, name, commandLine };
}

/** powershell > pnpm > node (no-telemetry) > turbo > { pnpm > node dev.ts , pnpm > node next }. */
function pnpmDevTree(): ProcessInfo[] {
  return [
    proc(1, 0, 'explorer.exe'),
    proc(10, 1, 'powershell.exe'),
    proc(20, 10, 'pnpm.exe', 'pnpm dev'),
    proc(21, 20, 'node.exe', 'node scripts/no-telemetry.mjs turbo run dev'),
    proc(22, 21, 'turbo.exe', 'turbo run dev'),
    proc(30, 22, 'pnpm.exe', 'pnpm run dev'),
    proc(31, 30, 'node.exe', DEV_CMD),
    proc(40, 22, 'pnpm.exe', 'pnpm run dev'),
    proc(41, 40, 'node.exe', NEXT_CMD),
  ];
}

const SELF = 31;

function snapshot(listenerPids: number[], extra: ProcessInfo[] = []): PortSnapshot {
  return { listenerPids, processes: [...pnpmDevTree(), ...extra] };
}

describe('judgePortOwner', () => {
  it('accepts the Next.js server started by the same `pnpm dev` tree', () => {
    expect(judgePortOwner(snapshot([41]), SELF)).toMatchObject({ ok: true });
  });

  it('accepts a Next.js server that is a child of the `next dev` launcher (start-server fork)', () => {
    const fork = proc(
      42,
      41,
      'node.exe',
      'node.exe C:\\repo\\node_modules\\next\\dist\\server\\lib\\start-server.js',
    );
    expect(judgePortOwner(snapshot([42], [fork]), SELF).ok).toBe(true);
  });

  it('refuses a fake server from another process tree (another account, WSL, a container)', () => {
    const impostor = proc(900, 1, 'node.exe', NEXT_CMD);
    const verdict = judgePortOwner(snapshot([900], [impostor]), SELF);
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain('pid 900');
    // Same command line, but the common ancestor is explorer.exe, not the pnpm dev tree.
  });

  it('refuses a Next-looking server started by hand from the same terminal', () => {
    const byHand = proc(901, 10, 'node.exe', NEXT_CMD);
    const verdict = judgePortOwner(snapshot([901], [byHand]), SELF);
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain('powershell.exe');
  });

  it('refuses an owner that is not Node, or is Node but not the Next.js server', () => {
    const python = proc(902, 40, 'python.exe', 'python -m http.server 3417');
    expect(judgePortOwner(snapshot([902], [python]), SELF).reason).toContain('not a Node process');
    const plainNode = proc(903, 40, 'node.exe', 'node.exe server.js');
    expect(judgePortOwner(snapshot([903], [plainNode]), SELF).reason).toContain(
      'not running the Next.js server',
    );
  });

  it('refuses when ANY listener on the port is not the Next.js server (a second bind on 0.0.0.0)', () => {
    const extra = proc(904, 1, 'node.exe', NEXT_CMD);
    expect(judgePortOwner(snapshot([41, 904], [extra]), SELF).ok).toBe(false);
  });

  it('refuses when nobody listens, and when the owner is not visible', () => {
    expect(judgePortOwner(snapshot([]), SELF).reason).toContain('nobody listens');
    expect(judgePortOwner(snapshot([777]), SELF).reason).toContain('not visible');
  });

  it('survives a parent loop in the process table', () => {
    const loop = [proc(50, 51, 'node.exe', NEXT_CMD), proc(51, 50, 'node.exe')];
    const byPid = new Map(loop.map((info) => [info.pid, info]));
    expect(ancestorChain(50, byPid)).toEqual([50, 51]);
    expect(
      judgePortOwner({ listenerPids: [50], processes: [...pnpmDevTree(), ...loop] }, SELF).ok,
    ).toBe(false);
  });
});

describe('parseSnapshot', () => {
  it('normalises a single object (PowerShell prints one element without the array)', () => {
    const parsed = parseSnapshot(
      JSON.stringify({
        listeners: { pid: 41 },
        processes: [{ pid: 41, ppid: 40, name: 'node.exe', commandLine: null }],
      }),
    );
    expect(parsed.listenerPids).toEqual([41]);
    expect(parsed.processes).toEqual([{ pid: 41, ppid: 40, name: 'node.exe', commandLine: '' }]);
  });

  it('accepts an empty listener list and rejects a table without processes', () => {
    const ok = parseSnapshot(
      JSON.stringify({
        listeners: [],
        processes: [{ pid: 1, ppid: 0, name: 'a', commandLine: '' }],
      }),
    );
    expect(ok.listenerPids).toEqual([]);
    expect(() => parseSnapshot(JSON.stringify({ listeners: [], processes: [] }))).toThrow();
    expect(() => parseSnapshot('not json')).toThrow();
  });
});

describe('assertPortOwner', () => {
  it('rejects a fake server with "servidor de dev não reconhecido" (dev.ts then exits with 1)', async () => {
    const impostor = proc(900, 1, 'node.exe', NEXT_CMD);
    await expect(
      assertPortOwner(3417, {
        selfPid: SELF,
        snapshot: () => Promise.resolve(snapshot([900], [impostor])),
      }),
    ).rejects.toThrow(PortOwnerError);
    await expect(
      assertPortOwner(3417, {
        selfPid: SELF,
        snapshot: () => Promise.resolve(snapshot([900], [impostor])),
      }),
    ).rejects.toThrow(/servidor de dev não reconhecido na porta 3417/);
  });

  it('resolves for the owner of the `pnpm dev` tree', async () => {
    await expect(
      assertPortOwner(3417, { selfPid: SELF, snapshot: () => Promise.resolve(snapshot([41])) }),
    ).resolves.toBeUndefined();
  });

  it('fails closed when the system cannot be read', async () => {
    await expect(
      assertPortOwner(3417, { snapshot: () => Promise.reject(new Error('powershell missing')) }),
    ).rejects.toThrow(/could not read the port owner \(powershell missing\)/);
  });
});

describe.skipIf(process.platform !== 'win32')('with the real system (Windows)', () => {
  let child: ChildProcess | undefined;
  let dir: string | undefined;

  afterEach(async () => {
    child?.kill();
    child = undefined;
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  /** Starts a throwaway server on an ephemeral port; `scriptPath` decides what its command line looks like. */
  async function listenIn(scriptPath: string): Promise<number> {
    await mkdir(path.dirname(scriptPath), { recursive: true });
    await writeFile(
      scriptPath,
      "const s = require('node:http').createServer((_q, r) => r.end('x')); s.listen(0, '127.0.0.1', () => console.log(s.address().port));",
    );
    child = spawn(process.execPath, [scriptPath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return await new Promise<number>((resolve, reject) => {
      child?.stdout?.once('data', (chunk: Buffer) => {
        resolve(Number(String(chunk).trim()));
      });
      child?.once('error', reject);
      child?.once('exit', () => {
        reject(new Error('server exited'));
      });
    });
  }

  it('finds the listener by PID and refuses a Node server that is not Next.js', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'esc-port-owner-'));
    const port = await listenIn(path.join(dir, 'fake-server.cjs'));
    const real = await readSnapshot(port);
    expect(real.listenerPids).toEqual([child?.pid]);
    await expect(assertPortOwner(port)).rejects.toThrow(/not running the Next\.js server/);
  }, 60_000);

  it('accepts a Next-looking Node server that descends from this process (positive control)', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'esc-port-owner-'));
    // The common ancestor is the test worker itself, a Node process, as `node scripts/no-telemetry.mjs` is in `pnpm dev`.
    const port = await listenIn(path.join(dir, 'node_modules', 'next', 'dist', 'bin', 'next.cjs'));
    await expect(assertPortOwner(port)).resolves.toBeUndefined();
  }, 60_000);

  it('reports nobody when nothing listens', async () => {
    const real = await readSnapshot(1);
    expect(real.listenerPids).toEqual([]);
    await expect(assertPortOwner(1)).rejects.toThrow(/nobody listens/);
  }, 60_000);
});
