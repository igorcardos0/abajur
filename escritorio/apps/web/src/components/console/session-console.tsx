'use client';

// SEAM: owner sub C (console of the hosted session, docs/design/ux/console-sessao.md). Sub A mounts it in the
// "Console" tab of /sessao/?id=...&aba=console (only for hosted sessions).
import { Bot, Inbox } from 'lucide-react';
import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { useLinkReadOnlyReason } from '@/components/agent-panel/link-readonly';
import { MessageComposer } from '@/components/agent-panel/message-composer';
import {
  MESSAGE_LIMIT,
  controlKey,
  retryAfterMs,
  useAgentControl,
} from '@/components/agent-panel/control-store';
import { useAgentControls } from '@/components/agent-panel/use-agent-controls';
import { useMessageSync } from '@/components/agent-panel/use-message-sync';
import { useSessionInfo } from '@/components/agent-panel/use-session-info';
import { useTick } from '@/components/agent-panel/use-tick';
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
import { formatClock, formatDayTime } from '@/lib/format';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcQuery } from '@/lib/ipc';
import { usePrefs } from '@/lib/prefs';
import type { HostedPermissionMode } from '@escritorio/contracts';

import { useApiKeyChangedAt } from './api-key-change';
import { useHostedSessionInfo } from './hosted-info';
import { cardKindOf, type Resolution, type ThreadInteraction } from './interaction-model';
import { ModeIndicator } from './mode-indicator';
import { modeLabel } from './mode-meta';
import { PendingList } from './pending-list';
import { PermissionCard } from './permission-card';
import { PlanCard } from './plan-card';
import { QuestionCard } from './question-card';
import { SpeechBubble, useTechLeadFeed } from './techlead-speech';
import { UserBubble } from './user-bubble';
import { originLine, useAgentLabels } from './use-agent-labels';
import { useInteractions } from './use-interactions';
import { useTechLeadActivity } from './use-techlead-activity';

export interface SessionConsoleProps {
  readonly sessionId: string;
  /** C-13: opened from "Responder pergunta" / "Abrir permissão": the focus goes to the first request waiting for the user. */
  readonly focusPending?: boolean;
}

export function SessionConsole({ sessionId, focusPending = false }: SessionConsoleProps): ReactNode {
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
      focusPending={focusPending}
    />
  );
}

/** The same message seen by the window (in memory) and by the trail (timeline): their clocks differ by a moment. */
const SAME_MESSAGE_WINDOW_MS = 5_000;

/** The command the notice of USO-08 names (a program name, not a text of the app). */
const CLI_COMMAND = 'claude';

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
  readonly focusPending: boolean;
}

