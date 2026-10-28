// SEAM: owner sub A (docs/design/ux/componentes.md "InlineError"; props are kept stable). Subs B and C import it.
// Error of one region: what happened + effect, with "Tentar de novo". `role="alert"` is the default; pass
// `role="status"` when the error was not caused by an action of the user (docs/design/ux/componentes.md section 10).
import { OctagonX } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';

export interface InlineErrorProps {
  /** What happened + effect (microcopy). Never the raw `Problem.detail`. */
  readonly message: string;
  /** Shown as a button labelled `retryLabel` when given. */
  readonly onRetry?: () => void;
  readonly retryLabel?: string;
  readonly className?: string;
  readonly children?: ReactNode;
  readonly role?: 'alert' | 'status';
}

export function InlineError({
  message,
  onRetry,
  retryLabel,
  className,
  children,
  role = 'alert',
}: InlineErrorProps) {
  return (
    <div
      role={role}
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-banner-danger-border bg-banner-danger-bg p-banner-padding text-small text-banner-danger-text',
        className,
      )}
    >
      <OctagonX aria-hidden="true" className="size-icon-md shrink-0" />
      <p className="min-w-0 flex-1">{message}</p>
      {children}
      {onRetry ? (
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          {retryLabel ?? t('common.retry')}
        </Button>
      ) : null}
    </div>
  );
}
