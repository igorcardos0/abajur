// Registry of the pending interactions of hosted sessions (RF-18, SR-077), fed by `sessionHost().subscribe`
// (`interaction` / `interaction_resolved`). An answer is accepted only for a pending `requestId` whose `toolUseId` and
// `inputSha256` are the ones displayed, once (single use, also against two answers in flight), before `expiresAt`.
import type { z } from 'zod';

import type { PendingInteractionSchema } from '@escritorio/contracts';

export type PendingInteraction = z.output<typeof PendingInteractionSchema>;

export interface PendingEntry {
  readonly interaction: PendingInteraction;
  readonly hostedSessionId: string;
  /** Epoch ms when the main received it (the 700 ms card lock counts from here). */
  readonly receivedAt: number;
}

export type ClaimFailure =
  'REQUEST_NOT_FOUND' | 'REQUEST_ALREADY_ANSWERED' | 'REQUEST_EXPIRED' | 'INPUT_HASH_MISMATCH';

export type Claim =
  | { readonly ok: true; readonly entry: PendingEntry; readonly release: (used: boolean) => void }
  | { readonly ok: false; readonly code: ClaimFailure };

export interface InteractionRegistry {
  add(entry: PendingEntry): boolean;
  /** Removes it (resolved by the host). Returns the entry when it was pending. */
  resolve(requestId: string, outcome: 'answered' | 'closed'): PendingEntry | undefined;
  /** Drops every pending interaction of a hosted session (session ended) and returns them. */
  dropSession(hostedSessionId: string): PendingEntry[];
  list(sessionId: string | undefined, max: number): PendingInteraction[];
  /**
   * Binds an answer to the pending request (SR-077). On success the request is locked until `release(used)`:
   * `used = true` makes it answered for good; `false` puts it back (cancelled dialog, host failure).
   */
  claim(input: {
    readonly sessionId: string;
    readonly requestId: string;
    readonly toolUseId: string;
    readonly inputSha256: string;
    readonly kind: 'permission' | 'question';
  }): Claim;
  isPending(requestId: string): boolean;
  /** The pending entry as the main stored it (trail, SD-10), without claiming it. */
  peek(requestId: string): PendingEntry | undefined;
}

const MAX_PENDING = 1_000;
const MAX_CLOSED = 2_000;

export function createInteractionRegistry(now: () => number): InteractionRegistry {
  const pending = new Map<string, PendingEntry>();
  const locked = new Set<string>();
  /** Recently closed request ids: `answered` (by us or the host) or `closed` (expired, aborted, session closed). */
  const closed = new Map<string, 'answered' | 'closed'>();

  function close(requestId: string, how: 'answered' | 'closed'): void {
    closed.delete(requestId);
    closed.set(requestId, how);
    if (closed.size > MAX_CLOSED) {
      const oldest = closed.keys().next();
      if (oldest.done !== true) closed.delete(oldest.value);
    }
  }

  function expired(entry: PendingEntry): boolean {
    const end = Date.parse(entry.interaction.expiresAt);
    return Number.isFinite(end) && now() >= end;
  }

  return {
    add(entry) {
      const id = entry.interaction.requestId;
      if (pending.has(id) || closed.has(id) || pending.size >= MAX_PENDING) return false;
      pending.set(id, entry);
      return true;
    },

    resolve(requestId, outcome) {
      const entry = pending.get(requestId);
      pending.delete(requestId);
      locked.delete(requestId);
      close(requestId, outcome);
      return entry;
    },

    dropSession(hostedSessionId) {
      const dropped: PendingEntry[] = [];
      for (const [id, entry] of pending) {
        if (entry.hostedSessionId !== hostedSessionId) continue;
        pending.delete(id);
        locked.delete(id);
        close(id, 'closed');
        dropped.push(entry);
      }
      return dropped;
    },

    list(sessionId, max) {
      const out: PendingInteraction[] = [];
      for (const entry of pending.values()) {
        if (out.length >= max) break;
        if (sessionId !== undefined && entry.interaction.sessionId !== sessionId) continue;
        if (expired(entry)) continue;
        out.push(entry.interaction);
      }
      return out;
    },

    claim(input) {
      const entry = pending.get(input.requestId);
      if (entry === undefined) {
        const how = closed.get(input.requestId);
        if (how === 'answered') return { ok: false, code: 'REQUEST_ALREADY_ANSWERED' };
        if (how === 'closed') return { ok: false, code: 'REQUEST_EXPIRED' };
        return { ok: false, code: 'REQUEST_NOT_FOUND' };
      }
      const i = entry.interaction;
      if (i.sessionId !== input.sessionId || i.kind !== input.kind) {
        return { ok: false, code: 'REQUEST_NOT_FOUND' };
      }
      if (locked.has(input.requestId)) return { ok: false, code: 'REQUEST_ALREADY_ANSWERED' };
      if (i.toolUseId !== input.toolUseId || i.inputSha256 !== input.inputSha256) {
        return { ok: false, code: 'INPUT_HASH_MISMATCH' };
      }
      if (expired(entry)) return { ok: false, code: 'REQUEST_EXPIRED' };
      locked.add(input.requestId);
      let done = false;
      return {
        ok: true,
        entry,
        release: (used) => {
          if (done) return;
          done = true;
          locked.delete(input.requestId);
          if (used && pending.get(input.requestId) === entry) {
            pending.delete(input.requestId);
            close(input.requestId, 'answered');
          }
        },
      };
    },

    isPending(requestId) {
      const entry = pending.get(requestId);
      return entry !== undefined && !expired(entry);
    },

    peek(requestId) {
      return pending.get(requestId);
    },
  };
}
