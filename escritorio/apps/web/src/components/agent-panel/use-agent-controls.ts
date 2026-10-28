'use client';

import type { Problem } from '@escritorio/contracts';
import { useCallback, useState } from 'react';

import { useToast } from '@/components/feedback/toast';
import { formatCountdown } from '@/components/agent-panel/countdown';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio } from '@/lib/ipc';

import {
  MESSAGE_LIMIT,
  MESSAGE_WINDOW_MS,
  addMessage,
  updateControl,
  type MessageEntry,
} from './control-store';

// The three actions of the panel (painel-agente.md section 5), as calls to the public API. The screen never decides
// anything on its own: it calls the method, shows the answer and keeps the local memory of what was sent. The confirmation of
// "Parar" is the native dialog opened by the main process (here: the simulated one); the panel only waits for the answer.
export interface AgentControlsInput {
  readonly sessionId: string;
  readonly agentId: string | null;
  /** `sessionId|agentKey` of the control store. */
  readonly storeKey: string;
  readonly announce: (message: string) => void;
}

export type Busy = 'pause' | 'resume' | 'stop' | null;

export interface AgentControls {
  readonly sending: boolean;
  readonly busy: Busy;
  readonly send: (text: string) => Promise<boolean>;
  readonly pause: () => Promise<void>;
  readonly resume: () => Promise<void>;
  /** Resolves `true` when the user cancelled the confirmation (the caller returns the focus to "Parar"). */
  readonly stop: () => Promise<boolean>;
}

export function useAgentControls({
  sessionId,
  agentId,
  storeKey,
  announce,
}: AgentControlsInput): AgentControls {
  const api = useEscritorio();
  const toast = useToast();
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);

  const showProblem = useCallback(
    (problem: Problem) => {
      const text = problemText(problem);
      toast.show({
        kind: 'error',
        title: text.title,
        ...(text.nextStep === undefined ? {} : { description: text.nextStep }),
      });
    },
    [toast],
  );

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      setSending(true);
      try {
        const result = await api.sendMessage({ sessionId, agentId, text });
        if (!result.ok) {
          if (result.error.code === 'RATE_LIMITED') {
            // Refused attempts count against the limit too: keep the local count at the limit so the button shows the wait.
            const now = Date.now();
            updateControl(storeKey, (current) => {
              const recent = current.sentAtMs.filter((at) => now - at < MESSAGE_WINDOW_MS);
              const fill = Math.max(0, MESSAGE_LIMIT - recent.length);
              return { ...current, sentAtMs: [...recent, ...Array<number>(fill).fill(now)] };
            });
          }
          showProblem(result.error);
          return false;
        }
        const now = Date.now();
        const entry: MessageEntry = {
          messageId: result.data.messageId,
          text,
          sentAtMs: now,
          status: result.data.status,
          ...(result.data.reason === undefined ? {} : { reason: result.data.reason }),
          updatedAtMs: now,
        };
        addMessage(storeKey, entry);
        return true;
      } finally {
        setSending(false);
      }
    },
    [api, sessionId, agentId, storeKey, showProblem],
  );

  const pause = useCallback(async (): Promise<void> => {
    setBusy('pause');
    try {
      const result = await api.pauseAgent({ sessionId, agentId });
      if (!result.ok) {
        showProblem(result.error);
        return;
      }
      const startedAtMs = Date.now();
      updateControl(storeKey, (current) => ({
        ...current,
        touchedAtMs: startedAtMs,
        lastMaxPauseMs: result.data.maxPauseMs,
        pause: {
          startedAtMs,
          expiresAtMs: Date.parse(result.data.expiresAt),
          maxPauseMs: result.data.maxPauseMs,
        },
      }));
      announce(t('painel.pause.counter', { tempo: formatCountdown(result.data.maxPauseMs) }));
    } finally {
      setBusy(null);
    }
  }, [api, sessionId, agentId, storeKey, announce, showProblem]);

  const resume = useCallback(async (): Promise<void> => {
    setBusy('resume');
    try {
      const result = await api.resumeAgent({ sessionId, agentId });
      if (!result.ok) {
        showProblem(result.error);
        return;
      }
      updateControl(storeKey, (current) => ({ ...current, pause: null, touchedAtMs: Date.now() }));
      toast.show({ kind: 'info', title: t('painel.pause.resumed'), id: 'painel-resumed' });
    } finally {
      setBusy(null);
    }
  }, [api, sessionId, agentId, storeKey, toast, showProblem]);

  const stop = useCallback(async (): Promise<boolean> => {
    setBusy('stop');
    try {
      const result = await api.stopAgent({ sessionId, agentId });
      if (!result.ok) {
        showProblem(result.error);
        return false;
      }
      // `cancelled` is the user closing the Windows dialog: nothing changes and it is not an error (SR-076).
      if (result.data.outcome === 'cancelled') return true;
      const touchedAtMs = Date.now();
      if (result.data.outcome === 'stopping') {
        updateControl(storeKey, (current) => ({
          ...current,
          stopping: true,
          pause: null,
          touchedAtMs,
        }));
        announce(t('painel.stop.stopping'));
      } else {
        updateControl(storeKey, (current) => ({
          ...current,
          stopping: false,
          stopped: true,
          pause: null,
          touchedAtMs,
        }));
        announce(t('painel.stop.done'));
      }
      return false;
    } finally {
      setBusy(null);
    }
  }, [api, sessionId, agentId, storeKey, announce, showProblem]);

  return { sending, busy, send, pause, resume, stop };
}
