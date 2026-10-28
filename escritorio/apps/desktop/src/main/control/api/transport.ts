// Abstract link between the main-side ControlApi and the control server process. The Electron implementation forks a
// utilityProcess (electron-transport.ts); the tests use a fake one or a Node child process (integration/).
import type { CtlKeyStatus } from '../key/ctl-key.ts';
import type { HostCommand } from '../host/port-protocol.ts';

export type TransportEvent =
  /** A server process is being started (attempt 1 = first start). */
  | { readonly type: 'starting'; readonly attempt: number }
  /** Setup finished (data dirs, SID, key) — once per transport. */
  | { readonly type: 'setup'; readonly keyStatus: CtlKeyStatus | null }
  /** A raw message from the server (validated by the API, never trusted). */
  | { readonly type: 'message'; readonly data: unknown }
  /** The server process ended. `willRestart` = the transport will start another one. */
  | { readonly type: 'exited'; readonly code: number | null; readonly willRestart: boolean }
  /** The transport gave up (setup failed, entry missing, restart limit): the server stays down. */
  | { readonly type: 'failed'; readonly code: string };

export interface ControlTransport {
  /** Starts the server (asynchronously; progress comes as events). Idempotent. */
  start(): void;
  /** Sends a command to the current server. False when there is none connected. */
  send(command: HostCommand): boolean;
  subscribe(listener: (event: TransportEvent) => void): () => void;
  /** Asks the server to release everything and exit; kills it after `timeoutMs`. No restart afterwards. */
  shutdown(timeoutMs?: number): Promise<void>;
}

/** Minimal listener registry shared by the transports. */
export function createEmitter<E>(): {
  emit(event: E): void;
  subscribe(listener: (event: E) => void): () => void;
} {
  const listeners = new Set<(event: E) => void>();
  return {
    emit(event) {
      for (const listener of [...listeners]) {
        try {
          listener(event);
        } catch {
          // a listener never breaks the transport
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
