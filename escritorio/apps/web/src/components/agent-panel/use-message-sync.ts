'use client';

import { useEffect, useRef } from 'react';

import { useEscritorio, useIpcSubscription } from '@/lib/ipc';

import { applyMessageStatus, useAgentControl } from './control-store';
import { messageStatusText } from './message-status';

// The delivery status of the messages of one target (the agent of the panel, or the TechLead of the console), contract v1.2:
// `queued` -> `sent` (hosted session, handed to the streaming input) -> `delivered` | `unconfirmed` | `failed` | `cancelled`.
//   - the status arrives by `onMessageStatus`; the ones of this target are announced once, in its polite region;
//   - messages still `queued` or `sent` when the screen opens are read again with `getMessageStatus`, since the push may
//     have come while nobody was listening (the panel was closed).
export function useMessageSync(storeKey: string, announce: (text: string) => void): void {
  const api = useEscritorio();
  const control = useAgentControl(storeKey);

  const knownIds = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    knownIds.current = new Set(control.messages.map((m) => m.messageId));
  }, [control.messages]);

  useIpcSubscription('onMessageStatus', (payload) => {
    const mine = knownIds.current.has(payload.messageId);
    applyMessageStatus(payload);
    if (mine) {
      announce(messageStatusText(payload.status, payload.reason, Date.parse(payload.updatedAt)));
    }
  });

  const pendingOnMount = useRef(
    control.messages.filter((m) => m.status === 'queued' || m.status === 'sent'),
  );
  useEffect(() => {
    let alive = true;
    for (const message of pendingOnMount.current) {
      void api.getMessageStatus({ messageId: message.messageId }).then((result) => {
        if (alive && result.ok) applyMessageStatus(result.data);
      });
    }
    return () => {
      alive = false;
    };
  }, [api]);
}
