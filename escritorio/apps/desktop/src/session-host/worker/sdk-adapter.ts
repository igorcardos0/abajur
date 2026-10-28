// Everything specific to the Agent SDK API lives here (pinned 0.3.310): `query()`, `interrupt()`, the untyped
// `interrupt({ cancelQueued: true })`, `setPermissionMode()` and `close()`. The rest of the host talks to the small
// `SdkSession` interface, so an SDK upgrade touches one file and its contract test (sdk-adapter.test.ts reads the
// installed `sdk.mjs` and fails if the `cancel_queued` branch is gone).
//
// `cancelQueued` (spike g4, SR-096): the public type declares `interrupt(): Promise<…>`, but sdk.mjs 0.3.310
// implements `interrupt(e)` and sends `cancel_queued: true` when `e?.cancelQueued === true`; the CLI honours it only
// when `system/init.capabilities` lists `interrupt_cancel_queued_v1`. Without the capability the adapter falls back to
// a plain interrupt (the caller already dropped its local queue) and reports `usedCancelQueued: false`.
import type { Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

/** Version of the SDK this adapter was written and contract-tested against. */
export const SDK_CONTRACT_VERSION = '0.3.310';
export const CANCEL_QUEUED_CAPABILITY = 'interrupt_cancel_queued_v1';

/** The slice of the SDK `Query` the host uses. The real `Query` satisfies it (its `interrupt()` takes no argument). */
export interface QueryLike extends AsyncIterable<unknown> {
  interrupt(options?: { readonly cancelQueued?: boolean }): Promise<unknown>;
  setPermissionMode(mode: NonNullable<Options['permissionMode']>): Promise<void>;
  close(): void;
}

export type QueryFn = (params: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) => QueryLike;

export interface InterruptReceipt {
  /** Uuids the CLI will still run (plain interrupt, or what it can no longer recall). */
  readonly stillQueued: readonly string[];
  /** Uuids the CLI cancelled (only with `cancelQueued`). */
  readonly cancelled: readonly string[];
  /** The request really carried `cancel_queued: true` (capability present). */
  readonly usedCancelQueued: boolean;
}

export interface SdkSession {
  /** The SDK message stream. Iterate once. */
  readonly messages: AsyncIterable<unknown>;
  /** Capabilities from `system/init` (call once it arrives). */
  setCapabilities(capabilities: readonly string[]): void;
  readonly supportsCancelQueued: boolean;
  interrupt(cancelQueued: boolean): Promise<InterruptReceipt>;
  setPermissionMode(mode: NonNullable<Options['permissionMode']>): Promise<void>;
  /** Ends the query and the Claude Code process. Never throws; idempotent. */
  close(): void;
}

const MAX_RECEIPT_IDS = 1_000;

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value as unknown[]) {
    if (typeof item === 'string' && item.length > 0 && item.length <= 128) out.push(item);
    if (out.length >= MAX_RECEIPT_IDS) break;
  }
  return out;
}

/** Reads an interrupt receipt tolerantly (older CLIs resolve `undefined`). */
export function parseInterruptReceipt(raw: unknown, usedCancelQueued: boolean): InterruptReceipt {
  if (typeof raw !== 'object' || raw === null) {
    return { stillQueued: [], cancelled: [], usedCancelQueued };
  }
  const r = raw as { still_queued?: unknown; cancelled?: unknown };
  return {
    stillQueued: stringList(r.still_queued),
    cancelled: stringList(r.cancelled),
    usedCancelQueued,
  };
}

/** Starts the SDK query in streaming input mode. May throw (the caller turns it into a Problem). */
export function openSdkSession(
  queryFn: QueryFn,
  prompt: AsyncIterable<SDKUserMessage>,
  options: Options,
): SdkSession {
  const q = queryFn({ prompt, options });
  let capabilities: readonly string[] = [];
  let closed = false;
  return {
    messages: q,
    setCapabilities(list) {
      capabilities = [...list];
    },
    get supportsCancelQueued() {
      return capabilities.includes(CANCEL_QUEUED_CAPABILITY);
    },
    async interrupt(cancelQueued) {
      const use = cancelQueued && capabilities.includes(CANCEL_QUEUED_CAPABILITY);
      // Untyped option of 0.3.310 (see the header). Plain `interrupt()` when it is not wanted or not supported.
      const raw = use ? await q.interrupt({ cancelQueued: true }) : await q.interrupt();
      return parseInterruptReceipt(raw, use);
    },
    setPermissionMode: (mode) => q.setPermissionMode(mode),
    close() {
      if (closed) return;
      closed = true;
      try {
        q.close();
      } catch {
        // Already gone.
      }
    },
  };
}
