import { Bot, Terminal } from 'lucide-react';
import { cn } from 'cn';

import { t } from '@/lib/i18n';

import { NEUTRAL_CHIP } from './status-meta';

// OriginChip (docs/design/ux/componentes.md section 3): "Externa" (terminal icon) or "Hospedada" (bot icon).
export interface OriginChipProps {
  readonly origin: 'external' | 'hosted';
  readonly className?: string;
}

function OriginChip({ origin, className }: OriginChipProps) {
  const Icon = origin === 'hosted' ? Bot : Terminal;
  return (
    <span
      data-origin={origin}
      className={cn(
        'inline-flex h-chip-height-md w-fit items-center gap-chip-gap rounded-chip border px-chip-padding-x-md text-caption font-medium whitespace-nowrap',
        NEUTRAL_CHIP,
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-icon-sm" />
      {origin === 'hosted' ? t('predio.card.origin.hosted') : t('predio.card.origin.external')}
    </span>
  );
}

export { OriginChip };
