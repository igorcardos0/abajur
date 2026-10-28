'use client';

import { resolveAgent } from '@escritorio/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { toSafeLabel } from '@/components/untrusted/sanitize';
import { t } from '@/lib/i18n';
import { useEscritorio } from '@/lib/ipc';

// Who asked: the catalog label and technical name of the agent behind a request, found from its `agent_start` event (the
// pending request only carries the `agentId`; one small read per agent, started when the request shows up). `null` is the
// main thread (the TechLead). An agent outside the catalog is a visitor and is told apart by the type, which is shown in mono
// (README section 8 item 8). Until the read finishes the label is `known: false` and the card shows no origin line, so a
// request is never attributed to the wrong agent, not even for a moment.
export interface AgentLabel {
  readonly label: string;
  /** Technical name, or `null` for the main thread / not known. */
  readonly name: string | null;
  readonly visitor: boolean;
  readonly known: boolean;
}

export function useAgentLabels(
  sessionId: string,
  agentIds: readonly (string | null)[],
): (agentId: string | null) => AgentLabel {
  const api = useEscritorio();
  /** agentId -> `agent_type`; an empty string when the agent is not in the timeline (shown as a visitor). */
  const [types, setTypes] = useState<ReadonlyMap<string, string>>(new Map());
  const asked = useRef(new Set<string>());

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    for (const agentId of agentIds) {
      if (agentId === null || asked.current.has(agentId)) continue;
      asked.current.add(agentId);
      void api
        .getSessionTimeline({ sessionId, agentId, kinds: ['agent_start'], limit: 1 })
        .then((result) => {
          if (!mounted.current) return;
          const type = result.ok ? (result.data.items[0]?.agent_type ?? '') : '';
          setTypes((current) => new Map(current).set(agentId, type));
        });
    }
  }, [api, sessionId, agentIds]);

  return useCallback(
    (agentId: string | null): AgentLabel => {
      if (agentId === null) {
        return { label: resolveAgent('techlead').label, name: null, visitor: false, known: true };
      }
      const type = types.get(agentId);
      if (type === undefined) {
        return { label: t('escritorio.visitor.label'), name: null, visitor: true, known: false };
      }
      if (type === '') {
        return { label: t('escritorio.visitor.label'), name: null, visitor: true, known: true };
      }
      const resolved = resolveAgent(type);
      return {
        label: toSafeLabel(resolved.label, 40),
        name: toSafeLabel(type, 60),
        visitor: resolved.kind === 'visitor',
        known: true,
      };
    },
    [types],
  );
}

/** "Pedido de UI · frontend-ui", or "Pedido de um visitante · general-purpose"; `null` until the agent is known. */
export function originLine(agent: AgentLabel): string | null {
  if (!agent.known) return null;
  if (agent.visitor) return t('console.permission.from.visitor', { tipo: agent.name ?? '' });
  return t('console.permission.from', { rotulo: agent.label, nome: agent.name ?? agent.label });
}
