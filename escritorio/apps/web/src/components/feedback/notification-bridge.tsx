'use client';

// Bridges the contract notifications to the UI (docs/design/ux/notificacoes.md sections 2, 6 and 7):
//  - `onNotification` with the window FOCUSED -> in-app toast with the same text and an "Abrir" button;
//    without focus nothing happens here: the Windows notification is the main process's work.
//  - "Abrir" and `onOpenSession` (a clicked Windows notification) -> open the session by its internal id:
//      hosted session whose notification is about a question, a permission or a plan (`subkind`, L-12) -> Console tab;
//      anything else -> Escritório tab.
//    The origin comes from `getSession`; a session that does not exist any more opens the Prédio with `notif.session-gone`.
//  - `systemSound` is not used here: the main already plays the Windows sound, and the scene engine plays the
//    "precisa de você" cue itself (sons.md section 2), so the renderer adds no sound of its own.
// The texts (`title`, `body`) were assembled by the main from template fields only (SR-103); they are shown as plain text.
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';

import { useToast, type ToastInput } from '@/components/feedback/toast';
import { ROUTES, sessionHref } from '@/components/shell/routes';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcSubscription } from '@/lib/ipc';

type NotificationKind = 'needs_you' | 'wave_done' | 'error' | 'delivered';
type Subkind = 'permission' | 'question' | 'plan' | 'blocked' | 'repeated' | 'session' | 'expired';

interface NotificationLike {
  readonly notificationId: string;
  readonly kind: NotificationKind;
  readonly subkind?: Subkind | undefined;
  readonly sessionId: string;
  readonly title: string;
  readonly body: string;
}

const TOAST_KIND: Record<NotificationKind, ToastInput['kind']> = {
  needs_you: 'needs-you',
  wave_done: 'info',
  error: 'error',
  delivered: 'success',
};

/** The subkinds that wait for an answer in the Console of a hosted session. */
const REQUEST_SUBKINDS: readonly Subkind[] = ['question', 'permission', 'plan'];

/** How many sessions' last notification we remember (a clicked Windows notification carries only the session id). */
const REMEMBERED = 64;

/** True when the window is visible and has the keyboard focus. */
export function isWindowFocused(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}

export function NotificationBridge(): null {
  const router = useRouter();
  const api = useEscritorio();
  const toast = useToast();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  // The last notification of each session, to know what a click on the Windows notification was about.
  const last = useRef(new Map<string, Pick<NotificationLike, 'kind' | 'subkind'>>());

  const openSession = useCallback(
    async (sessionId: string, about: Pick<NotificationLike, 'kind' | 'subkind'> | undefined) => {
      const result = await api.getSession({ sessionId });
      if (!result.ok) {
        if (result.error.code === 'SESSION_NOT_FOUND') {
          toast.show({
            id: `session-gone-${sessionId}`,
            kind: 'info',
            title: t('notif.session-gone'),
          });
          routerRef.current.push(ROUTES.building);
          return;
        }
        // Any other failure: let the session screen show its own error state.
        routerRef.current.push(sessionHref(sessionId));
        return;
      }
      const session = result.data;
      const hosted = session.origin === 'hosted';
      const toConsole =
        hosted &&
        (about?.subkind !== undefined
          ? REQUEST_SUBKINDS.includes(about.subkind)
          : // An older main sends no subkind: a hosted "precisa de você" (or a pending session) still wants the Console.
            about?.kind === 'needs_you' || (about === undefined && session.needsAttention));
      routerRef.current.push(sessionHref(sessionId, toConsole ? 'console' : undefined));
    },
    [api, toast],
  );

  const onNotification = useCallback(
    (payload: NotificationLike) => {
      last.current.delete(payload.sessionId);
      last.current.set(payload.sessionId, { kind: payload.kind, subkind: payload.subkind });
      if (last.current.size > REMEMBERED) {
        const oldest = last.current.keys().next();
        if (!oldest.done) last.current.delete(oldest.value);
      }
      if (!isWindowFocused()) return;
      toast.show({
        id: payload.notificationId,
        kind: TOAST_KIND[payload.kind],
        title: payload.title,
        description: payload.body,
        action: {
          label: t('notif.toast.open'),
          onClick: () => {
            void openSession(payload.sessionId, { kind: payload.kind, subkind: payload.subkind });
          },
        },
      });
    },
    [toast, openSession],
  );
  useIpcSubscription('onNotification', onNotification);

  const onOpenSession = useCallback(
    (payload: { readonly sessionId: string }) => {
      void openSession(payload.sessionId, last.current.get(payload.sessionId));
    },
    [openSession],
  );
  useIpcSubscription('onOpenSession', onOpenSession);

  return null;
}
