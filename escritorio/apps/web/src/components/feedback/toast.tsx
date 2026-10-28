'use client';

// SEAM: owner sub A. In-app toast (docs/design/ux/componentes.md "Toast"; notificacoes.md: focused window = toast,
// unfocused = Windows notification, which is main-process work in O2). Subs B and C only call useToast().
//
// - Region "Notificacoes do app" at the bottom right, up to 3 stacked (the oldest non-persistent one leaves first).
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
import { tp } from '@/lib/format/pending-texts';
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
}

const ToastContext = createContext<ToastApi | null>(null);

const isPersistent = (toast: ToastInput) => toast.kind === 'error' || toast.kind === 'needs-you';
const isAssertive = isPersistent;

export function ToastProvider({ children }: { children: ReactNode }): ReactNode {
  const [toasts, setToasts] = useState<readonly ToastItem[]>([]);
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

  const api = useMemo<ToastApi>(() => ({ show }), [show]);
  const polite = toasts.filter((toast) => !isAssertive(toast));
  const assertive = toasts.filter(isAssertive);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <section
        aria-label={tp('shell.toasts.label')}
        className="pointer-events-none fixed right-gutter-page-compact bottom-gutter-page-compact z-(--esc-z-toast) flex w-toast-width max-w-[calc(100vw-2rem)] flex-col gap-2"
      >
        <div aria-live="polite" className="flex flex-col gap-2">
          {polite.map((toast) => (
            <ToastCard key={toast.uid} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
        <div aria-live="assertive" className="flex flex-col gap-2">
          {assertive.map((toast) => (
            <ToastCard key={toast.uid} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
      </section>
    </ToastContext.Provider>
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
}: {
  readonly toast: ToastItem;
  readonly onDismiss: (uid: number) => void;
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

export function useToast(): { readonly show: (toast: ToastInput) => void } {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}
