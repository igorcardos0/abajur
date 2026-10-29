// Streaming input of a hosted session (spike g4): an AsyncIterable of `SDKUserMessage` the SDK pulls from. The SDK
// reads it eagerly and writes each message to the Claude Code stdin at once (sdk.mjs `streamInput`), so a message
// leaves this queue as soon as the SDK is ready for it; the CLI keeps its own queue after that, which only
// `interrupt({ cancelQueued: true })` can empty (SR-096).
//
// Status of a `send` (MessageStatusPayload; the contract has no `sent`/`cancelled` states):
//   queued    accepted by the host, waiting for the SDK to pull it
//   delivered handed to the SDK (written to the CLI)
//   failed    reason `cancelled` (dropped by stop/interrupt, or cancelled by the CLI) or `session_ended`
// The SDK message `uuid` is the `messageId`, so the CLI's `command_lifecycle` frames and interrupt receipts name
// our own ids. The initial prompt gets a fresh uuid and has no status (it is not a `send`).
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { MessageStatusPayloadSchema } from '@escritorio/contracts';
import type { z } from 'zod';

export type MessageStatusPayload = z.output<typeof MessageStatusPayloadSchema>;
type FailureReason = NonNullable<MessageStatusPayload['reason']>;

export interface InputQueueDeps {
  readonly now: () => number;
  /** UUID for messages without a `messageId` (the initial prompt). */
  readonly uuid: () => string;
  readonly onStatus: (status: MessageStatusPayload) => void;
  /**
   * USO-04: a message was handed to the SDK (the initial prompt included): the host records it as a `prompt` event.
   * Called once per message, in order, right before the SDK gets it; a throwing listener is ignored.
   */
  readonly onDeliver?: (message: InputMessage) => void;
}

export interface InputMessage {
  /** UUIDv7 of a `send` (status is reported for it); absent for the initial prompt. */
  readonly messageId?: string;
  readonly text: string;
}

export interface InputQueue extends AsyncIterable<SDKUserMessage> {
  /** Enqueues a message; `closed` once {@link end} was called. Order is preserved. */
  push(message: InputMessage): 'queued' | 'closed';
  /** Drops what the SDK has not pulled yet (`failed`/`cancelled`); returns how many `send` messages it dropped. */
  cancelPending(): number;
  /** The CLI cancelled a message it had already received (interrupt receipt or lifecycle frame). */
  markCancelled(uuid: string): boolean;
  /** No more input: the iterator finishes once the local queue is empty. */
  end(): void;
  /** The session is over: whatever was not pulled fails with `session_ended`. */
  failPending(): number;
  /** Messages waiting for the SDK. */
  readonly size: number;
  readonly ended: boolean;
}

interface Item {
  readonly uuid: string;
  readonly messageId: string | undefined;
  readonly text: string;
}

type Tracked = 'queued' | 'delivered' | 'failed';

/** `send` messages remembered for late cancellation (FIFO). */
const MAX_TRACKED = 1_000;

export function createInputQueue(deps: InputQueueDeps): InputQueue {
  const items: Item[] = [];
  const tracked = new Map<string, Tracked>();
  let ended = false;
  let wake: (() => void) | undefined;

  const status = (messageId: string, state: Tracked, reason?: FailureReason): void => {
    tracked.delete(messageId);
    tracked.set(messageId, state);
    while (tracked.size > MAX_TRACKED) {
      const oldest = tracked.keys().next();
      if (oldest.done === true) break;
      tracked.delete(oldest.value);
    }
    const payload: MessageStatusPayload = {
      messageId,
      status: state,
      updatedAt: new Date(deps.now()).toISOString(),
    };
    if (reason !== undefined) payload.reason = reason;
    try {
      deps.onStatus(payload);
    } catch {
      // A failing listener must not break the input stream.
    }
  };

  const signal = (): void => {
    const w = wake;
    wake = undefined;
    w?.();
  };

  const drop = (reason: FailureReason): number => {
    const dropped = items.splice(0);
    let count = 0;
    for (const item of dropped) {
      if (item.messageId === undefined) continue;
      count += 1;
      status(item.messageId, 'failed', reason);
    }
    return count;
  };

  const toSdk = (item: Item): SDKUserMessage => ({
    type: 'user',
    message: { role: 'user', content: item.text },
    parent_tool_use_id: null,
    uuid: item.uuid as SDKUserMessage['uuid'] & string,
  });

  const iterator: AsyncIterator<SDKUserMessage> = {
    next: async () => {
      for (;;) {
        const item = items.shift();
        if (item !== undefined) {
          if (item.messageId !== undefined) status(item.messageId, 'delivered');
          try {
            deps.onDeliver?.(
              item.messageId === undefined
                ? { text: item.text }
                : { messageId: item.messageId, text: item.text },
            );
          } catch {
            // The prompt event is best effort; the message itself always goes.
          }
          return { done: false, value: toSdk(item) };
        }
        if (ended) return { done: true, value: undefined };
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
    return: () => {
      // The consumer gave up (query closed): nothing left here will ever be delivered.
      ended = true;
      drop('session_ended');
      signal();
      return Promise.resolve({ done: true, value: undefined });
    },
  };

  return {
    push(message) {
      if (ended) return 'closed';
      const uuid = message.messageId ?? deps.uuid();
      items.push({ uuid, messageId: message.messageId, text: message.text });
      if (message.messageId !== undefined) status(message.messageId, 'queued');
      signal();
      return 'queued';
    },
    cancelPending: () => drop('cancelled'),
    markCancelled(uuid) {
      if (tracked.get(uuid) !== 'delivered') return false;
      status(uuid, 'failed', 'cancelled');
      return true;
    },
    end() {
      ended = true;
      signal();
    },
    failPending: () => drop('session_ended'),
    get size() {
      return items.length;
    },
    get ended() {
      return ended;
    },
    [Symbol.asyncIterator]: () => iterator,
  };
}
