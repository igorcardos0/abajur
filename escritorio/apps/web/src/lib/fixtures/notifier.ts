// Notifications the main would raise from the events (docs/design/ux/notificacoes.md): "precisa de você", "onda
// concluída", "erro" (three failures in a row) and "entregue" (session end). Only for events that become visible while the
// API lives, never for the history that was already there.
import { resolveAgent, type NormalizedEvent } from '@escritorio/contracts';

import type { Bus } from './bus';
import type { FixtureClock } from './clock';
import { t } from '@/lib/i18n';
import type { SessionRecord, World } from './world';

type Kind = 'needs_you' | 'wave_done' | 'error' | 'delivered';
/** v1.2 (L-12): the subkinds the main sends (apps/desktop/src/main/notifications/templates.ts `TEMPLATE_KIND`). */
type Subkind = 'permission' | 'question' | 'plan' | 'repeated';

interface Tracker {
  readonly leadsOpen: Set<string>;
  waveStarted: boolean;
  readonly consecutiveErrors: Map<string, number>;
}

const AREA_LABELS: Readonly<Record<string, string>> = {
  techlead: 'TechLead',
  frontend: 'Frontend',
  backend: 'Backend',
  dados: 'Dados',
  infra: 'Infra',
  design: 'Design',
  qa: 'QA',
  seguranca: 'Segurança',
  mobile: 'Mobile',
};

export interface Notifier {
  handle(session: SessionRecord, events: readonly NormalizedEvent[]): void;
}

/**
 * @param systemSound whether Windows would play its own sound now (the main sets it when the app window is not focused;
 *   the adapter follows `scenario.windowFocused`).
 */
export function createNotifier(
  bus: Bus,
  clock: FixtureClock,
  newId: () => string,
  world: () => World,
  systemSound: () => boolean = () => false,
): Notifier {
  const trackers = new WeakMap<SessionRecord, Tracker>();

  const trackerOf = (session: SessionRecord): Tracker => {
    let tracker = trackers.get(session);
    if (tracker === undefined) {
      tracker = { leadsOpen: new Set(), waveStarted: false, consecutiveErrors: new Map() };
      trackers.set(session, tracker);
    }
    return tracker;
  };

  function raise(session: SessionRecord, kind: Kind, body: string, subkind?: Subkind): void {
    const project = world().projects.get(session.projectId);
    bus.emit('onNotification', {
      notificationId: newId(),
      kind,
      ...(subkind === undefined ? {} : { subkind }),
      sessionId: session.id,
      title: (project?.name ?? t('notif.visitor')).slice(0, 200),
      body: body.slice(0, 500),
      systemSound: systemSound(),
      createdAt: new Date(clock.now()).toISOString(),
    });
  }

  function who(event: NormalizedEvent): { agente: string; area: string } {
    const resolved = resolveAgent(
      event.agent_type ?? (event.agent_id === undefined ? 'techlead' : null),
    );
    if (resolved.kind === 'visitor') return { agente: t('notif.visitor'), area: 'Visitante' };
    return { agente: resolved.label, area: AREA_LABELS[resolved.area] ?? resolved.area };
  }

  return {
    handle(session, events) {
      const tracker = trackerOf(session);
      for (const event of events) {
        const key = event.agent_id ?? 'main';
        switch (event.kind) {
          case 'question':
            raise(session, 'needs_you', t('notif.needs-you.question', who(event)), 'question');
            break;
          case 'permission_request':
            if (event.tool === 'ExitPlanMode')
              raise(session, 'needs_you', t('notif.needs-you.plan'), 'plan');
            else if (session.origin === 'hosted')
              raise(
                session,
                'needs_you',
                t('notif.needs-you.permission', who(event)),
                'permission',
              );
            // An external session asks in its own terminal: the main sends it without a subkind.
            else raise(session, 'needs_you', t('notif.needs-you.external', who(event)));
            break;
          case 'tool_error': {
            const count = (tracker.consecutiveErrors.get(key) ?? 0) + 1;
            tracker.consecutiveErrors.set(key, count);
            if (count === 3)
              raise(session, 'error', t('notif.error.repeated', who(event)), 'repeated');
            break;
          }
          case 'tool_end':
            tracker.consecutiveErrors.delete(key);
            break;
          case 'agent_start':
            if (event.agent_type?.startsWith('lead-') === true && event.agent_id !== undefined) {
              tracker.leadsOpen.add(event.agent_id);
              tracker.waveStarted = true;
            }
            break;
          case 'agent_end':
            if (
              event.agent_id !== undefined &&
              tracker.leadsOpen.delete(event.agent_id) &&
              tracker.leadsOpen.size === 0 &&
              tracker.waveStarted
            ) {
              tracker.waveStarted = false;
              raise(session, 'wave_done', t('notif.wave-done'));
            }
            break;
          case 'session_end':
            raise(session, 'delivered', t('notif.delivered'));
            break;
          default:
            break;
        }
      }
    },
  };
}
