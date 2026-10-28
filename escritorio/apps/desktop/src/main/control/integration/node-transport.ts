// Test-only ControlTransport over a Node child process running host-child.ts (no Electron). `start()` after an exit
// spawns a new child (manual restart); `kill()` is a hard kill (TerminateProcess on Windows), like a crash.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

import { createEmitter, type ControlTransport, type TransportEvent } from '../api/transport.ts';
import { minimalEnv } from '../api/electron-transport.ts';
import { HostCommandSchema, TRANSPORT_COMMAND_ID, type HostInit } from '../host/port-protocol.ts';

const HOST_CHILD = path.join(import.meta.dirname, 'host-child.ts');

export interface NodeChildTransport extends ControlTransport {
  /** Hard kill of the current child. Resolves when it exited. */
  kill(): Promise<void>;
  /** Everything the children wrote to stderr (checked for secrets). */
  readonly stderr: () => string;
}

export function createNodeChildTransport(opts: { init: HostInit }): NodeChildTransport {
  const emitter = createEmitter<TransportEvent>();
  let child: ChildProcess | undefined;
  let attempt = 0;
  let stderr = '';
  let setupSent = false;
  let exitWaiters: (() => void)[] = [];

  function spawnChild(): void {
    attempt += 1;
    emitter.emit({ type: 'starting', attempt });
    if (!setupSent) {
      setupSent = true;
      emitter.emit({ type: 'setup', keyStatus: 'loaded' });
    }
    const proc = spawn(process.execPath, [HOST_CHILD], {
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      serialization: 'advanced',
      windowsHide: true,
      env: minimalEnv(process.env),
    });
    child = proc;
    proc.stderr?.setEncoding('utf8');
    proc.stderr?.on('data', (d: string) => {
      stderr = (stderr + d).slice(-200_000);
    });
    proc.on('message', (data) => {
      if (child === proc) emitter.emit({ type: 'message', data });
    });
    proc.on('error', () => undefined);
    proc.once('exit', (code) => {
      if (child === proc) child = undefined;
      const waiters = exitWaiters;
      exitWaiters = [];
      for (const w of waiters) w();
      emitter.emit({ type: 'exited', code, willRestart: false });
    });
    proc.send(opts.init);
  }

  function waitExit(proc: ChildProcess): Promise<void> {
    if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
    return new Promise((resolve) => exitWaiters.push(resolve));
  }

  return {
    start() {
      if (child === undefined) spawnChild();
    },
    send(command) {
      if (child?.connected !== true || !HostCommandSchema.safeParse(command).success) return false;
      child.send(command);
      return true;
    },
    subscribe: (listener) => emitter.subscribe(listener),
    async shutdown(timeoutMs = 1_000) {
      const proc = child;
      if (proc === undefined) return;
      const exited = waitExit(proc);
      if (proc.connected) proc.send({ type: 'command', id: TRANSPORT_COMMAND_ID, cmd: 'shutdown', args: {} });
      const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
      await exited;
      clearTimeout(timer);
    },
    async kill() {
      const proc = child;
      if (proc === undefined) return;
      const exited = waitExit(proc);
      proc.kill('SIGKILL');
      await exited;
    },
    stderr: () => stderr,
  };
}
