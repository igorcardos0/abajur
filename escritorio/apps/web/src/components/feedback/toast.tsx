'use client';

// SEAM: owner sub A. In-app toast (docs/design/ux/componentes.md "Toast"; notificacoes.md: focused window = toast,
// unfocused = Windows notification, which is main-process work in O2). Subs B and C only call useToast().
//
// - Region "Notificacoes do app", up to 3 (the oldest non-persistent one leaves first). The app shell mounts a <ToastDock>:
//   the region then sits IN the layout, under the global strips, and pushes the screen down instead of covering it (USO-02:
//   a stack at the bottom right hid "Comecar com o TechLead"). Without a dock (tests, isolated screens) it floats at the
//   bottom right as before.
// - Polite live region for info/success; assertive only for `needs-you` and `error` (docs/design/ux/acessibilidade.md §6).
// - info/success disappear after motion.duration.toast-hold (6 s); needs-you and error stay until dismissed or acted on.
// - Hovering or focusing a toast holds its timer.
import { CircleCheck, Info, OctagonX, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cn } from 'cn';

import { BrandIcon } from '@/components/ui/brand-icon';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';

export interface ToastInput {
  readonly kind: 'info' | 'success' | 'error' | 'needs-you';
  readonly title: string;
  readonly description?: string;
  /** Optional action ("Abrir", "Desfazer"); the handler runs on click. */
  readonly action?: { readonly label: string; readonly onClick: () => void };
  /** A toast with the same id replaces the previous one (dedupe). */
  readonly id?: string;
}

interface ToastItem extends ToastInput {
  readonly uid: number;
}

export const MAX_TOASTS = 3;
/** motion.duration.toast-hold (docs/design/tokens: 6000 ms). */
export const TOAST_HOLD_MS = 6000;

interface ToastApi {
  readonly show: (toast: ToastInput) => void;
  /** Removes the toast shown with this `id`, if any (the thing it was about is over). */
  readonly dismissById: (id: string) => void;
}

interface ToastView {
  readonly toasts: readonly ToastItem[];
  readonly dismiss: (uid: number) => void;
  /** A dock took over the region; returns how to give it back. */
  readonly registerDock: () => () => void;
}

const ToastContext = createContext<ToastApi | null>(null);
const ToastViewContext = createContext<ToastView | null>(null);

const isPersistent = (toast: ToastInput) => toast.kind === 'error' || toast.kind === 'needs-you';
const isAssertive = isPersistent;

export function ToastProvider({ children }: { children: ReactNode }): ReactNode {
  const [toasts, setToasts] = useState<readonly ToastItem[]>([]);
  const [docks, setDocks] = useState(0);
  const counter = useRef(0);

  const dismiss = useCallback((uid: number) => {
    setToasts((current) => current.filter((toast) => toast.uid !== uid));
  }, []);

  const show = useCallback((input: ToastInput) => {
    counter.current += 1;
    const item: ToastItem = { ...input, uid: counter.current };
    setToasts((current) => {
      let next =
        input.id === undefined ? current : current.filter((toast) => toast.id !== input.id);
      next = [...next, item];
      while (next.length > MAX_TOASTS) {
        const drop = next.findIndex((toast) => !isPersistent(toast));
        next = next.filter((_, index) => index !== (drop === -1 ? 0 : drop));
      }
      return next;
    });
  }, []);

  const dismissById = useCallback((id: string) => {
    setToasts((current) =>
      current.some((toast) => toast.id === id)
        ? current.filter((toast) => toast.id !== id)
        : current,
    );
  }, []);

  const registerDock = useCallback(() => {
    setDocks((n) => n + 1);
    return () => {
      setDocks((n) => n - 1);
    };
  }, []);

  const api = useMemo<ToastApi>(() => ({ show, dismissById }), [show, dismissById]);
  const view = useMemo<ToastView>(
    () => ({ toasts, dismiss, registerDock }),
    [toasts, dismiss, registerDock],
  );

  return (
    <ToastContext.Provider value={api}>
      <ToastViewContext.Provider value={view}>
        {children}
        {docks === 0 ? <ToastRegion toasts={toasts} onDismiss={dismiss} docked={false} /> : null}
      </ToastViewContext.Provider>
    </ToastContext.Provider>
  );
}

