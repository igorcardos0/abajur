'use client';

// SEAM: owner sub C (console of the hosted session, docs/design/ux/console-sessao.md). Sub A mounts it in the
// "Console" tab of /sessao/?id=...&aba=console (only for hosted sessions).
import { Bot, Inbox } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { MessageComposer } from '@/components/agent-panel/message-composer';
import {
  MESSAGE_LIMIT,
  controlKey,
  retryAfterMs,
  useAgentControl,
} from '@/components/agent-panel/control-store';
import { useAgentControls } from '@/components/agent-panel/use-agent-controls';
import { useSessionInfo } from '@/components/agent-panel/use-session-info';
import { useTick } from '@/components/agent-panel/use-tick';
import { tpc } from '@/components/confirm/pending-texts';
import { EmptyState } from '@/components/feedback/empty-state';
import { InlineError } from '@/components/feedback/inline-error';
import { useToast } from '@/components/feedback/toast';
import { LiveRegion, useAnnouncer } from '@/components/feedback/use-announcer';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { Banner } from '@/components/feedback/banner';
import { useBand } from '@/components/shell/use-band';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { formatDayTime } from '@/lib/format';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcQuery } from '@/lib/ipc';
import { usePrefs } from '@/lib/prefs';
import type { HostedPermissionMode } from '@escritorio/contracts';

import { useApiKeyChangedAt } from './api-key-change';
import { useHostedSessionInfo, rememberPermissionMode } from './hosted-info';
import { cardKindOf, type Resolution, type ThreadInteraction } from './interaction-model';
import { ModeIndicator } from './mode-indicator';
import { modeLabel } from './mode-meta';
import { PendingList } from './pending-list';
import { PermissionCard } from './permission-card';
import { PlanCard } from './plan-card';
import { QuestionCard } from './question-card';
import { UserBubble } from './user-bubble';
import { originLine, useAgentLabels } from './use-agent-labels';
import { useInteractions } from './use-interactions';

export interface SessionConsoleProps {
  readonly sessionId: string;
}

export function SessionConsole({ sessionId }: SessionConsoleProps): ReactNode {
  const info = useSessionInfo(sessionId);
  const skeleton = useDelayedFlag(info.status === 'loading');
  if (info.status === 'loading') {
    return (
      <div aria-busy="true" className="flex flex-col gap-3 p-gutter-page">
        <h2 className="sr-only">{t('common.loading')}</h2>
        {skeleton ? (
          <>
            <Skeleton className="h-16 w-2/3 self-end" />
            <Skeleton className="h-24 w-3/4" />
            <Skeleton className="h-16 w-1/2 self-end" />
          </>
        ) : null}
      </div>
    );
  }
  if (info.status === 'error') {
    return (
      <div className="p-gutter-page">
        <InlineError
          message={`${t('console.host-down.title')}. ${t('console.host-down.body')}`}
          onRetry={info.refetch}
        />
      </div>
    );
  }
  if (info.status === 'not-found') {
    // The session id is still the one of the hosted launch: the session shows up when the SDK reports `system/init`.
    return (
      <div
        role="status"
        className="flex items-center gap-2 p-gutter-page text-small text-fg-secondary"
      >
        <Bot aria-hidden="true" className="size-icon-md" />
        <p>{t('console.starting')}</p>
      </div>
    );
  }
  if (info.session.origin !== 'hosted') {
    return (
      <EmptyState
        icon={Inbox}
        title={t('console.external.title')}
        description={t('console.external.body')}
      />
    );
  }
  return (
    <ConsoleBody
      sessionId={sessionId}
      status={info.session.status}
      startedAtMs={Date.parse(info.session.startedAt)}
      activeAgents={info.session.activeAgents}
      projectDir={info.projectDir}
    />
  );
}

function shortFolder(dir: string): string {
  const parts = dir.split(/[\\/]/).filter(Boolean);
  const tail = parts.slice(-2).join('\\');
  return parts.length > 2 ? `…\\${tail}` : dir;
}

interface ConsoleBodyProps {
  readonly sessionId: string;
  readonly status: 'active' | 'idle' | 'waiting_user' | 'stopping' | 'stopped' | 'ended';
  readonly startedAtMs: number;
  readonly activeAgents: number;
  readonly projectDir: string | null;
}

