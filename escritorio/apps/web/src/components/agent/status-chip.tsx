import { cn } from 'cn';

import { BrandIcon } from '@/components/ui/brand-icon';
import type { AgentUiStatus } from '@/lib/scene/types';

import { NEUTRAL_CHIP, STATUS_DOT, STATUS_SOFT, statusLabel } from './status-meta';

// StatusChip (docs/design/ux/componentes.md section 3): state of an agent or a session. Always icon + text, the
// colour only reinforces it. Props:
//  - status: the `status-<id>` icon and token family (working, thinking, idle, error, paused, stopped, needs-you,
//    delivered).
//  - label: overrides the default PT-BR state name (session chips use "Ativa", "Parada"...).
//  - since: "3 min" appended as "· 3 min".
//  - variant: 'soft' (default) or 'dot' (dense: coloured dot + label, no box).
//  - neutral: grey box (ended sessions) while keeping the icon.
export interface StatusChipProps {
  readonly status: AgentUiStatus;
  readonly label?: string;
  readonly since?: string;
  readonly variant?: 'soft' | 'dot';
  readonly neutral?: boolean;
  readonly size?: 'sm' | 'md';
  readonly className?: string;
}

function StatusChip({
  status,
  label,
  since,
  variant = 'soft',
  neutral = false,
  size = 'md',
  className,
}: StatusChipProps) {
  const text = label ?? statusLabel(status);
  const content = (
    <>
      {variant === 'dot' ? (
        <span
          aria-hidden="true"
          className={cn('size-chip-dot-size rounded-pill', STATUS_DOT[status])}
        />
      ) : (
        <BrandIcon name={`status-${status}`} size={16} />
      )}
      <span>{since ? `${text} · ${since}` : text}</span>
    </>
  );
  if (variant === 'dot') {
    return (
      <span
        data-status={status}
        className={cn(
          'inline-flex items-center gap-chip-gap text-caption text-fg-secondary',
          className,
        )}
      >
        {content}
      </span>
    );
  }
  return (
    <span
      data-status={status}
      className={cn(
        'inline-flex w-fit items-center gap-chip-gap rounded-chip border px-chip-padding-x-md text-caption font-medium whitespace-nowrap',
        size === 'sm' ? 'h-chip-height-sm' : 'h-chip-height-md',
        neutral ? NEUTRAL_CHIP : STATUS_SOFT[status],
        className,
      )}
    >
      {content}
    </span>
  );
}

export { StatusChip };
