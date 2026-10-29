'use client';

import { OctagonX } from 'lucide-react';
import { useCallback, useState } from 'react';

import { useToast } from '@/components/feedback/toast';
import { Button } from '@/components/ui/button';
import { formatClock } from '@/lib/format';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcQuery, useIpcSubscription } from '@/lib/ipc';

// R29 (2026-10-29): an external session stopped as a whole from the app ("Parar a sessão") stays stopped until the user
// resumes it. Before, nothing in the app said so and there was no way back: the user's TechLead session in Claude
// Desktop got blocked forever. This banner says when it was stopped and offers "Retomar" (`resumeSession`). The main
// also lifts the stop by itself when the user sends a new prompt in that session; `onControlState` brings the change.
export function SessionStoppedBanner({
  sessionId,
  readOnly,
}: {
  readonly sessionId: string;
  readonly readOnly: boolean;
}) {
  const api = useEscritorio();
  const toast = useToast();
  const control = useIpcQuery('getControlState', { sessionId });
  const [busy, setBusy] = useState(false);

  useIpcSubscription('onControlState', (payload) => {
    if (payload.sessionId === sessionId && payload.agentId === null) control.refetch();
  });

  const resume = useCallback(async () => {
    if (busy || readOnly) return;
    setBusy(true);
    try {
      const result = await api.resumeSession({ sessionId });
      if (!result.ok) {
        const text = problemText(result.error);
        toast.show({
          kind: 'error',
          title: text.title,
          ...(text.nextStep ? { description: text.nextStep } : {}),
        });
        return;
      }
      toast.show({
        kind: 'success',
        title:
          result.data.outcome === 'resumed'
            ? t('escritorio.stopped.resumed')
            : t('escritorio.stopped.not-stopped'),
      });
      control.refetch();
    } finally {
      setBusy(false);
    }
  }, [api, busy, control, readOnly, sessionId, toast]);

  const stoppedAt = control.status === 'ready' ? control.data.sessionStoppedAt : null;
  if (stoppedAt === null) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 border-b border-banner-warning-border bg-banner-warning-bg px-gutter-page py-2 text-banner-warning-text"
    >
      <OctagonX aria-hidden="true" className="size-icon-md shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="text-small font-medium">
          {t('escritorio.stopped.title', { hora: formatClock(Date.parse(stoppedAt)) })}
        </p>
        <p className="text-caption">{t('escritorio.stopped.body')}</p>
      </div>
      <Button
        type="button"
        size="sm"
        aria-disabled={busy || readOnly ? true : undefined}
        onClick={() => {
          void resume();
        }}
      >
        {t('escritorio.stopped.resume')}
      </Button>
    </div>
  );
}
