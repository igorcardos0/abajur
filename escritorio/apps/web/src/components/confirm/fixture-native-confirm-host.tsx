'use client';

// SEAM: owner sub C. In the fixture adapter, "native" confirmations (docs/design/ux/confirmacoes.md) are simulated by
// an in-app dialog clearly labelled as a simulation. The real app shows them in the main process (O2).
// Sub B adapter calls `requestNativeConfirmation` (src/lib/ipc/native-confirm.ts); this host answers it.
//
// Rules of the real dialog that the simulation keeps (confirmacoes.md section 2): modal, one at a time; the buttons are
// [the verb of the action] and [Cancelar], in that order; the default button is Cancelar, so `Enter` and `Esc` cancel;
// the focus starts on Cancelar and stays inside; clicking outside does not answer; no "do not ask again".
import { TriangleAlert, CircleHelp } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { APP_NAME, t } from '@/lib/i18n';
import { useEscritorio } from '@/lib/ipc';
import { registerNativeConfirmHandler } from '@/lib/ipc/native-confirm';

import { loadConfirmContext } from './confirm-context';
import { buildConfirmContent, type ConfirmContent } from './confirm-content';
import { tpc } from './pending-texts';

interface QueuedDialog {
  readonly id: number;
  readonly content: ConfirmContent;
  readonly answer: (confirmed: boolean) => void;
}

export function FixtureNativeConfirmHost(): ReactNode {
  const api = useEscritorio();
  const [queue, setQueue] = useState<readonly QueuedDialog[]>([]);
  const waiting = useRef(new Set<QueuedDialog>());
  const counter = useRef(0);

  useEffect(() => {
    const unregister = registerNativeConfirmHandler(
      (request) =>
        new Promise<boolean>((resolve) => {
          void loadConfirmContext(api, request).then((context) => {
            const content = buildConfirmContent(request.method, request.input, context);
            if (content === null) {
              // The app asks for no confirmation for this call: cancel, like the real default button.
              resolve(false);
              return;
            }
            counter.current += 1;
            const dialog: QueuedDialog = { id: counter.current, content, answer: resolve };
            waiting.current.add(dialog);
            setQueue((current) => [...current, dialog]);
          });
        }),
    );
    const open = waiting.current;
    return () => {
      unregister();
      // Nobody is left to answer: cancel what is still open (the safe answer).
      for (const dialog of open) dialog.answer(false);
      open.clear();
    };
  }, [api]);

  const current = queue[0];
  if (current === undefined) return null;

  const finish = (confirmed: boolean): void => {
    waiting.current.delete(current);
    setQueue((items) => items.filter((dialog) => dialog.id !== current.id));
    current.answer(confirmed);
  };

  return (
    <SimulatedDialog
      key={current.id}
      content={current.content}
      behind={queue.length - 1}
      onAnswer={finish}
    />
  );
}

function SimulatedDialog({
  content,
  behind,
  onAnswer,
}: {
  readonly content: ConfirmContent;
  readonly behind: number;
  readonly onAnswer: (confirmed: boolean) => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const Icon = content.kind === 'warning' ? TriangleAlert : CircleHelp;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        // Esc (and any close request of the dialog) is Cancel.
        if (!open) onAnswer(false);
      }}
    >
      <DialogContent
        showCloseButton={false}
        data-native-confirm-simulation=""
        data-kind={content.kind}
        className="sm:max-w-dialog-width-md"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancelRef.current?.focus();
        }}
        onPointerDownOutside={(event) => {
          event.preventDefault();
        }}
        onInteractOutside={(event) => {
          event.preventDefault();
        }}
      >
        <DialogHeader>
          <p className="w-fit rounded-chip border border-dashed border-untrusted-border bg-untrusted-label-bg px-1.5 py-0.5 text-caption text-untrusted-label-text">
            {tpc('confirm.sim.badge')}
          </p>
          <p className="text-caption text-fg-secondary">{APP_NAME}</p>
          <div className="flex items-start gap-3">
            <Icon
              aria-hidden="true"
              className={
                content.kind === 'warning'
                  ? 'mt-0.5 size-icon-lg shrink-0 text-feedback-warning-text'
                  : 'mt-0.5 size-icon-lg shrink-0 text-feedback-info-text'
              }
            />
            <div className="flex min-w-0 flex-col gap-2">
              <DialogTitle className="pr-0">{content.message}</DialogTitle>
              <DialogDescription className="text-fg-primary whitespace-pre-line">
                {content.detail}
              </DialogDescription>
            </div>
          </div>
          <p className="text-caption text-fg-tertiary">{tpc('confirm.sim.note')}</p>
          {behind > 0 ? (
            <p className="text-caption text-fg-tertiary">
              {tpc('confirm.sim.queue', { n: behind })}
            </p>
          ) : null}
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant={content.kind === 'warning' ? 'destructive' : 'secondary'}
            onClick={() => {
              onAnswer(true);
            }}
          >
            {content.action}
          </Button>
          <Button
            ref={cancelRef}
            type="button"
            variant="default"
            onClick={() => {
              onAnswer(false);
            }}
          >
            {t('confirm.cancel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
