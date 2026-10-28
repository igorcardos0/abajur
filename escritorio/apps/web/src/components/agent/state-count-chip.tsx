import { cn } from 'cn';

import { BrandIcon } from '@/components/ui/brand-icon';
import { t } from '@/lib/i18n';
import type { AgentUiStatus } from '@/lib/scene/types';

import { STATUS_SOFT, statusLabel } from './status-meta';

// StateCountChip (docs/design/ux/componentes.md section 3): "5 trabalhando" in the HUD. Clicking it filters the
// accessible list by that state (`aria-pressed`). Accessible name = `escritorio.hud.count`.
export interface StateCountChipProps {
  readonly status: AgentUiStatus;
  readonly count: number;
  readonly pressed?: boolean;
  readonly onClick?: () => void;
  readonly className?: string;
}

function StateCountChip({
  status,
  count,
  pressed = false,
  onClick,
  className,
}: StateCountChipProps) {
  const estado = statusLabel(status);
  return (
    <button
      type="button"
      data-status={status}
      aria-pressed={pressed}
      title={t('escritorio.list.filter.state', { estado })}
      onClick={onClick}
      className={cn(
        'inline-flex h-button-height-sm min-w-target-default shrink-0 items-center justify-center gap-chip-gap rounded-chip border px-chip-padding-x-md text-caption font-medium whitespace-nowrap transition-colors duration-(--esc-motion-duration-fast)',
        STATUS_SOFT[status],
        pressed && 'ring-2 ring-inset ring-focus-ring',
        className,
      )}
    >
      <BrandIcon name={`status-${status}`} size={16} />
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{t('escritorio.hud.count', { n: count, estado })}</span>
    </button>
  );
}

export { StateCountChip };
