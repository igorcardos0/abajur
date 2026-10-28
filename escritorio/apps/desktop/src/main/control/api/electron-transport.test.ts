// Electron transport with fake Electron modules (no Electron, no window, no process).
import { describe, expect, it, vi } from 'vitest';

import type { HostInit } from '../host/port-protocol.ts';
import { createElectronTransport, minimalEnv, type ChildLike, type ElectronLike, type PortLike } from './electron-transport.ts';
import { createRestartPolicy } from './restart-policy.ts';
import type { TransportEvent } from './transport.ts';

const init: HostInit = {
  type: 'init',
  v: 1,
  dataDir: 'C:\\Users\\x\\AppData\\Local\\Escritorio',
  pipeName: '\\\\.\\pipe\\escritorio-ctl-S-1-5-21-1-2-3-1001',
  key: new Uint8Array(32).fill(5),
  options: { restrictAcl: true },
};

class FakePort implements PortLike {
  readonly posted: unknown[] = [];
  listener: ((e: { data: unknown }) => void) | undefined;
  started = false;
  closed = false;
  postMessage(m: unknown): void {
    this.posted.push(m);
  }
  on(_event: 'message', l: (e: { data: unknown }) => void): this {
    this.listener = l;
    return this;
  }
  start(): void {
    this.started = true;
  }
  close(): void {
    this.closed = true;
  }
}

class FakeChild implements ChildLike {
  readonly posted: { message: unknown; transfer: PortLike[] | undefined }[] = [];
  exitListener: ((code: number) => void) | undefined;
  killed = false;
  postMessage(message: unknown, transfer?: PortLike[]): void {
    this.posted.push({ message, transfer });
  }
  once(_event: 'exit', l: (code: number) => void): this {
    this.exitListener = l;
    return this;
  }
  kill(): boolean {
    this.killed = true;
    this.exitListener?.(1);
    return true;
  }
  exit(code: number): void {
    this.exitListener?.(code);
  }
}

function setup(over: { policyMax?: number; exists?: boolean } = {}) {
  const children: FakeChild[] = [];
  const ports: FakePort[] = [];
  const forkCalls: { path: string; options: unknown }[] = [];
  let beforeQuit: ((e: { preventDefault(): void }) => void) | undefined;
  const quit = vi.fn();
  const timers: { fn: () => void; ms: number }[] = [];
  const electron: ElectronLike = {
    utilityProcess: {
      fork(modulePath, _args, options) {
        forkCalls.push({ path: modulePath, options });
        const c = new FakeChild();
        children.push(c);
        return c;
      },
    },
    createChannel: () => {
      const port1 = new FakePort();
      const port2 = new FakePort();
      ports.push(port1);
      return { port1, port2 };
    },
    app: {
      on(_event, l) {
        beforeQuit = l;
      },
      quit,
    },
  };
  const transport = createElectronTransport({
    electron,
    entryPath: 'C:\\app\\dist\\main\\control-server.mjs',
    prepare: () => Promise.resolve({ init, keyStatus: 'loaded' }),
    env: { SystemRoot: 'C:\\Windows', LOCALAPPDATA: 'C:\\L', PATH: 'C:\\evil', ANTHROPIC_API_KEY: 'sk-secret', TEMP: '' },
    restartPolicy: createRestartPolicy({ maxRestarts: over.policyMax ?? 5, random: () => 0 }),
    fileExists: () => over.exists ?? true,
    setTimer: (fn, ms) => {
      const t = { fn, ms };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      const i = timers.indexOf(h as { fn: () => void; ms: number });
      if (i >= 0) timers.splice(i, 1);
    },
  });
  const events: TransportEvent[] = [];
  transport.subscribe((e) => events.push(e));
  return { transport, children, ports, forkCalls, events, timers, quit, beforeQuit: () => beforeQuit };
}

async function flush(): Promise<void> {
  await new Promise((r) => setImmediate(r));
}

