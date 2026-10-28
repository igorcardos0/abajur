// Registry of the pending interactions (permission cards, AskUserQuestion, plan approval) of the simulated hosted sessions.
// It plays the part of the main's `canUseTool` bookkeeping: one entry per `requestId`, answered once, expiring, aborted when
// the session closes (SR-077). The hosted script awaits the entry; the answer handlers resolve it.
import type { IpcOutput } from '@escritorio/contracts';

import type { Bus, ChannelPayload } from './bus';
import type { FixtureClock } from './clock';

export type PendingInteraction = IpcOutput<'listPendingInteractions'>['items'][number];
export type ResolvedOutcome = ChannelPayload<'onInteractionResolved'>['outcome'];

/** What the script gets back when the entry is resolved. */
export type InteractionAnswer =
  | { readonly outcome: 'answered'; readonly answers: Readonly<Record<string, string>> }
  | { readonly outcome: 'allowed'; readonly scope: 'once' | 'session' }
  | { readonly outcome: 'denied'; readonly message: string | null }
  | { readonly outcome: 'expired' | 'aborted' | 'session_closed' };

interface Entry {
  readonly interaction: PendingInteraction;
  state: 'pending' | ResolvedOutcome;
  readonly settle: (answer: InteractionAnswer) => void;
  timer: unknown;
}

export interface InteractionRegistry {
  /** Registers a pending interaction and returns the promise the script awaits. */
  add(interaction: PendingInteraction): Promise<InteractionAnswer>;
  get(
    requestId: string,
  ):
    | { readonly interaction: PendingInteraction; readonly state: 'pending' | ResolvedOutcome }
    | undefined;
  list(sessionId?: string): PendingInteraction[];
  count(sessionId: string): number;
  /** Resolves a pending entry. Returns false when it was not pending. */
  resolve(requestId: string, answer: InteractionAnswer): boolean;
  /** Closes everything pending in a session (`session_closed`). */
  closeSession(sessionId: string): void;
  dispose(): void;
}

function outcomeOf(answer: InteractionAnswer): ResolvedOutcome {
  switch (answer.outcome) {
    case 'answered':
    case 'allowed':
      return 'answered';
    case 'denied':
      return 'denied';
    default:
      return answer.outcome;
  }
}

export function createInteractionRegistry(clock: FixtureClock, bus: Bus): InteractionRegistry {
  const entries = new Map<string, Entry>();

  const resolve = (requestId: string, answer: InteractionAnswer): boolean => {
    const entry = entries.get(requestId);
    if (entry?.state !== 'pending') return false;
    entry.state = outcomeOf(answer);
    clock.clearTimeout(entry.timer);
    bus.emit('onInteractionResolved', {
      requestId,
      sessionId: entry.interaction.sessionId,
      outcome: entry.state,
    });
    entry.settle(answer);
    return true;
  };

  return {
    add(interaction) {
      return new Promise<InteractionAnswer>((settle) => {
        const ttl = Math.max(
          0,
          Date.parse(interaction.expiresAt) - Date.parse(interaction.createdAt),
        );
        const entry: Entry = {
          interaction,
          state: 'pending',
          settle,
          timer: clock.setTimeout(() => {
            resolve(interaction.requestId, { outcome: 'expired' });
          }, ttl),
        };
        entries.set(interaction.requestId, entry);
        bus.emit('onInteractionRequest', interaction);
      });
    },
    get: (requestId) => entries.get(requestId),
    list(sessionId) {
      return [...entries.values()]
        .filter(
          (e) =>
            e.state === 'pending' &&
            (sessionId === undefined || e.interaction.sessionId === sessionId),
        )
        .map((e) => e.interaction);
    },
    count: (sessionId) =>
      [...entries.values()].filter(
        (e) => e.state === 'pending' && e.interaction.sessionId === sessionId,
      ).length,
    resolve,
    closeSession(sessionId) {
      for (const [requestId, entry] of entries) {
        if (entry.interaction.sessionId === sessionId)
          resolve(requestId, { outcome: 'session_closed' });
      }
    },
    dispose() {
      for (const entry of entries.values()) clock.clearTimeout(entry.timer);
    },
  };
}