type Entry =
  | { readonly kind: 'prompt'; readonly id: string; readonly text: string; readonly atMs: number }
  | { readonly kind: 'speech'; readonly id: string; readonly text: string; readonly atMs: number }
  | { readonly kind: 'message'; readonly id: string; readonly atMs: number; readonly index: number }
  /** USO-13: a message of the past (the words are not kept): "Você mandou uma mensagem às…". */
  | { readonly kind: 'note'; readonly id: string; readonly atMs: number }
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
  focusPending,
}: ConsoleBodyProps) {
  const api = useEscritorio();
  const toast = useToast();
  const band = useBand();
  const [prefs] = usePrefs();
  const hostedInfo = useHostedSessionInfo(sessionId);
  const hosted = hostedInfo.status === 'ready' ? hostedInfo.info : null;
  const linkReason = useLinkReadOnlyReason();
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
  useMessageSync(storeKey, announcer.announce);
  const { speeches, authRequired } = useTechLeadFeed(sessionId);
  const activity = useTechLeadActivity(sessionId);
  const prompt = useIpcQuery('getSessionTimeline', { sessionId, kinds: ['prompt'], limit: 1 });
  const limited = control.sentAtMs.length >= MESSAGE_LIMIT;
  const nowMs = useTick(true, limited ? 1_000 : 15_000);
  const [changing, setChanging] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const stickToEnd = useRef(true);

  // The listing of sessions and `getHostedSessionInfo` can differ for a moment: either one saying so is enough.
  const sessionOver = status === 'ended' || status === 'stopped' || hosted?.state === 'ended';
  const closing =
    !sessionOver && (status === 'stopping' || hosted?.state === 'stopping' || stopRequested);

  // ---- who asked, and what the card of each request ends as
  const agentIds = useMemo(
    () => interactions.items.map((item) => item.interaction.agentId),
    [interactions.items],
  );
  const labelOf = useAgentLabels(sessionId, agentIds);
  const effective = useCallback(
    (item: ThreadInteraction): Resolution | null => {
      if (item.resolution !== null) return item.resolution;
      // USO-13: a request of the past nobody answered is over, never open (its `expiresAt` is already behind us).
      if (item.historic === true) {
        const atMs = Date.parse(item.interaction.createdAt);
        return sessionOver ? { kind: 'session-closed', atMs } : { kind: 'expired', atMs };
      }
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

  // USO-07: the TechLead has a turn going and nothing waits for the user. The line sits under the conversation (outside the
  // live region: the action changes often and must not be read out each time).
  const working =
    activity.turnActive &&
    !sessionOver &&
    !closing &&
    !authRequired &&
    !interrupted &&
    status !== 'waiting_user' &&
    pendingItems.length === 0;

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
    for (const speech of speeches) {
      list.push({ kind: 'speech', id: speech.id, text: speech.text, atMs: speech.atMs });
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
    // The messages of this window are already above with their words; the ones of before the window have only a note.
    for (const note of interactions.notes) {
      const shown = control.messages.some(
        (message) => Math.abs(message.sentAtMs - note.atMs) <= SAME_MESSAGE_WINDOW_MS,
      );
      if (!shown) list.push({ kind: 'note', id: note.id, atMs: note.atMs });
    }
    return list.sort((a, b) => a.atMs - b.atMs);
  }, [initial, initialText, speeches, control.messages, interactions.items, interactions.notes]);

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
          ? t('console.announce.question')
          : kind === 'plan'
            ? t('console.announce.plan')
            : t('console.announce.permission', {
                titulo: toSafeLabel(item.interaction.toolName, 40),
              }),
      );
    }
  }, [interactions.items, announcer]);

  // A new speech of the TechLead is announced in short; its content is read by navigating the conversation (console-sessao.md
  // section 12). The ones already there when the console opens are not announced.
  const spokenBefore = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (spokenBefore.current === null) {
      spokenBefore.current = new Set(speeches.map((speech) => speech.id));
      return;
    }
    const known = spokenBefore.current;
    const fresh = speeches.filter((speech) => !known.has(speech.id));
    if (fresh.length === 0) return;
    spokenBefore.current = new Set(speeches.map((speech) => speech.id));
    announcer.announce(t('console.speech.announce'));
  }, [speeches, announcer]);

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
              ? t('console.mode.unchanged')
              : t('console.mode.cancelled', { modo: modeLabel(currentMode) }),
          id: 'console-mode',
        });
        return;
      }
      if (hostedInfo.status !== 'loading') hostedInfo.refetch();
      toast.show({
        kind: 'success',
        title: t('console.mode.applied', { modo: modeLabel(result.data.mode) }),
        id: 'console-mode',
      });
    } finally {
      setChanging(false);
    }
  };

  // The Windows dialog is opened by the main: the console only calls the method and shows the answer (confirmacoes.md C8).
  //   - `cancelled`: the user closed the dialog; nothing changes and it is not an error;
  //   - `stopping`: the session is closing, the notice stays until it is over;
  //   - `stopped`: it is over.
  const stopSession = async (): Promise<void> => {
    setStopping(true);
    try {
      const result = await api.stopSession({ sessionId });
      if (!result.ok) {
        showProblem(result.error);
        return;
      }
      if (result.data.outcome === 'stopping') {
        setStopRequested(true);
        announcer.announce(t('console.stopping'));
      } else if (result.data.outcome === 'stopped') {
        toast.show({ kind: 'info', title: t('console.stop.stopped'), id: 'console-stop' });
      }
      // The host knows first that the session is over (`getHostedSessionInfo.state`); the session list may only change
      // later, so the console reads the host again instead of waiting for `onSessionsChanged` (seen in the real app).
      if (result.data.outcome !== 'cancelled' && hostedInfo.status !== 'loading') hostedInfo.refetch();
    } finally {
      setStopping(false);
    }
  };

  // The end of a session that was stopping is said once, when it arrives (`closing` already ignores the request after that).
  const stopToasted = useRef(false);
  useEffect(() => {
    if (!stopRequested || !sessionOver || stopToasted.current) return;
    stopToasted.current = true;
    toast.show({ kind: 'info', title: t('console.stop.stopped'), id: 'console-stop' });
  }, [stopRequested, sessionOver, toast]);

  // Interrupts the turn the TechLead is in, without ending the session (L-10). The messages still in the queue turn into
  // `cancelled` by `onMessageStatus`; the composer then says how to go on.
  const interrupt = async (): Promise<void> => {
    setInterrupting(true);
    try {
      const result = await api.interruptSession({ sessionId });
      if (!result.ok) {
        showProblem(result.error);
        return;
      }
      setInterrupted(true);
      announcer.announce(t('console.interrupted'));
    } finally {
      setInterrupting(false);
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

  // C-13: coming from a link that names a request ("Responder pergunta"), the focus goes to the card of the first one waiting,
  // once: when it is drawn. A user who is already in the console is not pulled around.
  const focusedPending = useRef(false);
  const firstPendingId = pendingItems[0]?.interaction.requestId ?? null;
  useEffect(() => {
    if (!focusPending || focusedPending.current || firstPendingId === null) return;
    focusedPending.current = true;
    openRequest(firstPendingId);
  }, [focusPending, firstPendingId]);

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
        <p className="text-fg-secondary">
          {t('console.session.agents', { n: activeAgents + (working ? 1 : 0) })}
        </p>
      </section>
    </div>
  );

  const frozenReason = closing ? t('console.stopping') : linkReason;

  return (
    <section
      aria-label={t('console.region')}
      data-region="console"
      className="flex h-full min-h-0 flex-col"
    >
      <ModeIndicator
        info={hosted}
        loading={hostedInfo.status === 'loading'}
        closed={sessionOver || closing}
        changing={changing}
        stopping={stopping || closing}
        interrupting={interrupting}
        readOnlyReason={linkReason}
        onChangeMode={(mode) => {
          void changeMode(mode);
        }}
        onInterrupt={() => {
          void interrupt();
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
      {authRequired ? (
        <Banner tone="warning">
          {t('console.auth-required.before')} <code className="font-mono text-mono">{CLI_COMMAND}</code>{' '}
          {t('console.auth-required.middle')}{' '}
          <Link href="/configuracoes/?secao=acesso" className="underline">
            {t('console.auth-required.link')}
          </Link>
          .
        </Banner>
      ) : null}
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
            aria-label={t('console.chat.label')}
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
                case 'speech':
                  return <SpeechBubble key={entry.id} text={entry.text} atMs={entry.atMs} />;
                case 'note':
                  return (
                    <p key={entry.id} className="self-end text-small text-fg-secondary">
                      {t('console.history.message', { hora: formatClock(entry.atMs) })}
                    </p>
                  );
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
            {interactions.items.length === 0 && speeches.length === 0 && !hostDown && !authRequired ? (
              <p className="text-small text-fg-secondary">
                {interactions.status === 'loading' ? t('common.loading') : t('console.empty')}
              </p>
            ) : null}
          </div>
          {working ? (
            <p
              data-testid="techlead-working"
              className="mx-auto flex w-full max-w-chat-max-width items-center gap-2 px-inset-panel pb-2 text-small text-fg-secondary"
            >
              <span
                aria-hidden="true"
                className="motion-safe-anim size-2 shrink-0 animate-pulse rounded-full bg-status-working-base"
              />
              <span className="min-w-0 truncate">
                {activity.action === null
                  ? t('console.working')
                  : t('console.working.action', { acao: activity.action })}
              </span>
            </p>
          ) : null}
          <div className="mx-auto w-full max-w-chat-max-width border-t border-line-subtle p-inset-panel">
            {sessionOver ? (
              <p className="text-small text-fg-secondary">{t('console.ended')}</p>
            ) : (
              <MessageComposer
                label={t('console.composer.label')}
                placeholder={t('console.composer.placeholder')}
                hint={interrupted ? t('console.interrupted') : t('console.composer.hint')}
                blockedReason={closing ? t('console.stopping') : linkReason}
                sending={controls.sending}
                rateLimitSeconds={retrySeconds}
                onSend={async (text) => {
                  const sent = await controls.send(text);
                  if (sent) setInterrupted(false);
                  return sent;
                }}
              />
            )}
          </div>
        </div>
        {compact ? null : (
          <aside
            aria-label={t('console.pending.region')}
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
            <SheetDescription className="sr-only">{t('console.pending.region')}</SheetDescription>
            {sideNote}
          </SheetContent>
        </Sheet>
      ) : null}
      <LiveRegion announcer={announcer} />
    </section>
  );
}
