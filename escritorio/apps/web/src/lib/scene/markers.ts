// Timeline markers of the replay (docs/design/ux/replay.md §4): arrival, delivery, error, permission/question, user action
// and wave. Built one event at a time while the events load, so opening a long session never needs a second pass. The label
// is composed by the app (agent label + tool + microcopy), never from tool content.
import { resolveAgent, type NormalizedEvent, type UserAction } from '@escritorio/contracts';

import { t } from '@/lib/i18n';

import type { TimelineMarker } from './types';

const CLOCK = new Intl.DateTimeFormat('pt-BR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** "09:52:04" in the local time zone. */
export function clockLabel(epochMs: number): string {
  return CLOCK.format(new Date(epochMs));
}

const ACTION_VERB: Partial<Record<UserAction, string>> = {
  message: 'avisou',
  pause: 'pausou',
  resume: 'retomou',
  stop_agent: 'parou',
  stop_session: 'parou',
  approve_once: 'liberou',
  approve_session: 'liberou',
  deny: 'negou',
  answer_question: 'respondeu',
};

interface OpenCall {
  readonly callerKey: string;
  readonly subagentType: string;
}

export interface MarkerBuilder {
  /**
   * The markers `event` makes (none for most events; the closing of a wave adds a second one). `firstMs` = ts of the
   * session's first event.
   */
  add(event: NormalizedEvent, firstMs: number): TimelineMarker[];
}

export function createMarkerBuilder(): MarkerBuilder {
  const types = new Map<string, string>();
  const parents = new Map<string, string>();
  const openCalls: OpenCall[] = [];
  let mainIsTechlead = true;
  // Waves (docs/dados/metricas.md M-04): a wave is a run of overlapping calls of the main thread to leads. It ends when the
  // last of them ends. Followed one event at a time, so opening a long session never pays for a second pass.
  const openLeadCalls = new Set<string>();
  let waveIndex = 0;
  let waveActive = false;

  const nameOf = (key: string): string => types.get(key) ?? (key === 'main' ? 'techlead' : key);
  const labelOf = (key: string): string => {
    if (key === 'main') return mainIsTechlead ? 'TechLead' : resolveAgent(undefined).label;
    const type = types.get(key);
    if (type === undefined) return t('notif.visitor');
    const resolved = resolveAgent(type);
    return resolved.label;
  };

  const addOne = (event: NormalizedEvent, firstMs: number): TimelineMarker | null => {
    const key = event.agent_id ?? 'main';
    if (event.agent_type !== undefined && event.agent_type !== '' && event.agent_id !== undefined) {
      types.set(event.agent_id, event.agent_type);
    }
    const at = Date.parse(event.ts);
    const hora = clockLabel(at);
    const make = (
      kind: TimelineMarker['kind'],
      label: string,
      agentKey: string | null = key,
    ): TimelineMarker => ({
      id: event.event_id,
      kind,
      atMs: Math.max(0, at - firstMs),
      agentKey,
      label,
    });

    switch (event.kind) {
      case 'prompt':
        if (event.agent_id === undefined && /^\s*\/\S/.test(event.target ?? '')) {
          mainIsTechlead = /^\s*\/techlead\b/.test(event.target ?? '');
        }
        return null;
      case 'tool_start':
        if ((event.tool === 'Agent' || event.tool === 'Task') && event.target !== undefined) {
          openCalls.push({ callerKey: key, subagentType: event.target });
        }
        return null;
      case 'agent_start': {
        if (event.agent_id === undefined) return null;
        const callIndex = openCalls.findIndex((c) => c.subagentType === event.agent_type);
        const call = callIndex >= 0 ? openCalls.splice(callIndex, 1)[0] : undefined;
        if (call !== undefined) parents.set(event.agent_id, call.callerKey);
        const resolved = resolveAgent(event.agent_type);
        if (resolved.kind === 'visitor' && resolved.reason === 'internal') return null;
        return make(
          'spawn',
          t('replay.marker.spawn', {
            hora,
            rotulo: labelOf(key),
            nome: event.agent_type ?? labelOf(key),
          }),
        );
      }
      case 'agent_end': {
        const report = event.payload.last_assistant_message;
        if (typeof report !== 'string' || report === '') return null;
        const parent = parents.get(key) ?? 'main';
        return make(
          'delivered',
          t('replay.marker.delivered', { hora, rotulo: labelOf(key), pai: nameOf(parent) }),
        );
      }
      case 'tool_error':
        return make(
          'error',
          t('replay.marker.error', { hora, ferramenta: event.tool ?? '?', nome: nameOf(key) }),
        );
      case 'permission_request':
        return make(
          'permission',
          t('replay.marker.permission', { hora, ferramenta: event.tool ?? '?' }),
        );
      case 'question':
        return make('permission', t('replay.marker.question', { hora, rotulo: labelOf(key) }));
      case 'user_action': {
        const counts =
          event.action === 'message' ? event.outcome === 'queued' : event.outcome === 'applied';
        const verb = ACTION_VERB[event.action];
        if (!counts || verb === undefined) return null;
        return make(
          'user-action',
          t('replay.marker.user-action', { hora, acao: verb, rotulo: labelOf(key) }),
        );
      }
      default:
        return null;
    }
  };

  /** Follows the calls of the main thread to leads; returns the wave that just ended, if any. */
  const followWaves = (event: NormalizedEvent, firstMs: number): TimelineMarker | null => {
    if (event.agent_id !== undefined || event.tool_use_id === undefined) return null;
    if (event.kind === 'tool_start' && (event.tool === 'Agent' || event.tool === 'Task')) {
      const target = resolveAgent(event.target);
      if (target.kind === 'team' && target.role === 'lead') {
        openLeadCalls.add(event.tool_use_id);
        waveActive = true;
      }
      return null;
    }
    if (
      (event.kind === 'tool_end' || event.kind === 'tool_error') &&
      openLeadCalls.delete(event.tool_use_id)
    ) {
      if (openLeadCalls.size > 0 || !waveActive) return null;
      waveActive = false;
      waveIndex += 1;
      return waveMarker('O', waveIndex, Date.parse(event.ts), firstMs);
    }
    return null;
  };

  return {
    add(event, firstMs) {
      const marker = addOne(event, firstMs);
      const wave = followWaves(event, firstMs);
      return [...(marker === null ? [] : [marker]), ...(wave === null ? [] : [wave])];
    },
  };
}

/** The marker of a finished wave (the last call to a lead of the wave came back). */
export function waveMarker(
  id: string,
  index: number,
  endMs: number,
  firstMs: number,
): TimelineMarker {
  return {
    id: `wave-${id}-${String(index)}`,
    kind: 'wave',
    atMs: Math.max(0, endMs - firstMs),
    agentKey: null,
    label: t('replay.marker.wave', { hora: clockLabel(endMs), n: index }),
  };
}
