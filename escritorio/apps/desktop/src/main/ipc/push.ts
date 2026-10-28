// Pushes from the main to the renderer (the `on*` methods of IPC_CONTRACT). Every payload is validated with the
// `payload` schema of its spec and sent ONLY to the webContents of the main window (when it exists and is alive), on
// `ipcChannel(name)`. An invalid payload is dropped and counted (`push_invalid:<name>`), never sent.
import {
  IPC_CONTRACT,
  MAX_ARRAY_LENGTH,
  NormalizedEventSchema,
  ipcChannel,
  type NormalizedEvent,
  type SubscribeMethodName,
} from '@escritorio/contracts';
import type { z } from 'zod';

import type { RedactedEvent } from '@escritorio/core';

import type { BrowserWindowLike } from './types.ts';

export type PushPayload<K extends SubscribeMethodName> = z.input<
  (typeof IPC_CONTRACT)[K]['payload']
>;

export interface Pusher {
  push<K extends SubscribeMethodName>(name: K, payload: PushPayload<K>): boolean;
  /** Same as `push`, for payloads typed by another module (e.g. the notifier port): validated all the same. */
  pushUntrusted(name: SubscribeMethodName, payload: unknown): boolean;
  /** `onEvents` in pieces of at most 1 000 events; invalid events are dropped one by one. */
  /** SR-051: only events masked by the main (`RedactedEvent`); a raw `NormalizedEvent` does not compile. */
  pushEvents(events: readonly RedactedEvent[]): void;
}

export function createPusher(deps: {
  readonly getMainWindow: () => BrowserWindowLike | null;
  readonly count: (code: string) => void;
}): Pusher {
  function send(name: SubscribeMethodName, data: unknown): boolean {
    const window = deps.getMainWindow();
    if (window === null || window.isDestroyed() || window.webContents.isDestroyed()) return false;
    try {
      window.webContents.send(ipcChannel(name), data);
      return true;
    } catch {
      deps.count(`push_failed:${name}`);
      return false;
    }
  }

  function pushUntrusted(name: SubscribeMethodName, payload: unknown): boolean {
    let parsed: { success: true; data: unknown } | { success: false };
    try {
      parsed = IPC_CONTRACT[name].payload.safeParse(payload);
    } catch {
      parsed = { success: false };
    }
    if (!parsed.success) {
      deps.count(`push_invalid:${name}`);
      return false;
    }
    return send(name, parsed.data);
  }

  return {
    push: (name, payload) => pushUntrusted(name, payload),
    pushUntrusted,
    pushEvents(events) {
      for (let i = 0; i < events.length; i += MAX_ARRAY_LENGTH) {
        const chunk = events.slice(i, i + MAX_ARRAY_LENGTH);
        const whole = IPC_CONTRACT.onEvents.payload.safeParse({ events: chunk });
        if (whole.success) {
          send('onEvents', whole.data);
          continue;
        }
        const valid: NormalizedEvent[] = [];
        for (const e of chunk) {
          const one = NormalizedEventSchema.safeParse(e);
          if (one.success) valid.push(one.data);
          else deps.count('push_invalid:onEvents');
        }
        if (valid.length > 0) send('onEvents', { events: valid });
      }
    },
  };
}
