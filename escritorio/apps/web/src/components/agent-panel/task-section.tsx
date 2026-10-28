'use client';

import { useMemo } from 'react';

import { MarkdownView } from '@/components/untrusted/markdown-view';
import { openExternal } from '@/components/untrusted/open-external';
import { UntrustedContent } from '@/components/untrusted/untrusted-content';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { t } from '@/lib/i18n';
import type { AgentView } from '@/lib/scene/types';
import type { NormalizedEvent } from '@escritorio/contracts';

import { taskOf } from './model';
import { SectionEmpty } from './section-parts';

// "Tarefa" (painel-agente.md section 4): the description and the briefing of the `Agent` call of the parent that launched
// this agent. Both are agent-written, so both live in `UntrustedContent` with the origin built from the parent's catalog
// label; the heading above the description is app text.
export interface TaskSectionProps {
  readonly agent: AgentView;
  readonly parentLabel: string;
  /** Every event of the session up to the clock position. */
  readonly events: readonly NormalizedEvent[];
}

export function TaskSection({ agent, parentLabel, events }: TaskSectionProps) {
  const task = useMemo(
    () => taskOf(events, agent.agentId, agent.agentType),
    [events, agent.agentId, agent.agentType],
  );
  const parent = toSafeLabel(parentLabel, 40);
  if (agent.agentId === null) return <SectionEmpty text={t('painel.task.main')} />;
  if (task === null || (task.description === null && task.briefing === null)) {
    return <SectionEmpty text={t('painel.task.empty')} />;
  }
  return (
    <div className="flex flex-col gap-3">
      {task.description !== null ? (
        <div className="flex flex-col gap-1">
          <p className="text-caption text-fg-secondary">
            {t('painel.task.description.source', { pai: parent })}
          </p>
          <UntrustedContent
            origin={{ kind: 'agent-text', agent: parent }}
            text={task.description}
          />
        </div>
      ) : null}
      {task.briefing !== null ? (
        <UntrustedContent origin={{ kind: 'briefing', agent: parent }}>
          <MarkdownView source={task.briefing} onOpenExternal={openExternal} />
        </UntrustedContent>
      ) : null}
    </div>
  );
}
