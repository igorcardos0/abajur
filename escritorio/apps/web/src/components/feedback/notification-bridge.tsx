'use client';

// Bridges the contract notifications to the UI (docs/design/ux/notificacoes.md sections 2 and 6):
//  - `onNotification` with the window FOCUSED -> in-app toast with the same text and an "Abrir" button;
//    without focus nothing happens here (the Windows notification is main-process work, O2).
//  - `onOpenSession` (a clicked Windows notification) -> opens the session by its internal id.
// The texts (`title`, `body`) were assembled by the main from template fields only (SR-103); they are shown as plain text.
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';

import { sessionHref } from '@/components/shell/routes';
import { useToast, type ToastInput } from '@/components/feedback/toast';
import { useIpcSubscription } from '@/lib/ipc';
import { t } from '@/lib/i18n';

type NotificationKind = 'needs_you' | 'wave_done' | 'error' | 'delivered';

const TOAST_KIND: Record<NotificationKind, ToastInput['kind']> = {
  needs_you: 'needs-you',
  wave_done: 'info',
  error: 'error',
  delivered: 'success',
};

/** True when the window is visible and has the keyboard focus. */
export function isWindowFocused(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}

export function NotificationBridge(): null {
  const router = useRouter();
  const toast = useToast();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  const onNotification = useCallback(
    (payload: {
      readonly notificationId: string;
      readonly kind: NotificationKind;
      readonly sessionId: string;
      readonly title: string;
      readonly body: string;
    }) => {
      if (!isWindowFocused()) return;
      toast.show({
        id: payload.notificationId,
        kind: TOAST_KIND[payload.kind],
        title: payload.title,
        description: payload.body,
        action: {
          label: t('notif.toast.open'),
          onClick: () => {
            routerRef.current.push(sessionHref(payload.sessionId));
          },
        },
      });
    },
    [toast],
  );
  useIpcSubscription('onNotification', onNotification);

  const onOpenSession = useCallback((payload: { readonly sessionId: string }) => {
    routerRef.current.push(sessionHref(payload.sessionId));
  }, []);
  useIpcSubscription('onOpenSession', onOpenSession);

  return null;
}
