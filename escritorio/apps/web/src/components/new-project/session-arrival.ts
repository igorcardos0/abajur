// Finds the session that `createHostedSession` just started when the answer still has `sessionId: null` (contract v1.2: the
// Claude Code session id is only known after `system/init`, a moment after the call returns). The session then shows up in
// the listing, announced by `onSessionsChanged`. It is recognised by `hostedSessionId`: `getHostedSessionInfo` of a candidate
// says which hosted session it belongs to, so the screen never opens another session by guesswork (a project started
// elsewhere, at the same time, is not taken for this one).
import type { EscritorioApi } from '@escritorio/contracts';

/** How long the screen waits for the session to show up before sending the user to the building. */
export const ARRIVAL_TIMEOUT_MS = 20_000;
/** Between two looks at the listing, in case a push was missed. */
const POLL_MS = 1_000;
const LIST_LIMIT = 20;

export interface SessionArrival {
  /** The session id of that hosted session, or `null` when it did not show up in time. */
  readonly find: (hostedSessionId: string, timeoutMs?: number) => Promise<string | null>;
  /** Stops listening. Safe to call more than once. */
  readonly stop: () => void;
}

/** Starts listening NOW (call it before `createHostedSession`): a session announced before the answer is not lost. */
export function watchSessionArrival(api: EscritorioApi): SessionArrival {
  const announced = new Set<string>();
  let wake: (() => void) | null = null;
  let stopped = false;
  const off = api.onSessionsChanged(({ sessionIds }) => {
    for (const id of sessionIds) announced.add(id);
    wake?.();
  });

  const belongs = async (sessionId: string, hostedSessionId: string): Promise<boolean> => {
    const info = await api.getHostedSessionInfo({ sessionId });
    return info.ok && info.data.hostedSessionId === hostedSessionId;
  };

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  return {
    async find(hostedSessionId, timeoutMs = ARRIVAL_TIMEOUT_MS) {
      const deadline = Date.now() + timeoutMs;
      const checked = new Set<string>();
      while (!stopped && Date.now() < deadline) {
        // The listing covers a push that came before the listening started, or never came.
        const listing = await api.listSessions({ limit: LIST_LIMIT });
        if (listing.ok) {
          for (const session of listing.data.items) {
            if (session.origin === 'hosted') announced.add(session.sessionId);
          }
        }
        for (const id of [...announced]) {
          if (checked.has(id)) continue;
          checked.add(id);
          if (await belongs(id, hostedSessionId)) return id;
        }
        await sleep(Math.min(POLL_MS, Math.max(0, deadline - Date.now())));
        wake = null;
      }
      return null;
    },
    stop() {
      stopped = true;
      off();
      wake?.();
    },
  };
}
