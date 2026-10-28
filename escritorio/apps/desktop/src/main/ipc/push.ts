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

import { isRedacted, type RedactedEvent } from '@escritorio/core';

import type { BrowserWindowLike } from './types.ts';

export type PushPayload<K extends SubscribeMethodName> = z.input<
  (typeof IPC_CONTRACT)[K]['payload']
>;

/**
 * Every push except `onEvents` (SR-051, SEC-054): events only go through {@link Pusher.pushEvents}, which requires
 * `RedactedEvent` in the type and checks the core registry at runtime.
 */
export type GenericPushName = Exclude<SubscribeMethodName, 'onEvents'>;

export interface Pusher {
  push<K extends GenericPushName>(name: K, payload: PushPayload<K>): boolean;
  /** Same as `push`, for payloads typed by another module (e.g. the notifier port): validated all the same. */
  pushUntrusted(name: GenericPushName, payload: unknown): boolean;
  /**
   * `onEvents` in pieces of at most 1 000 events; invalid events are dropped one by one.
   * SR-051: only events masked by the main (`RedactedEvent`); a raw `NormalizedEvent` does not compile, and an event
   * that is not in the core registry (`isRedacted`: a cast) is dropped and counted (`push_unredacted:onEvents`).
   */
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

  function pushUntrusted(name: GenericPushName, payload: unknown): boolean {
    // Runtime half of the type above: a caller that casts its way to `onEvents` is refused.
    if ((name as SubscribeMethodName) === 'onEvents') {
      deps.count('push_refused:onEvents');
      return false;
    }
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
      const verified = events.filter((e) => {
        if (isRedacted(e)) return true;
        deps.count('push_unredacted:onEvents');
        return false;
      });
      for (let i = 0; i < verified.length; i += MAX_ARRAY_LENGTH) {
        const chunk = verified.slice(i, i + MAX_ARRAY_LENGTH);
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