/** The place of the toasts inside the layout: mount it once, under the global strips and above the screen. */
export function ToastDock(): ReactNode {
  const view = useContext(ToastViewContext);
  const register = view?.registerDock;
  useEffect(() => register?.(), [register]);
  if (!view) return null;
  return <ToastRegion toasts={view.toasts} onDismiss={view.dismiss} docked />;
}

function ToastRegion({
  toasts,
  onDismiss,
  docked,
}: {
  readonly toasts: readonly ToastItem[];
  readonly onDismiss: (uid: number) => void;
  readonly docked: boolean;
}): ReactNode {
  const polite = toasts.filter((toast) => !isAssertive(toast));
  const assertive = toasts.filter(isAssertive);
  return (
    <section
      aria-label={t('shell.toasts.label')}
      data-docked={docked ? 'true' : undefined}
      className={cn(
        docked
          ? 'flex shrink-0 flex-col items-end gap-2 border-b border-toast-border bg-surface-app px-gutter-page-compact'
          : 'pointer-events-none fixed right-gutter-page-compact bottom-gutter-page-compact z-(--esc-z-toast) flex w-toast-width max-w-[calc(100vw-2rem)] flex-col gap-2',
        // Empty: no height at all, but the live regions stay mounted so the first toast is announced.
        docked && toasts.length === 0 && 'border-b-0',
        docked && toasts.length > 0 && 'py-2',
      )}
    >
      <div
        aria-live="polite"
        className={cn('flex gap-2', docked ? 'flex-wrap justify-end' : 'flex-col')}
      >
        {polite.map((toast) => (
          <ToastCard key={toast.uid} toast={toast} onDismiss={onDismiss} docked={docked} />
        ))}
      </div>
      <div
        aria-live="assertive"
        className={cn('flex gap-2', docked ? 'flex-wrap justify-end' : 'flex-col')}
      >
        {assertive.map((toast) => (
          <ToastCard key={toast.uid} toast={toast} onDismiss={onDismiss} docked={docked} />
        ))}
      </div>
    </section>
  );
}

const KIND_ICON = {
  info: <Info aria-hidden="true" className="size-icon-md text-feedback-info-text" />,
  success: <CircleCheck aria-hidden="true" className="size-icon-md text-feedback-success-text" />,
  error: <OctagonX aria-hidden="true" className="size-icon-md text-feedback-danger-text" />,
  'needs-you': <BrandIcon name="status-needs-you" className="text-status-needs-you-text" />,
} as const;

function ToastCard({
  toast,
  onDismiss,
  docked,
}: {
  readonly toast: ToastItem;
  readonly onDismiss: (uid: number) => void;
  readonly docked: boolean;
}) {
  const [held, setHeld] = useState(false);
  const persistent = isPersistent(toast);

  useEffect(() => {
    if (persistent || held) return;
    const timer = window.setTimeout(() => {
      onDismiss(toast.uid);
    }, TOAST_HOLD_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [persistent, held, onDismiss, toast.uid]);

  return (
    <div
      role={persistent ? 'alert' : 'status'}
      data-kind={toast.kind}
      onMouseEnter={() => {
        setHeld(true);
      }}
      onMouseLeave={() => {
        setHeld(false);
      }}
      onFocus={() => {
        setHeld(true);
      }}
      onBlur={() => {
        setHeld(false);
      }}
      className={cn(
        'pointer-events-auto flex items-start gap-3 rounded-(--esc-toast-radius) border bg-toast-bg p-toast-padding text-toast-text shadow-overlay',
        docked && 'w-toast-width max-w-full',
        toast.kind === 'needs-you' ? 'border-status-needs-you-base' : 'border-toast-border',
      )}
    >
      <span className="mt-0.5">{KIND_ICON[toast.kind]}</span>
      <div className="min-w-0 flex-1">
        <p className="text-body-strong">{toast.title}</p>
        {toast.description ? (
          <p className="text-small text-toast-meta-text">{toast.description}</p>
        ) : null}
        {toast.action ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-2"
            onClick={() => {
              toast.action?.onClick();
              onDismiss(toast.uid);
            }}
          >
            {toast.action.label}
          </Button>
        ) : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t('notif.toast.dismiss')}
        title={t('notif.toast.dismiss')}
        onClick={() => {
          onDismiss(toast.uid);
        }}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}