describe('electron transport', () => {
  it('forks the entry with a minimal environment and posts init with the port', async () => {
    const s = setup();
    s.transport.start();
    await flush();
    expect(s.forkCalls).toHaveLength(1);
    expect(s.forkCalls[0]).toEqual({
      path: 'C:\\app\\dist\\main\\control-server.mjs',
      options: { serviceName: 'escritorio-control', env: { SystemRoot: 'C:\\Windows', LOCALAPPDATA: 'C:\\L' }, stdio: 'ignore' },
    });
    const child = s.children[0];
    expect(child?.posted[0]?.message).toBe(init);
    expect(child?.posted[0]?.transfer).toHaveLength(1);
    expect(s.ports[0]?.started).toBe(true);
    expect(s.events.map((e) => e.type)).toEqual(['starting', 'setup']);
    expect(s.transport.send({ type: 'command', id: 1, cmd: 'snapshot', args: {} })).toBe(true);
    expect(s.ports[0]?.posted).toEqual([{ type: 'command', id: 1, cmd: 'snapshot', args: {} }]);
    expect(s.transport.send({ type: 'command', id: 1, cmd: 'snapshot', args: { x: 1 } } as never)).toBe(false);
    s.ports[0]?.listener?.({ data: { type: 'status', server: 'up' } });
    expect(s.events.at(-1)).toEqual({ type: 'message', data: { type: 'status', server: 'up' } });
  });

  it('restarts with backoff after a crash, up to the limit, then fails', async () => {
    const s = setup({ policyMax: 2 });
    s.transport.start();
    await flush();
    s.children[0]?.exit(1);
    expect(s.events.at(-1)).toEqual({ type: 'exited', code: 1, willRestart: true });
    expect(s.timers).toHaveLength(1);
    s.timers.shift()?.fn();
    await flush();
    expect(s.children).toHaveLength(2);
    s.children[1]?.exit(1);
    s.timers.shift()?.fn();
    await flush();
    expect(s.children).toHaveLength(3);
    s.children[2]?.exit(1);
    expect(s.events.slice(-2)).toEqual([
      { type: 'exited', code: 1, willRestart: false },
      { type: 'failed', code: 'restart_limit' },
    ]);
    expect(s.events.filter((e) => e.type === 'setup')).toHaveLength(1);
  });

  it('does not restart after pipe-in-use or invalid init', async () => {
    const s = setup();
    s.transport.start();
    await flush();
    s.children[0]?.exit(3);
    expect(s.events.at(-1)).toEqual({ type: 'exited', code: 3, willRestart: false });
    expect(s.timers).toHaveLength(0);
  });

  it('fails clearly when the bundled entry is missing', async () => {
    const s = setup({ exists: false });
    s.transport.start();
    await flush();
    expect(s.events.at(-1)).toEqual({ type: 'failed', code: 'control_entry_missing' });
    expect(s.forkCalls).toHaveLength(0);
  });

  it('before-quit delays the quit until the server shut down (≤ 1 s)', async () => {
    const s = setup();
    s.transport.start();
    await flush();
    const preventDefault = vi.fn();
    s.beforeQuit()?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(s.ports[0]?.posted.at(-1)).toEqual({ type: 'command', id: 0, cmd: 'shutdown', args: {} });
    expect(s.quit).not.toHaveBeenCalled();
    s.children[0]?.exit(0);
    await flush();
    expect(s.quit).toHaveBeenCalledOnce();
    // The second before-quit (from app.quit()) is let through.
    const second = vi.fn();
    s.beforeQuit()?.({ preventDefault: second });
    expect(second).not.toHaveBeenCalled();
    expect(s.timers).toHaveLength(0);
  });

  it('kills the server when it does not exit within the shutdown timeout', async () => {
    const s = setup();
    s.transport.start();
    await flush();
    const done = s.transport.shutdown(1_000);
    expect(s.timers.at(-1)?.ms).toBe(1_000);
    s.timers.at(-1)?.fn();
    await done;
    expect(s.children[0]?.killed).toBe(true);
    expect(s.events.at(-1)).toEqual({ type: 'exited', code: 1, willRestart: false });
  });

  it('minimalEnv keeps only the allowlist', () => {
    expect(minimalEnv({ SystemRoot: 'C:\\W', USERNAME: 'u', NODE_OPTIONS: '--inspect', PATH: 'x' })).toEqual({
      SystemRoot: 'C:\\W',
      USERNAME: 'u',
    });
  });
});
