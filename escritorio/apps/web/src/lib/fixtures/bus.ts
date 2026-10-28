// Typed publish/subscribe for the push channels (`on*` methods of the contract). One listener throwing never stops the
// others (the real preload isolates renderer callbacks the same way).
import type { EscritorioApi, SubscribeMethodName } from '@escritorio/contracts';

export type ChannelPayload<K extends SubscribeMethodName> = EscritorioApi[K] extends (
  listener: (payload: infer P) => void,
) => unknown
  ? P
  : never;

export interface Bus {
  on<K extends SubscribeMethodName>(
    channel: K,
    listener: (payload: ChannelPayload<K>) => void,
  ): () => void;
  emit<K extends SubscribeMethodName>(channel: K, payload: ChannelPayload<K>): void;
  /** Number of listeners of a channel (the live playback only ticks while somebody listens). */
  count(channel: SubscribeMethodName): number;
  /** Calls `callback` whenever the listener count of any channel changes. */
  onCountChange(callback: () => void): () => void;
}

/**
 * @param validate checks a payload against the contract before it reaches the listeners; a payload that fails is dropped
 *   (the adapter reports it), so a contract bug in the adapter never reaches a screen as a malformed value.
 */
export function createBus(
  validate?: (channel: SubscribeMethodName, payload: unknown) => boolean,
): Bus {
  const listeners = new Map<SubscribeMethodName, Set<(payload: never) => void>>();
  const countWatchers = new Set<() => void>();
  const notifyCount = () => {
    for (const watcher of [...countWatchers]) watcher();
  };
  return {
    on(channel, listener) {
      let set = listeners.get(channel);
      if (set === undefined) {
        set = new Set();
        listeners.set(channel, set);
      }
      const entry = listener as (payload: never) => void;
      set.add(entry);
      notifyCount();
      return () => {
        if (set.delete(entry)) notifyCount();
      };
    },
    emit(channel, payload) {
      if (validate && !validate(channel, payload)) return;
      const set = listeners.get(channel);
      if (set === undefined) return;
      for (const listener of [...set]) {
        try {
          (listener as (p: typeof payload) => void)(payload);
        } catch (error) {
          console.error(`fixture bus: a listener of ${channel} threw`, error);
        }
      }
    },
    count: (channel) => listeners.get(channel)?.size ?? 0,
    onCountChange(callback) {
      countWatchers.add(callback);
      return () => {
        countWatchers.delete(callback);
      };
    },
  };
}
