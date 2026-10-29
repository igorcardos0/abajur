'use client';

import { resolveAgent } from '@escritorio/contracts';

import { t, type MessageKey } from '@/lib/i18n';
import { AGENT_GUIDES, type AgentGuide } from '@/lib/i18n/agent-guides.generated';
import type { AgentView } from '@/lib/scene/types';

// R29 (2026-10-29): the top of the agent panel says who the agent is ("Eu sou…", a short character) and how to use it.
// The guide comes from the agent itself: the <!-- abajur:guia --> block of its file in the team source, generated into
// agent-guides.generated.ts. Visitors get hand-written texts; "Claude Códigos" is the main thread of a session the user
// started in the Claude Code chat without /techlead (the user's own joke). App text only: nothing here comes from the
// agent at run time.

const GUIDE_FIELDS: readonly (keyof AgentGuide)[] = [
  'purpose',
  'howToAsk',
  'needs',
  'delivers',
  'tip',
];

/** The persona keys of an agent (catalog name or visitor kind). */
export function personaKeyOf(agent: Pick<AgentView, 'agentType' | 'isVisitor'>): string {
  if (!agent.isVisitor && agent.agentType !== null) return `persona.${agent.agentType}`;
  if (agent.agentType === null && !agent.isVisitor) return 'persona.techlead';
  const resolved = resolveAgent(agent.agentType);
  if (resolved.kind === 'visitor' && resolved.reason === 'main') return 'persona.visitor.main';
  if (resolved.kind === 'visitor' && resolved.reason === 'builtin')
    return 'persona.visitor.builtin';
  return 'persona.visitor.other';
}

function text(key: string): string | null {
  const value = t(key as MessageKey);
  return value === key ? null : value;
}

export function AgentIntro({ agent }: { readonly agent: AgentView }) {
  const key = personaKeyOf(agent);
  const intro = text(key);
  const traits = text(`${key}.traits`);
  const guide =
    !agent.isVisitor && agent.agentType !== null ? AGENT_GUIDES[agent.agentType] : undefined;
  const guideKey = agent.agentType === null && !agent.isVisitor ? 'techlead' : null;
  const resolvedGuide = guide ?? (guideKey === null ? undefined : AGENT_GUIDES[guideKey]);
  const visitorGuide = key === 'persona.visitor.main' ? text('persona.guide.visitor.main') : null;
  if (intro === null && resolvedGuide === undefined && visitorGuide === null) return null;
  return (
    <section aria-label={t('persona.section')} className="flex flex-col gap-2 text-small">
      {intro === null ? null : <p className="text-fg-primary">{intro}</p>}
      {traits === null ? null : <p className="text-caption text-fg-secondary">{traits}</p>}
      <details open className="rounded-card border border-card-border bg-card-bg px-3 py-2">
        <summary className="cursor-pointer text-small font-medium text-fg-strong">
          {t('persona.guide')}
        </summary>
        {resolvedGuide !== undefined ? (
          <dl className="mt-2 flex flex-col gap-2">
            {GUIDE_FIELDS.map((field) => (
              <div key={field} className="flex flex-col">
                <dt className="text-caption font-medium text-fg-secondary">
                  {t(`persona.guide.${field}` as MessageKey)}
                </dt>
                <dd className="text-small text-fg-primary">{resolvedGuide[field]}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-2 text-small text-fg-secondary">
            {visitorGuide ?? t('persona.guide.none')}
          </p>
        )}
      </details>
    </section>
  );
}
