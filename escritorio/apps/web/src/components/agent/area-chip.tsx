import type { AgentArea } from '@escritorio/contracts';
import { cn } from 'cn';

import { BrandIcon } from '@/components/ui/brand-icon';

import { AREA_SOFT, AREA_SOLID, areaLabel } from './status-meta';

// AreaChip (docs/design/ux/componentes.md section 3): area of an agent. Always the `area-<id>` icon + the area name
// (the colour is reinforcement). Area and state never share a shape: the area is a label with its own icon.
//  - variant: 'soft' (default) or 'solid'; size: 'sm' | 'md'.
export interface AreaChipProps {
  readonly area: AgentArea;
  readonly variant?: 'soft' | 'solid';
  readonly size?: 'sm' | 'md';
  readonly className?: string;
}

function AreaChip({ area, variant = 'soft', size = 'md', className }: AreaChipProps) {
  return (
    <span
      data-area={area}
      className={cn(
        'inline-flex w-fit items-center gap-chip-gap rounded-chip border px-chip-padding-x-md text-caption font-medium whitespace-nowrap',
        size === 'sm' ? 'h-chip-height-sm' : 'h-chip-height-md',
        variant === 'solid' ? AREA_SOLID[area] : AREA_SOFT[area],
        className,
      )}
    >
      <BrandIcon name={`area-${area}`} size={16} />
      <span>{areaLabel(area)}</span>
    </span>
  );
}

export { AreaChip };
