import { cn } from 'cn';

import { t } from '@/lib/i18n';

import { AgentPortrait } from './agent-portrait';

// PortraitStack (docs/design/ux/componentes.md section 3): up to 6 portraits + "+N". A list with the name of each.
export interface PortraitStackItem {
  readonly key: string;
  readonly agentName: string;
  readonly label: string;
}

export interface PortraitStackProps {
  readonly items: readonly PortraitStackItem[];
  /** Total number of agents when more than `items` exist (shows "+N" with the rest). */
  readonly total?: number;
  readonly max?: number;
  readonly className?: string;
}

function PortraitStack({ items, total, max = 6, className }: PortraitStackProps) {
  const shown = items.slice(0, max);
  const rest = Math.max(0, (total ?? items.length) - shown.length);
  return (
    <ul className={cn('flex items-center -space-x-1', className)}>
      {shown.map((item) => (
        <li key={item.key} className="flex">
          <AgentPortrait agentName={item.agentName} label={item.label} />
        </li>
      ))}
      {rest > 0 ? (
        <li className="ml-2 text-caption text-fg-secondary">
          {t('predio.card.more-agents', { n: rest })}
        </li>
      ) : null}
    </ul>
  );
}

export { PortraitStack };
