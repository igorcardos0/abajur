// Early IPC registration (O3-CORR-2.2 / QA-212). The renderer starts calling as soon as the window loads, but the
// runtime (database, ingestor, host...) takes seconds to come up and `registerIpc` only runs at its step 7: without
// this gate Electron answers "No handler registered" and the UI shows false banners ("controle fora do ar", "hooks não
// instalados").
//
// `createIpcGate` registers one Electron handler per invoke channel BEFORE the window's `loadURL`. Until the runtime's
// dispatcher arrives (through `gate.ipcMain.handle`, which `registerIpc` calls as if it were Electron's `ipcMain`), a
// call waits for it, with a deadline; the dispatcher then runs it with the original event, so the sender check, the
// input validation and the rate limits apply exactly as for a later call. A call that cannot be served (deadline,
// startup failed, shutdown, too many waiting) gets an honest `HOST_UNAVAILABLE` problem, never "No handler".
// No module state: the gate is an object owned by the caller (runtime-electron.ts), disposed with the runtime.
import { problem, type Result } from '@escritorio/contracts';

import { instanceOf } from './errors.ts';
import type { IpcInvokeEventLike, IpcInvokeListener, IpcMainLike } from './types.ts';

/** How long an early call waits for the runtime (the runtime itself retries the database for longer). */
export const DEFAULT_READY_TIMEOUT_MS = 30_000;
/** Calls allowed to wait at once (a renderer in a loop cannot grow the main's memory). */
export const DEFAULT_MAX_WAITING = 256;

export const NOT_READY_DETAIL = 'O app ainda está iniciando; tente de novo em instantes.';

export interface IpcGateStats {
  readonly served: number;
  readonly waitedAndServed: number;
  readonly unavailable: number;
  readonly timedOut: number;
}

export interface IpcGate {
  /** The `ipcMain` to hand to `registerIpc`: `handle` arms a channel, `removeHandler` disarms it. */
  readonly ipcMain: IpcMainLike;
  /** The runtime will not come (startup failed): waiting and later calls answer `HOST_UNAVAILABLE` at once. */
  fail(): void;
  /** Removes the Electron handlers (end of the shutdown). Idempotent. */
  dispose(): void;
  stats(): IpcGateStats;
}

interface Waiting {
  readonly event: IpcInvokeEventLike;
  readonly args: unknown[];
  readonly resolve: (value: unknown) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export function createIpcGate(options: {
  /** Electron's `ipcMain` (a fake in tests). */
  readonly ipcMain: IpcMainLike;
  /** Every invoke channel of the contract (`ipcChannel(m)` for `INVOKE_METHODS`). */
  readonly channels: readonly string[];
  readonly newId: () => string;
  readonly readyTimeoutMs?: number;
  readonly maxWaiting?: number;
  readonly warn?: (code: string) => void;
}): IpcGate {
  const electron = options.ipcMain;
  const timeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
  const maxWaiting = options.maxWaiting ?? DEFAULT_MAX_WAITING;
  const warn = options.warn ?? (() => undefined);
  const real = new Map<string, IpcInvokeListener>();
  /** Channels whose dispatcher was registered and then removed (shutdown): they no longer wait. */
  const retired = new Set<string>();
  const waiting = new Map<string, Set<Waiting>>();
  const registered: string[] = [];
  let failed = false;
  let disposed = false;
  const stats = { served: 0, waitedAndServed: 0, unavailable: 0, timedOut: 0 };

  function unavailable(): Result<never> {
    stats.unavailable += 1;
    return {
      ok: false,
      error: problem('HOST_UNAVAILABLE', {
        detail: NOT_READY_DETAIL,
        instance: instanceOf(options.newId()),
      }),
    };
  }

  function release(channel: string): void {
    const queue = waiting.get(channel);
    if (queue === undefined) return;
    waiting.delete(channel);
    const listener = real.get(channel);
    for (const w of queue) {
      clearTimeout(w.timer);
      if (listener === undefined) {
        w.resolve(unavailable());
        continue;
      }
      stats.waitedAndServed += 1;
      // The dispatcher never rejects; a throw here would be a bug: answer honestly anyway.
      listener(w.event, ...w.args).then(w.resolve, () => {
        w.resolve(unavailable());
      });
    }
  }

  function waitingCount(): number {
    let n = 0;
    for (const q of waiting.values()) n += q.size;
    return n;
  }

  function early(channel: string): IpcInvokeListener {
    return (event, ...args) => {
      const listener = real.get(channel);
      if (listener !== undefined) {
        stats.served += 1;
        return listener(event, ...args);
      }
      if (failed || disposed || retired.has(channel)) return Promise.resolve(unavailable());
      if (waitingCount() >= maxWaiting) {
        warn('ipc_gate_queue_full');
        return Promise.resolve(unavailable());
      }
      return new Promise<unknown>((resolve) => {
        let queue = waiting.get(channel);
        if (queue === undefined) {
          queue = new Set();
          waiting.set(channel, queue);
        }
        const entry: Waiting = {
          event,
          args,
          resolve,
          timer: setTimeout(() => {
            queue.delete(entry);
            stats.timedOut += 1;
            warn('ipc_ready_timeout');
            resolve(unavailable());
          }, timeoutMs),
        };
        (entry.timer as { unref?: () => void }).unref?.();
        queue.add(entry);
      });
    };
  }

  for (const channel of options.channels) {
    electron.handle(channel, early(channel));
    registered.push(channel);
  }

  const gated: IpcMainLike = {
    handle(channel, listener) {
      if (disposed) throw new Error('ipc gate disposed');
      if (real.has(channel)) throw new Error(`second handler for ${channel}`);
      real.set(channel, listener);
      retired.delete(channel);
      if (!registered.includes(channel)) {
        // Not pre-registered (a channel outside the list): straight to Electron, like before the gate.
        electron.handle(channel, early(channel));
        registered.push(channel);
      }
      release(channel);
    },
    removeHandler(channel) {
      if (real.delete(channel)) retired.add(channel);
      release(channel);
    },
  };

  return {
    ipcMain: gated,
    fail() {
      if (failed) return;
      failed = true;
      for (const channel of [...waiting.keys()]) release(channel);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      real.clear();
      for (const channel of [...waiting.keys()]) release(channel);
      for (const channel of registered.splice(0)) {
        try {
          electron.removeHandler(channel);
        } catch {
          warn('ipc_gate_remove_failed');
        }
      }
    },
    stats() {
      return { ...stats };
    },
  };
}
