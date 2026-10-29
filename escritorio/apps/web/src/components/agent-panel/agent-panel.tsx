'use client';

// SEAM: owner sub C (panel of the agent, docs/design/ux/painel-agente.md). Sub A mounts it next to / over the scene
// in the office page and in the replay page; it never reaches into its internals.
import { resolveAgent } from '@escritorio/contracts';
import { X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';

import { Banner } from '@/components/feedback/banner';
import { useToast } from '@/components/feedback/toast';
import { LiveRegion, useAnnouncer } from '@/components/feedback/use-announcer';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { AgentPortrait } from '@/components/agent/agent-portrait';
import { AreaChip } from '@/components/agent/area-chip';
import { StatusChip } from '@/components/agent/status-chip';
import { statusLabel } from '@/components/agent/status-meta';
import { replayHref, sessionHref } from '@/components/shell/routes';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { formatClock, formatSince } from '@/lib/format';
import { useNow } from '@/lib/format/use-now';
import { t } from '@/lib/i18n';
import { useConnectionState, useIpcLink } from '@/lib/ipc';
import type { AgentView, SceneController } from '@/lib/scene/types';

import { ControlBar } from './control-bar';
import { controlGate } from './control-gate';
import {
  MESSAGE_LIMIT,
  controlKey,
  retryAfterMs,
  updateControl,
  useAgentControl,
} from './control-store';
import { FilesSection } from './files-section';
import { MessageComposer } from './message-composer';
import { MessagesList, mergeMessages } from './messages-list';
import { MetricsSection } from './metrics-section';
import { agentEnded, buildTimeline, eventsOfAgent, touchedFiles, trailRows } from './model';
import { PauseCounter, WARN_BEFORE_MS, remainingMs } from './pause-counter';
import { ReportSection } from './report-section';
import { SectionLoading } from './section-parts';
import { TaskSection } from './task-section';
import { AgentIntro } from './agent-intro';
import { TimelineSection } from './timeline-section';
import { TrailSection, visibleTrail } from './trail-section';
import { useAgentControls } from './use-agent-controls';
import { useControlSync } from './use-control-sync';
import { useMessageSync } from './use-message-sync';
import { useSessionInfo } from './use-session-info';
import { useTick } from './use-tick';
import { formatCountdown } from './countdown';

export interface AgentPanelProps {
  readonly sessionId: string;
  readonly controller: SceneController;
  /** `replay`: read-only (agent controls are disabled everywhere, docs/design/ux/replay.md section 6). */
  readonly mode: 'live' | 'replay';
  /** `side`: column next to the scene (standard/wide). `drawer`: overlay (compact width). */
  readonly layout: 'side' | 'drawer';
  readonly onClose: () => void;
}

type SectionId = 'task' | 'timeline' | 'files' | 'report' | 'metrics' | 'trail';

export function AgentPanel({
  sessionId,
  controller,
  mode,
  layout,
  onClose,
}: AgentPanelProps): ReactNode {
  const agent = controller.agents.find((a) => a.key === controller.selectedKey) ?? null;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const present = agent !== null;
  // The focus starts on the title (never on an action button, acessibilidade.md section 2). A drawer (Radix) moves the
  // focus into itself on open, so the title takes it right after.
  useEffect(() => {
    if (!present) return;
    const timer = window.setTimeout(() => {
      titleRef.current?.focus();
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [present]);
  if (agent === null) return null;
  return (
    <PanelBody
      key={agent.key}
      agent={agent}
      sessionId={sessionId}
      controller={controller}
      mode={mode}
      layout={layout}
      onClose={onClose}
      titleRef={titleRef}
    />
  );
}

function leadLabelOf(agent: AgentView): string {
  const lead = agent.catalog?.lead;
  return lead === null || lead === undefined ? '' : resolveAgent(lead).label;
}

function roleText(agent: AgentView): string {
  if (agent.isVisitor) {
    const resolved = resolveAgent(agent.agentType);
    const reason = resolved.kind === 'visitor' ? resolved.reason : 'unknown';
    const motivo =
      reason === 'builtin'
        ? t('escritorio.visitor.reason.builtin')
        : reason === 'internal'
          ? t('escritorio.visitor.reason.internal')
          : reason === 'main'
            ? t('escritorio.visitor.reason.main')
            : reason === 'plugin'
              ? t('escritorio.visitor.reason.plugin')
              : t('escritorio.visitor.reason.unknown');
    return t('painel.role.visitor', { motivo });
  }
  if (agent.role === 'techlead') return t('painel.role.techlead');
  if (agent.role === 'lead') return t('painel.role.lead');
  return t('painel.role.sub', { lead: leadLabelOf(agent) });
}

interface PanelBodyProps extends AgentPanelProps {
  readonly agent: AgentView;
  readonly titleRef: React.RefObject<HTMLHeadingElement | null>;
}

function PanelBody({
  agent,
  sessionId,
  controller,
  mode,
  layout,
  onClose,
  titleRef,
}: PanelBodyProps) {
  const titleId = useId();
  const router = useRouter();
  const toast = useToast();
  const info = useSessionInfo(sessionId);
  const connection = useConnectionState();
  const link = useIpcLink();
  const now = useNow(30_000);
  const storeKey = controlKey(sessionId, agent.key);
  const control = useAgentControl(storeKey);
  const announcer = useAnnouncer(0, (messages) => messages[messages.length - 1] ?? '');
  const controls = useAgentControls({
    sessionId,
    agentId: agent.agentId,
    storeKey,
    announce: announcer.announce,
  });
  const [mountedAt] = useState(() => Date.now());
  const [composer, setComposer] = useState<{ open: boolean; seed: string; serial: number }>({
    open: false,
    seed: '',
    serial: 0,
  });
  const [sections, setSections] = useState<SectionId[]>(['task']);
  const messageButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);

  const label = toSafeLabel(agent.label, 40);
  const hosted = info.status === 'found' && info.session.origin === 'hosted';
  const agentEvents = useMemo(
    () => eventsOfAgent(controller.events, agent.agentId),
    [controller.events, agent.agentId],
  );
  const ended = useMemo(
    () => agentEnded(controller.events, agent.agentId),
    [controller.events, agent.agentId],
  );
  const timeline = useMemo(() => buildTimeline(agentEvents), [agentEvents]);
  const files = useMemo(() => touchedFiles(agentEvents), [agentEvents]);
  const trail = useMemo(() => visibleTrail(trailRows(agentEvents)), [agentEvents]);
  const trailAll = useMemo(() => trailRows(agentEvents), [agentEvents]);

  const sessionStatus = info.status === 'found' ? info.session.status : null;
  const gate = controlGate({
    mode,
    origin: info.status === 'found' ? info.session.origin : null,
    sessionStatus,
    connection,
    agentEnded: ended !== null,
    link,
  });
  const sessionOver = sessionStatus === 'ended' || sessionStatus === 'stopped';
  const agentGone = ended !== null || sessionOver;

  const { pause } = control;
  const limitedNow = control.sentAtMs.length >= MESSAGE_LIMIT;
  const tick = useTick(pause !== null || limitedNow);
  const retrySeconds = Math.ceil(retryAfterMs(control, tick) / 1000);
  const remaining = pause === null ? 0 : remainingMs(pause, tick);
  const warning = pause !== null && remaining <= WARN_BEFORE_MS;
  const halted = control.stopped;
  const paused = pause !== null || (agent.status === 'paused' && !halted);

  // The same announcement can come from two places (the push of the main and the local clock): say it once.
  const lastSaid = useRef<{ text: string; atMs: number }>({ text: '', atMs: 0 });
  const sayOnce = useCallback(
    (text: string, toastId?: string) => {
      const at = Date.now();
      if (lastSaid.current.text === text && at - lastSaid.current.atMs < 5_000) return;
      lastSaid.current = { text, atMs: at };
      if (toastId !== undefined) toast.show({ kind: 'info', title: text, id: toastId });
      announcer.announce(text);
    },
    [toast, announcer],
  );

  // Pause and stop come from the main (L-06): read when the panel opens and followed by push, including the automatic release.
  useControlSync({
    sessionId,
    agentId: agent.agentId,
    storeKey,
    enabled: mode === 'live',
    onAutoReleased: () => {
      sayOnce(t('painel.pause.released'), 'painel-released');
    },
    onStoppedElsewhere: () => {
      sayOnce(t('painel.stop.done'));
    },
  });

  // The pause frees itself at its limit (painel-agente.md section 5.2). The main says so (`onControlState` and the notice);
  // the local clock only keeps the counter from sitting at zero if the push is late.
  useEffect(() => {
    if (pause === null || tick < pause.expiresAtMs) return;
    updateControl(storeKey, (current) => ({ ...current, pause: null }));
    if (pause.expiresAtMs >= mountedAt) sayOnce(t('painel.pause.released'), 'painel-released');
  }, [pause, tick, storeKey, mountedAt, sayOnce]);

  // The delivery status of a message arrives by push (announced once); the ones still open when the panel opens are read again.
  useMessageSync(storeKey, announcer.announce);

  const rows = useMemo(
    () => mergeMessages(control.messages, trailAll, agentGone),
    [control.messages, trailAll, agentGone],
  );

  const openComposer = useCallback((seed: string) => {
    setComposer((current) => ({ open: true, seed, serial: current.serial + 1 }));
  }, []);
  const closeComposer = useCallback(() => {
    setComposer((current) => ({ ...current, open: false }));
    window.setTimeout(() => {
      messageButton.current?.focus();
    }, 0);
  }, []);

  const onStop = (): void => {
    void controls.stop().then((cancelled) => {
      if (cancelled) stopButton.current?.focus();
    });
  };

  const loading = useDelayedFlag(controller.status === 'loading');
  const stillLoading = controller.status === 'loading';
  const sectionBody = (id: SectionId, render: () => ReactNode): ReactNode =>
    stillLoading ? loading ? <SectionLoading /> : null : sections.includes(id) ? render() : null;

  const status = control.stopped ? 'stopped' : paused ? 'paused' : agent.status;
  const sinceMs = Math.max(0, now - agent.statusSinceMs);
  const stateText = control.stopping
    ? t('painel.stop.stopping')
    : t('painel.state-since', { estado: statusLabel(status), tempo: formatSince(sinceMs) });
  const instance = agent.instance ?? 1;
  const title = instance > 1 ? t('painel.instance', { rotulo: label, n: instance }) : label;
  const technical = agent.agentType === null ? null : toSafeLabel(agent.agentType, 60);
  const needsConsole = agent.needsYou !== null && hosted;
  const needsExternal = agent.needsYou !== null && info.status === 'found' && !hosted;

  const composerReason = gate.kind === 'blocked' ? gate.reason : null;

  return (
    <aside
      aria-labelledby={titleId}
      data-layout={layout}
      data-mode={mode}
      className="flex h-full min-h-0 w-full flex-col bg-panel-bg text-fg-primary"
    >
      <div className="flex shrink-0 flex-col gap-3 border-b border-panel-border p-panel-padding">
        <header className="flex items-start gap-3">
          <AgentPortrait
            agentName={agent.agentType ?? 'techlead'}
            label={label}
            size="md"
            decorative
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2
              id={titleId}
              ref={titleRef}
              tabIndex={-1}
              className="text-title-2 text-fg-strong outline-none focus-visible:underline"
            >
              {title}
            </h2>
            <p className="text-small text-fg-secondary">
              {technical === null ? null : (
                <>
                  <span className="font-mono text-mono">{technical}</span>
                  {' · '}
                </>
              )}
              {roleText(agent)}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {agent.area === null ? null : <AreaChip area={agent.area} />}
              <StatusChip status={status} label={stateText} />
            </div>
            {agent.actionText === null ? null : (
              <p className="text-small text-fg-primary">{agent.actionText}</p>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('painel.close')}
            title={t('painel.close')}
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </Button>
        </header>

        {/* R29: who the agent is and how to use it (the guide comes from the agent file of the team). */}
        <AgentIntro agent={agent} />

        {gate.kind === 'readonly' ? (
          <p className="text-small text-fg-secondary">{t('replay.panel.readonly')}</p>
        ) : null}
        {gate.kind === 'closed' ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-fg-secondary">
            <p>
              {ended === null
                ? t('painel.control.unavailable.session-ended')
                : t('painel.ended', { hora: formatClock(ended.endedAtMs) })}
            </p>
            <Link
              href={replayHref(sessionId)}
              className="text-fg-link underline underline-offset-2 hover:text-fg-link-hover"
            >
              {t('painel.ended.replay')}
            </Link>
          </div>
        ) : null}
        {gate.kind === 'open' || gate.kind === 'blocked' ? (
          <ControlBar
            agentLabel={label}
            blockedReason={gate.kind === 'blocked' ? gate.reason : null}
            paused={paused}
            busy={controls.busy}
            composerOpen={composer.open}
            halted={halted}
            stoppingText={control.stopping ? t('painel.stop.stopping') : null}
            lastMaxPauseMs={control.lastMaxPauseMs}
            onMessage={() => {
              openComposer('');
            }}
            onPause={() => {
              void controls.pause();
            }}
            onResume={() => {
              void controls.resume();
            }}
            onStop={onStop}
            messageRef={messageButton}
            stopRef={stopButton}
          />
        ) : null}
        {halted ? <p className="text-small text-fg-secondary">{t('painel.stop.done')}</p> : null}
        {pause !== null && (gate.kind === 'open' || gate.kind === 'blocked') ? (
          <PauseCounter
            pause={pause}
            nowMs={tick}
            onStop={onStop}
            stopDisabled={gate.kind === 'blocked' || controls.busy === 'stop'}
          />
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-stack-md p-panel-padding">
          {needsConsole ? (
            <Banner
              tone="warning"
              action={{
                label: t('painel.action.open-console'),
                onClick: () => {
                  router.push(sessionHref(sessionId, 'console', { focusPending: true }));
                },
              }}
              className="rounded-card border"
            >
              {t('painel.needs-you.hosted')}
            </Banner>
          ) : null}
          {needsExternal ? (
            <Banner tone="warning" className="rounded-card border">
              {t('painel.needs-you.external')}
            </Banner>
          ) : null}

          {composer.open && (gate.kind === 'open' || gate.kind === 'blocked') && !halted ? (
            <MessageComposer
              key={composer.serial}
              label={t('painel.message.label', { rotulo: label })}
              placeholder={t('painel.message.placeholder', { rotulo: label })}
              hint={t('painel.message.hint')}
              {...(hosted ? {} : { hintDetail: t('painel.message.hint.external') })}
              blockedReason={composerReason}
              sending={controls.sending}
              rateLimitSeconds={retrySeconds}
              initialText={composer.seed}
              autoFocus
              onClose={closeComposer}
              onSend={async (text) => {
                const sent = await controls.send(text);
                if (sent) closeComposer();
                return sent;
              }}
            />
          ) : null}

          <MessagesList
            rows={rows}
            agentGone={agentGone}
            onResend={(text) => {
              openComposer(text);
            }}
          />

          <Accordion
            type="multiple"
            value={sections}
            onValueChange={(next) => {
              setSections(next as SectionId[]);
            }}
          >
            <AccordionItem value="task">
              <AccordionTrigger>{t('painel.section.task')}</AccordionTrigger>
              <AccordionContent>
                {sectionBody('task', () => (
                  <TaskSection
                    agent={agent}
                    parentLabel={parentLabelOf(controller, agent)}
                    events={controller.events}
                  />
                ))}
              </AccordionContent>
            </AccordionItem>
            <AccordionItem value="timeline">
              <AccordionTrigger>
                {t('painel.section.timeline', { n: timeline.length })}
              </AccordionTrigger>
              <AccordionContent>
                {sectionBody('timeline', () => (
                  <TimelineSection
                    sessionId={sessionId}
                    agentLabel={label}
                    rows={timeline}
                    mode={mode}
                  />
                ))}
              </AccordionContent>
            </AccordionItem>
            <AccordionItem value="files">
              <AccordionTrigger>
                {t('painel.section.files', {
                  editados: files.edited.length,
                  lidos: files.read.length,
                })}
              </AccordionTrigger>
              <AccordionContent>
                {sectionBody('files', () => (
                  <FilesSection files={files} />
                ))}
              </AccordionContent>
            </AccordionItem>
            <AccordionItem value="report">
              <AccordionTrigger>{t('painel.section.report')}</AccordionTrigger>
              <AccordionContent>
                {sectionBody('report', () => (
                  <ReportSection
                    sessionId={sessionId}
                    agentId={agent.agentId}
                    agentLabel={label}
                    open={sections.includes('report')}
                    ended={ended !== null}
                  />
                ))}
              </AccordionContent>
            </AccordionItem>
            <AccordionItem value="metrics">
              <AccordionTrigger>{t('painel.section.metrics')}</AccordionTrigger>
              <AccordionContent>
                {sectionBody('metrics', () => (
                  <MetricsSection
                    sessionId={sessionId}
                    agentId={agent.agentId}
                    open={sections.includes('metrics')}
                  />
                ))}
              </AccordionContent>
            </AccordionItem>
            <AccordionItem value="trail">
              <AccordionTrigger>{t('painel.section.trail', { n: trail.length })}</AccordionTrigger>
              <AccordionContent>
                {sectionBody('trail', () => (
                  <TrailSection rows={trail} />
                ))}
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </div>
      </div>

      <LiveRegion announcer={announcer} />
      <div aria-live="assertive" className="sr-only">
        {warning ? t('painel.pause.warn', { tempo: formatCountdown(WARN_BEFORE_MS) }) : ''}
      </div>
    </aside>
  );
}

function parentLabelOf(controller: SceneController, agent: AgentView): string {
  const parent = controller.agents.find((a) => a.key === agent.parentKey);
  return parent?.label ?? t('painel.role.techlead');
}
