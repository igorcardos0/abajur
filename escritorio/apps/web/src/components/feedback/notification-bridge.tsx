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
//  - One toast per session (USO-02): the "precisa de você" notices of a session (permission, question, plan) share an id, so a
//    new one replaces the old one instead of piling up; when the main says `onInteractionResolved` (answer, denial,
//    expiration, abort, closed session) and the session has no request left, its toast leaves on its own.
//  - A title that is the placeholder "(sem projeto)" becomes the folder name that Novo projeto remembered.
// The texts (`title`, `body`) were assembled by the main from template fields only (SR-103); they are shown as plain text.
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';

import { useToast, type ToastInput } from '@/components/feedback/toast';
import { ROUTES, sessionHref } from '@/components/shell/routes';
import { NO_PROJECT_TITLE, whenHostedFolderKnown } from '@/lib/hosted-folders';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcSubscription } from '@/lib/ipc';

/** USO-14: the window shows the Console tab of this session (`/sessao/?id=<id>&aba=console`). */
export function isConsoleOpen(
  sessionId: string,
  location: Pick<Location, 'pathname' | 'search'> | null = typeof window === 'undefined'
    ? null
    : window.location,
): boolean {
  if (location?.pathname.includes('/sessao') !== true) return false;
  const params = new URLSearchParams(location.search);
  return params.get('id') === sessionId && params.get('aba') === 'console';
}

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

/** How long a notice waits for the folder name before it shows with the title it came with. */
const FOLDER_WAIT_MS = 1500;

/** The toast id: the requests of a session share one (the newest replaces the previous), other notices group by kind. */
function toastId(payload: NotificationLike): string {
  const isRequest =
    payload.kind === 'needs_you' &&
    (payload.subkind === undefined || REQUEST_SUBKINDS.includes(payload.subkind));
  return isRequest
    ? requestToastId(payload.sessionId)
    : `${payload.kind}:${payload.subkind ?? ''}:${payload.sessionId}`;
}

function requestToastId(sessionId: string): string {
  return `needs-you:${sessionId}`;
}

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
      routerRef.current.push(
        sessionHref(sessionId, toConsole ? 'console' : undefined, { focusPending: toConsole }),
      );
    },
    [api, toast],
  );

  // Bumped when the requests of a session are all over: a notice that was waiting for its title must not show afterwards.
  const cleared = useRef(new Map<string, number>());

  /** The title of the notice: the folder name instead of the placeholder, when this window knows it. */
  const titleOf = useCallback(
    async (payload: NotificationLike): Promise<string> => {
      if (payload.title !== NO_PROJECT_TITLE) return payload.title;
      const info = await api.getHostedSessionInfo({ sessionId: payload.sessionId });
      if (!info.ok) return payload.title;
      const name = await whenHostedFolderKnown(info.data.hostedSessionId, FOLDER_WAIT_MS);
      return name ?? payload.title;
    },
    [api],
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
      // USO-14: the console of that session is on screen, and its card already asks; a notice on top only shrinks it.
      if (payload.kind === 'needs_you' && isConsoleOpen(payload.sessionId)) return;
      const epoch = cleared.current.get(payload.sessionId) ?? 0;
      const show = (title: string): void => {
        if ((cleared.current.get(payload.sessionId) ?? 0) !== epoch) return;
        toast.show({
          id: toastId(payload),
          kind: TOAST_KIND[payload.kind],
          title,
          description: payload.body,
          action: {
            label: t('notif.toast.open'),
            onClick: () => {
              void openSession(payload.sessionId, { kind: payload.kind, subkind: payload.subkind });
            },
          },
        });
      };
      if (payload.title === NO_PROJECT_TITLE) {
        void titleOf(payload).then(show, () => {
          show(payload.title);
        });
      } else {
        show(payload.title);
      }
    },
    [toast, openSession, titleOf],
  );
  useIpcSubscription('onNotification', onNotification);

  // The request was answered, denied, expired or aborted (by this window or elsewhere): when the session has no request left,
  // the notice about it is over. Notices about other things (an error, a delivered wave) stay until the user dismisses them.
  const onResolved = useCallback(
    (payload: { readonly sessionId: string }) => {
      void api.listPendingInteractions({ sessionId: payload.sessionId }).then((result) => {
        if (!result.ok || result.data.items.length > 0) return;
        cleared.current.set(payload.sessionId, (cleared.current.get(payload.sessionId) ?? 0) + 1);
        toast.dismissById(requestToastId(payload.sessionId));
      });
    },
    [api, toast],
  );
  useIpcSubscription('onInteractionResolved', onResolved);

  const onOpenSession = useCallback(
    (payload: { readonly sessionId: string }) => {
      void openSession(payload.sessionId, last.current.get(payload.sessionId));
    },
    [openSession],
  );
  useIpcSubscription('onOpenSession', onOpenSession);

  return null;
}
