'use client';

import { createContext, useCallback, useContext, useEffect, type ReactNode } from 'react';

import { useToast } from '@/components/feedback/toast';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio } from '@/lib/ipc';

import { registerExternalOpener, requestOpenExternal } from './open-external';

// <ExternalLinkProvider/> turns a clicked link into `useEscritorio().openExternal({ url })` and reacts to the answer
// (open-external.ts). `MarkdownView` reads the opener with `useExternalOpener()`; without a provider (an isolated test)
// links are shown as plain text, so nothing can navigate the window.
type Opener = (url: string) => void;
const ExternalLinkContext = createContext<Opener | null>(null);

/** The opener of the nearest provider, or `undefined` when there is none. */
export function useExternalOpener(): Opener | undefined {
  return useContext(ExternalLinkContext) ?? undefined;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function ExternalLinkProvider({ children }: { readonly children: ReactNode }) {
  const api = useEscritorio();
  const toast = useToast();

  const open = useCallback<Opener>(
    (url) => {
      void requestOpenExternal(api, url).then((outcome) => {
        switch (outcome.kind) {
          case 'opened':
          case 'cancelled':
          case 'invalid':
            return;
          case 'host-not-allowed':
            toast.show({
              id: 'external-host-blocked',
              kind: 'info',
              title: t('link.host-blocked.title'),
              description: t('link.host-blocked.body'),
              action: {
                label: t('link.copy'),
                onClick: () => {
                  void copyToClipboard(outcome.url).then((copied) => {
                    toast.show({
                      id: 'external-copy',
                      kind: copied ? 'success' : 'error',
                      title: copied ? t('link.copied') : t('link.copy-failed'),
                    });
                  });
                },
              },
            });
            return;
          case 'failed': {
            const text = problemText(outcome.problem);
            toast.show({
              id: 'external-failed',
              kind: 'error',
              title: text.title,
              ...(text.nextStep ? { description: text.nextStep } : {}),
            });
          }
        }
      });
    },
    [api, toast],
  );

  useEffect(() => {
    registerExternalOpener(open);
    return () => {
      registerExternalOpener(null);
    };
  }, [open]);

  return <ExternalLinkContext.Provider value={open}>{children}</ExternalLinkContext.Provider>;
}
