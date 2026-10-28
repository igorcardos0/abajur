// MetricTile (docs/design/ux/componentes.md): a label and a big number. A value that is `null` is "indisponível" with the
// reason a tooltip would give, linked by `aria-describedby`; it is never shown as 0 (premise P8).
import { cn } from 'cn';
import { useId, type ReactNode } from 'react';

import { t } from '@/lib/i18n';

export interface MetricTileProps {
  readonly label: string;
  /** The main figure; `null` = unavailable. */
  readonly value: string | null;
  /** Lines under the figure (tokens in/out/cache, error rate). */
  readonly details?: readonly string[];
  /** Why the value is unavailable (shown on hover and read by assistive technology). */
  readonly unavailableReason?: string;
  readonly className?: string;
  readonly children?: ReactNode;
}

export function MetricTile({
  label,
  value,
  details = [],
  unavailableReason,
  className,
  children,
}: MetricTileProps) {
  const reasonId = useId();
  const unavailable = value === null;
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'flex min-w-0 flex-col gap-stack-2xs rounded-card border border-card-border bg-card-bg p-metric-tile-padding',
        className,
      )}
    >
      <span className="text-caption text-metric-tile-label">{label}</span>
      {unavailable ? (
        <>
          <span
            className="text-title-2 text-metric-tile-unavailable"
            aria-describedby={unavailableReason === undefined ? undefined : reasonId}
            title={unavailableReason}
          >
            {t('metricas.unavailable')}
          </span>
          {unavailableReason === undefined ? null : (
            <span id={reasonId} className="sr-only">
              {unavailableReason}
            </span>
          )}
        </>
      ) : (
        <span className="text-title-2 text-metric-tile-value tabular-nums">{value}</span>
      )}
      {details.map((line) => (
        <span key={line} className="text-caption text-metric-tile-label tabular-nums">
          {line}
        </span>
      ))}
      {children}
    </div>
  );
}
