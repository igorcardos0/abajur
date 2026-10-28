// Test-only ControlTransports: a loopback one that runs the real control host in-process (structured clone on every
// hop, like a MessagePort), and a scripted one where the test plays the server. Never imported by production code.
import type { CtlKeyStatus } from '../key/ctl-key.ts';
import { startControlHost } from '../host/control-host.ts';
import type { HostCommand } from '../host/port-protocol.ts';
import type { ControlServiceDeps } from '../service/control-service.ts';
import { createEmitter, type ControlTransport, type TransportEvent } from './transport.ts';

export interface LoopbackTransport extends ControlTransport {
  /** Commands seen by the transport, in order. */
  readonly sent: HostCommand[];
  starts: number;
}

export function createLoopbackTransport(opts: {
  init: unknown;
  deps: Partial<ControlServiceDeps>;
  keyStatus?: CtlKeyStatus | null;
}): LoopbackTransport {
  const emitter = createEmitter<TransportEvent>();
  let hostListener: ((d: unknown) => void) | undefined;
  let alive = false;
  let exitWaiter: (() => void) | undefined;
  const transport: LoopbackTransport = {
    sent: [],
    starts: 0,
    start() {
      if (alive) return;
      transport.starts += 1;
      alive = true;
      emitter.emit({ type: 'starting', attempt: transport.starts });
      emitter.emit({ type: 'setup', keyStatus: opts.keyStatus ?? 'loaded' });
      startControlHost(structuredClone(opts.init), {
        channel: {
          post(m) {
            const copy = structuredClone(m);
            queueMicrotask(() => {
              emitter.emit({ type: 'message', data: copy });
            });
          },
          onMessage(l) {
            hostListener = l;
          },
          onClose() {
            // the loopback never closes on its own
          },
        },
        exit(code) {
          alive = false;
          hostListener = undefined;
          emitter.emit({ type: 'exited', code, willRestart: false });
          exitWaiter?.();
        },
        processHandlers: false,
        serviceOverrides: { deps: opts.deps },
      });
    },
    send(command) {
      if (!alive || hostListener === undefined) return false;
      transport.sent.push(command);
      const copy = structuredClone(command);
      const l = hostListener;
      queueMicrotask(() => {
        l(copy);
      });
      return true;
    },
    subscribe: (listener) => emitter.subscribe(listener),
    shutdown() {
      if (!alive) return Promise.resolve();
      return new Promise<void>((resolve) => {
        exitWaiter = resolve;
        hostListener?.({ type: 'command', id: 0, cmd: 'shutdown', args: {} });
      });
    },
  };
  return transport;
}

export interface ScriptedTransport extends ControlTransport {
  readonly sent: HostCommand[];
  emit(event: TransportEvent): void;
  /** Plays a utility message (goes through the API's validation). */
  reply(data: unknown): void;
  connected: boolean;
  shutdownCalls: number;
}

export function createScriptedTransport(): ScriptedTransport {
  const emitter = createEmitter<TransportEvent>();
  const t: ScriptedTransport = {
    sent: [],
    connected: true,
    shutdownCalls: 0,
    start() {
      // the test drives everything
    },
    send(command) {
      if (!t.connected) return false;
      t.sent.push(command);
      return true;
    },
    subscribe: (listener) => emitter.subscribe(listener),
    shutdown() {
      t.shutdownCalls += 1;
      return Promise.resolve();
    },
    emit: (e) => {
      emitter.emit(e);
    },
    reply: (data) => {
      emitter.emit({ type: 'message', data });
    },
  };
  return t;
}
