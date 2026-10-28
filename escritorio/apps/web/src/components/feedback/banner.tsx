import { Info, OctagonX, TriangleAlert, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';

// Banner (docs/design/ux/componentes.md section 2): global and local strips. Props:
//  - tone: 'info' | 'warning' | 'danger'; the icon reinforces it, the text always says the whole thing.
//  - action: one button on the right (e.g. "Instalar hooks").
//  - onDismiss: only for info/warning (danger strips have no dismiss).
//  - children: the full text (microcopy), never agent content.
export interface BannerProps {
  readonly tone: 'info' | 'warning' | 'danger';
  readonly children: ReactNode;
  readonly action?: { readonly label: string; readonly onClick: () => void };
  readonly onDismiss?: () => void;
  /** Indeterminate bar under the text (reading the spool, G6). */
  readonly busy?: boolean;
  readonly className?: string;
}

const TONE = {
  info: 'border-banner-info-border bg-banner-info-bg text-banner-info-text',
  warning: 'border-banner-warning-border bg-banner-warning-bg text-banner-warning-text',
  danger: 'border-banner-danger-border bg-banner-danger-bg text-banner-danger-text',
} as const;

const ICON = { info: Info, warning: TriangleAlert, danger: OctagonX } as const;

export function Banner({
  tone,
  children,
  action,
  onDismiss,
  busy = false,
  className,
}: BannerProps) {
  const Icon = ICON[tone];
  return (
    <div
      data-tone={tone}
      className={cn(
        'relative flex min-h-banner-min-height items-center gap-3 border-b px-banner-padding py-2 text-small',
        TONE[tone],
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-icon-md shrink-0" />
      <p className="min-w-0 flex-1">{children}</p>
      {action ? (
        <Button type="button" variant="secondary" size="sm" onClick={action.onClick}>
          {action.label}
        </Button>
      ) : null}
      {onDismiss && tone !== 'danger' ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t('global.dismiss')}
          title={t('global.dismiss')}
          onClick={onDismiss}
        >
          <X aria-hidden="true" />
        </Button>
      ) : null}
      {busy ? (
        <span
          aria-hidden="true"
          className="motion-safe-anim absolute inset-x-0 bottom-0 h-0.5 animate-pulse bg-progress-fill"
        />
      ) : null}
    </div>
  );
}
