'use client';

import { BrandIcon } from '@/components/ui/brand-icon';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { tpc } from '@/components/confirm/pending-texts';
import { formatExpiry } from '@/components/agent-panel/countdown';
import { formatClock } from '@/lib/format';
import { t } from '@/lib/i18n';

import { cardKindOf, type ThreadInteraction } from './interaction-model';
import type { AgentLabel } from './use-agent-labels';

// PendingList (docs/design/ux/componentes.md section 7): what is waiting for the user, one line each with the time it
// arrived and when it expires. Activating a line takes the focus to the card. The labels are fixed texts plus structural
// names (tool, catalog label); nothing the agent wrote.
export interface PendingListProps {
  readonly items: readonly ThreadInteraction[];
  readonly nowMs: number;
  readonly labelOf: (agentId: string | null) => AgentLabel;
  readonly onOpen: (requestId: string) => void;
}

function lineLabel(item: ThreadInteraction, labelOf: PendingListProps['labelOf']): string {
  switch (cardKindOf(item.interaction)) {
    case 'question':
      return t('console.question.title');
    case 'plan':
      return t('console.plan.title');
    case 'permission':
      return tpc('console.pending.kind.permission', {
        ferramenta: toSafeLabel(item.interaction.toolName, 40),
        agente: labelOf(item.interaction.agentId).label,
      });
  }
}

export function PendingList({ items, nowMs, labelOf, onOpen }: PendingListProps) {
  if (items.length === 0) {
    return <p className="text-small text-fg-secondary">{t('console.pending.empty')}</p>;
  }
  return (
    <ul className="flex flex-col gap-1">
      {items.map((item) => (
        <li key={item.interaction.requestId}>
          <button
            type="button"
            onClick={() => {
              onOpen(item.interaction.requestId);
            }}
            className="flex min-h-target-default w-full items-start gap-2 rounded-control px-2 py-1 text-left text-small hover:bg-surface-hover"
          >
            <BrandIcon
              name="status-needs-you"
              size={16}
              className="mt-0.5 text-status-needs-you-text"
            />
            <span className="flex min-w-0 flex-col">
              <span className="text-fg-strong">
                {lineLabel(item, labelOf)}
                <span className="text-caption text-fg-tertiary">
                  {` · ${formatClock(Date.parse(item.interaction.createdAt))}`}
                </span>
              </span>
              <span className="text-caption text-fg-secondary">
                {t('console.pending.expires', {
                  tempo: formatExpiry(Date.parse(item.interaction.expiresAt) - nowMs),
                })}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