type Entry =
  | { readonly kind: 'prompt'; readonly id: string; readonly text: string; readonly atMs: number }
  | { readonly kind: 'message'; readonly id: string; readonly atMs: number; readonly index: number }
  | {
      readonly kind: 'card';
      readonly id: string;
      readonly atMs: number;
      readonly item: ThreadInteraction;
    };

function ConsoleBody({
  sessionId,
  status,
  startedAtMs,
  activeAgents,
  projectDir,
}: ConsoleBodyProps) {
  const api = useEscritorio();
  const toast = useToast();
  const band = useBand();
  const [prefs] = usePrefs();
  const hosted = useHostedSessionInfo(sessionId);
  const keyChangedAt = useApiKeyChangedAt();
  const interactions = useInteractions(sessionId);
  const storeKey = controlKey(sessionId, 'main');
  const control = useAgentControl(storeKey);
  const announcer = useAnnouncer(0, (messages) => messages[messages.length - 1] ?? '');
  const controls = useAgentControls({
    sessionId,
    agentId: null,
    storeKey,
    announce: announcer.announce,
  });
  const prompt = useIpcQuery('getSessionTimeline', { sessionId, kinds: ['prompt'], limit: 1 });
  const limited = control.sentAtMs.length >= MESSAGE_LIMIT;
  const nowMs = useTick(true, limited ? 1_000 : 15_000);
  const [changing, setChanging] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const stickToEnd = useRef(true);

  const sessionOver = status === 'ended' || status === 'stopped';
  const closing = status === 'stopping';

  // ---- who asked, and what the card of each request ends as
  const agentIds = useMemo(
    () => interactions.items.map((item) => item.interaction.agentId),
    [interactions.items],
  );
  const labelOf = useAgentLabels(sessionId, agentIds);
  const effective = useCallback(
    (item: ThreadInteraction): Resolution | null => {
      if (item.resolution !== null) return item.resolution;
      const expiresAt = Date.parse(item.interaction.expiresAt);
      if (nowMs >= expiresAt) return { kind: 'expired', atMs: expiresAt };
      return sessionOver ? { kind: 'session-closed', atMs: nowMs } : null;
    },
    [nowMs, sessionOver],
  );
  const pendingItems = useMemo(
    () => interactions.items.filter((item) => effective(item) === null),
    [interactions.items, effective],
  );

  // ---- the conversation
  const initial =
    prompt.status === 'ready'
      ? prompt.data.items.find((event) => event.kind === 'prompt')
      : undefined;
  const initialText = (() => {
    const raw = initial?.payload.prompt;
    return typeof raw === 'string' ? raw.replace(/^\/techlead\s+/, '') : null;
  })();
  const entries = useMemo<Entry[]>(() => {
    const list: Entry[] = [];
    if (initial !== undefined && initialText !== null) {
      list.push({
        kind: 'prompt',
        id: initial.event_id,
        text: initialText,
        atMs: Date.parse(initial.ts),
      });
    }
    control.messages.forEach((message, index) => {
      list.push({ kind: 'message', id: message.messageId, atMs: message.sentAtMs, index });
    });
    for (const item of interactions.items) {
      list.push({
        kind: 'card',
        id: item.interaction.requestId,
        atMs: Date.parse(item.interaction.createdAt),
        item,
      });
    }
    return list.sort((a, b) => a.atMs - b.atMs);
  }, [initial, initialText, control.messages, interactions.items]);

  // Follow the conversation only when the user was already at its end (console-sessao.md section 13).
  const onScroll = (): void => {
    const el = logRef.current;
    if (el) stickToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el && stickToEnd.current) el.scrollTop = el.scrollHeight;
  }, [entries.length, prefs.motion]);

  // New requests are announced once, in the polite live region.
  const announced = useRef(new Set<string>());
  useEffect(() => {
    for (const item of interactions.items) {
      const id = item.interaction.requestId;
      if (announced.current.has(id)) continue;
      announced.current.add(id);
      const kind = cardKindOf(item.interaction);
      announcer.announce(
        kind === 'question'
          ? tpc('console.announce.question')
          : kind === 'plan'
            ? tpc('console.announce.plan')
            : tpc('console.announce.permission', {
                titulo: toSafeLabel(item.interaction.toolName, 40),
              }),
      );
    }
  }, [interactions.items, announcer]);

  // ---- actions on the whole session
  const showProblem = useCallback(
    (problem: Parameters<typeof problemText>[0]) => {
      const text = problemText(problem);
      toast.show({
        kind: 'error',
        title: text.title,
        ...(text.nextStep === undefined ? {} : { description: text.nextStep }),
      });
    },
    [toast],
  );

  const currentMode = hosted?.permissionMode ?? null;
  const changeMode = async (mode: HostedPermissionMode): Promise<void> => {
    setChanging(true);
    try {
      const result = await api.setSessionPermissionMode({ sessionId, mode });
      if (!result.ok) {
        showProblem(result.error);
        return;
      }
      if (result.data.outcome === 'cancelled') {
        toast.show({
          kind: 'info',
          title:
            currentMode === null
              ? tpc('console.mode.unchanged')
              : t('console.mode.cancelled', { modo: modeLabel(currentMode) }),
          id: 'console-mode',
        });
        return;
      }
      rememberPermissionMode(sessionId, result.data.mode);
      toast.show({
        kind: 'success',
        title: t('console.mode.applied', { modo: modeLabel(result.data.mode) }),
        id: 'console-mode',
      });
    } finally {
      setChanging(false);
    }
  };

  const stopSession = async (): Promise<void> => {
    setStopping(true);
    try {
      const result = await api.stopSession({ sessionId });
      if (!result.ok) {
        showProblem(result.error);
        return;
      }
      if (result.data.outcome === 'stopped') {
        toast.show({ kind: 'info', title: tpc('console.stop.stopped'), id: 'console-stop' });
      }
    } finally {
      setStopping(false);
    }
  };

  const openRequest = (requestId: string): void => {
    setDrawer(false);
    window.setTimeout(() => {
      const card = document.getElementById(`pedido-${requestId}`);
      card?.scrollIntoView({ block: 'center' });
      card?.querySelector('h3')?.focus();
    }, 0);
  };

  // ---- states of the page
  const retrySeconds = Math.ceil(retryAfterMs(control, nowMs) / 1000);
  const keyPrevious =
    keyChangedAt !== null && hosted?.access === 'api-key' && keyChangedAt > startedAtMs;
  const compact = band === 'compact';
  const hostDown = interactions.status === 'error';
  const sideNote = (
    <div className="flex flex-col gap-stack-md">
      <section aria-labelledby="console-pendencias" className="flex flex-col gap-2">
        <h3 id="console-pendencias" className="text-body-strong text-fg-strong">
          {t('console.pending', { n: pendingItems.length })}
        </h3>
        <PendingList items={pendingItems} nowMs={nowMs} labelOf={labelOf} onOpen={openRequest} />
      </section>
      <section aria-labelledby="console-sessao" className="flex flex-col gap-1 text-small">
        <h3 id="console-sessao" className="text-body-strong text-fg-strong">
          {t('console.session')}
        </h3>
        <p className="text-fg-secondary">
          {t('console.session.started', { quando: formatDayTime(startedAtMs, nowMs) })}
        </p>
        {projectDir === null ? null : (
          <p className="font-mono text-caption break-all text-fg-secondary">
            {t('console.session.folder', { caminho: toSafeLabel(shortFolder(projectDir), 80) })}
          </p>
        )}
        <p className="text-fg-secondary">{tpc('console.session.agents', { n: activeAgents })}</p>
      </section>
    </div>
  );

  const frozenReason = closing ? t('console.stopping') : null;

  return (
    <section
      aria-label={tpc('console.region')}
      data-region="console"
      className="flex h-full min-h-0 flex-col"
    >
      <ModeIndicator
        info={hosted}
        closed={sessionOver || closing}
        changing={changing}
        stopping={stopping || closing}
        onChangeMode={(mode) => {
          void changeMode(mode);
        }}
        onStop={() => {
          void stopSession();
        }}
        trailing={
          compact ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setDrawer(true);
              }}
            >
              {t('console.pending', { n: pendingItems.length })}
            </Button>
          ) : null
        }
      />
      {keyPrevious ? <Banner tone="info">{t('console.key-previous')}</Banner> : null}
      {closing ? (
        <Banner tone="warning" busy>
          {t('console.stopping')}
        </Banner>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div className="mx-auto flex min-w-0 flex-1 flex-col">
          <div
            ref={logRef}
            role="log"
            tabIndex={0}
            aria-live="polite"
            aria-relevant="additions"
            aria-label={tpc('console.chat.label')}
            onScroll={onScroll}
            className="mx-auto flex min-h-0 w-full max-w-chat-max-width flex-1 flex-col gap-stack-md overflow-y-auto p-inset-panel"
          >
            {hostDown ? (
              <InlineError
                message={`${t('console.host-down.title')}. ${t('console.host-down.body')}`}
                retryLabel={t('common.retry')}
                onRetry={interactions.refetch}
              />
            ) : null}
            {entries.map((entry) => {
              switch (entry.kind) {
                case 'prompt':
                  return <UserBubble key={entry.id} text={entry.text} atMs={entry.atMs} />;
                case 'message': {
                  const message = control.messages[entry.index];
                  if (message === undefined) return null;
                  return (
                    <UserBubble
                      key={entry.id}
                      text={message.text}
                      atMs={message.sentAtMs}
                      status={message}
                    />
                  );
                }
                case 'card': {
                  const { item } = entry;
                  const label = labelOf(item.interaction.agentId);
                  const resolution = effective(item);
                  const kind = cardKindOf(item.interaction);
                  if (kind === 'question') {
                    return (
                      <QuestionCard
                        key={entry.id}
                        item={item}
                        resolution={resolution}
                        agentLabel={label.label}
                        title={
                          item.interaction.agentId === null
                            ? t('console.question.title')
                            : t('console.question.title.other', { rotulo: label.label })
                        }
                        nowMs={nowMs}
                        closedReason={frozenReason}
                        onSubmit={(answers, annotations) =>
                          interactions.answerQuestion(item, answers, annotations)
                        }
                      />
                    );
                  }
                  if (kind === 'plan') {
                    return (
                      <PlanCard
                        key={entry.id}
                        item={item}
                        resolution={resolution}
                        agentLabel={label.label}
                        nowMs={nowMs}
                        closedReason={frozenReason}
                        onAnswer={(answer) => interactions.answerPermission(item, answer)}
                      />
                    );
                  }
                  return (
                    <PermissionCard
                      key={entry.id}
                      item={item}
                      resolution={resolution}
                      from={originLine(label)}
                      agentLabel={label.label}
                      nowMs={nowMs}
                      closedReason={frozenReason}
                      onAnswer={(answer) => interactions.answerPermission(item, answer)}
                    />
                  );
                }
              }
            })}
            {interactions.items.length === 0 && !hostDown ? (
              <p className="text-small text-fg-secondary">
                {interactions.status === 'loading' ? t('common.loading') : t('console.empty')}
              </p>
            ) : null}
          </div>
          <div className="mx-auto w-full max-w-chat-max-width border-t border-line-subtle p-inset-panel">
            {sessionOver ? (
              <p className="text-small text-fg-secondary">{t('console.ended')}</p>
            ) : (
              <MessageComposer
                label={t('console.composer.label')}
                placeholder={t('console.composer.placeholder')}
                hint={t('console.composer.hint')}
                blockedReason={closing ? t('console.stopping') : null}
                sending={controls.sending}
                rateLimitSeconds={retrySeconds}
                onSend={controls.send}
              />
            )}
          </div>
        </div>
        {compact ? null : (
          <aside
            aria-label={tpc('console.pending.region')}
            className="w-panel-width-standard shrink-0 overflow-y-auto border-l border-panel-border bg-panel-bg p-panel-padding wide:w-panel-width-wide"
          >
            {sideNote}
          </aside>
        )}
      </div>
      {compact ? (
        <Sheet modal={false} open={drawer} onOpenChange={setDrawer}>
          <SheetContent
            side="right"
            overlay={false}
            className="w-panel-width-compact p-panel-padding"
          >
            <SheetTitle>{t('console.pending', { n: pendingItems.length })}</SheetTitle>
            <SheetDescription className="sr-only">{tpc('console.pending.region')}</SheetDescription>
            {sideNote}
          </SheetContent>
        </Sheet>
      ) : null}
      <LiveRegion announcer={announcer} />
    </section>
  );
}
