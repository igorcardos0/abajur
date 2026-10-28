'use client';

import { ArrowLeft, Ellipsis, History, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { InlineError } from '@/components/feedback/inline-error';
import { EmptyState } from '@/components/feedback/empty-state';
import { LiveRegion, useAnnouncer } from '@/components/feedback/use-announcer';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { isActive } from '@/components/building/building-model';
import { SceneWorkspace } from '@/components/office/scene-workspace';
import { useSessionSummary } from '@/components/office/use-session-summary';
import { useShellActions } from '@/components/shell/app-shell';
import { usePageMeta } from '@/components/shell/page-meta';
import { ROUTES, sessionHref } from '@/components/shell/routes';
import { useOverview, type SessionItem } from '@/components/shell/use-overview';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { formatClockSeconds, formatDayTime, formatNumber, sessionTitle } from '@/lib/format';
import { useNow } from '@/lib/format/use-now';
import { t } from '@/lib/i18n';
import { useSceneController } from '@/lib/scene';
import type { MarkerKind, TimelineMarker } from '@/lib/scene/types';

import { MARKER_KINDS, replayAction } from './marker-model';
import { ReplayTransport } from './transport';
import { Timeline } from './timeline';
import { useReplayActions } from './use-replay-actions';

// ReplayScreen (`/replay/?id=&t=`; docs/design/ux/replay.md): the same scene in replay mode, with the HUD seal "Replay · hora",
// the transport and the timeline. `t=<ISO>` opens at that instant. The agent panel is read-only (mode "replay").
// States: loading (progress with the number of events), empty, error (retry / back), session gone, end of the run,
// old snapshot version and very large runs (notices), live session ("Ir para o ao vivo").
const LARGE_RUN_EVENTS = 200_000;

export function ReplayScreen() {
  const params = useSearchParams();
  const id = params.get('id');
  const at = params.get('t');
  if (!id) return <ReplayNotFound />;
  return <ReplayBody sessionId={id} at={at} />;
}

function ReplayNotFound() {
  usePageMeta({ crumbs: [], titleName: null });
  return (
    <div className="p-gutter-page">
      <h1 tabIndex={-1} className="sr-only">
        {t('replay.not-found.title')}
      </h1>
      <EmptyState
        icon={SearchX}
        title={t('replay.not-found.title')}
        description={t('replay.not-found.body')}
        action={
          <Button asChild>
            <Link href={ROUTES.history}>{t('replay.error.back')}</Link>
          </Button>
        }
      />
    </div>
  );
}

function ReplayBody({ sessionId, at }: { readonly sessionId: string; readonly at: string | null }) {
  const overview = useOverview();
  const lookup = useSessionSummary(sessionId, overview);
  const showSkeleton = useDelayedFlag(lookup.status === 'loading');
  const now = useNow();
  const [attempt, setAttempt] = useState(0);

  const session = lookup.status === 'found' ? lookup.session : null;
  const project =
    overview.projects.status === 'ready'
      ? overview.projects.data.items.find((p) => p.projectId === session?.projectId)
      : undefined;
  const projectName = toSafeLabel(project?.name ?? sessionId, 80);
  const when = session ? formatDayTime(Date.parse(session.startedAt), now) : '';
  const label = session
    ? toSafeLabel(sessionTitle(session.title, Date.parse(session.startedAt), now), 120)
    : '';

  usePageMeta({
    crumbs: session
      ? [
          { label: t('replay.history.title'), href: ROUTES.history },
          { label: projectName },
          { label: when },
        ]
      : [],
    titleName: session ? projectName : null,
  });

  if (lookup.status === 'not-found') return <ReplayNotFound />;
  if (lookup.status === 'error') {
    return (
      <div className="flex flex-col gap-stack-md p-gutter-page">
        <h1 tabIndex={-1} className="text-title-1 text-fg-strong">
          {t('replay.error.title')}
        </h1>
        <InlineError
          message={t('replay.error.body')}
          retryLabel={t('replay.error.retry')}
          onRetry={lookup.refetch}
        />
      </div>
    );
  }
  if (!session) {
    return (
      <div aria-busy="true" className="p-gutter-page">
        <h1 tabIndex={-1} className="sr-only">
          {t('common.loading')}
        </h1>
        {showSkeleton ? <Skeleton className="h-tabs-height" /> : null}
      </div>
    );
  }

  return (
    <ReplayAttempt
      key={attempt}
      session={session}
      projectName={projectName}
      projectDir={project?.dir ?? null}
      sessionLabel={label}
      when={when}
      at={at}
      onRetry={() => {
        setAttempt((n) => n + 1);
      }}
    />
  );
}

interface AttemptProps {
  readonly session: SessionItem;
  readonly projectName: string;
  readonly projectDir: string | null;
  readonly sessionLabel: string;
  readonly when: string;
  readonly at: string | null;
  readonly onRetry: () => void;
}

function ReplayAttempt({
  session,
  projectName,
  projectDir,
  sessionLabel,
  when,
  at,
  onRetry,
}: AttemptProps) {
  const controller = useSceneController({ sessionId: session.sessionId, mode: 'replay' });
  const { openShortcuts } = useShellActions();
  const { clock } = controller;
  const loading = controller.status === 'loading';
  const showLoading = useDelayedFlag(loading);
  const [enabledKinds, setEnabledKinds] = useState<ReadonlySet<MarkerKind>>(
    () => new Set(MARKER_KINDS),
  );

  // Jump to a marker: seek, select its agent, announce "10:05, <label>" (the region is off while the replay plays).
  const jumpAnnouncer = useAnnouncer(0, (messages) => messages[messages.length - 1] ?? '');
  const { announce } = jumpAnnouncer;
  const { seek } = clock;
  const { select } = controller;
  const onJump = useCallback(
    (marker: TimelineMarker) => {
      seek(marker.atMs);
      if (marker.agentKey) select(marker.agentKey);
      announce(`${formatClockSeconds(clock.startedAtMs + marker.atMs)}, ${marker.label}`);
    },
    [seek, select, announce, clock.startedAtMs],
  );
  const perform = useReplayActions(clock, enabledKinds, onJump);

  // `?t=` opens the replay at that instant, once, when the run is ready. While the rest of the run is still arriving
  // (`progress.total === null`) an instant past what is loaded waits for it instead of being clamped to the end of the
  // first page (QA-202: 00:34:18 opened at 00:15:01).
  const opened = useRef(false);
  const restLoading = controller.progress?.total === null;
  useEffect(() => {
    if (opened.current || at === null || controller.status !== 'ready') return;
    const instant = Date.parse(at);
    if (Number.isNaN(instant)) {
      opened.current = true;
      return;
    }
    const target = Math.max(0, instant - clock.startedAtMs);
    if (target > clock.durationMs && restLoading) return;
    opened.current = true;
    seek(Math.min(target, clock.durationMs));
  }, [at, controller.status, seek, clock.startedAtMs, clock.durationMs, restLoading]);

  const toggleKind = useCallback((kind: MarkerKind) => {
    setEnabledKinds((current) => {
      const next = new Set(current);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  }, []);

  // Replay keys while the focus is on the scene itself (not on a control inside it).
  const onSceneKeyDown = (event: KeyboardEvent<HTMLElement>): boolean => {
    const target = event.target as HTMLElement;
    if (
      target.closest(
        'button, a, input, select, textarea, [role="toolbar"], [role="grid"], [role="menu"], [role="slider"]',
      )
    ) {
      return false;
    }
    if (event.shiftKey && event.key.startsWith('Arrow')) return false; // camera pan
    const action = replayAction(event.key, event.shiftKey, clock.durationMs);
    if (!action) return false;
    event.preventDefault();
    perform(action);
    return true;
  };

  // The store always reports a progress; the run is complete once it knows the total (QA-201).
  const stillLoading = restLoading;
  const total = controller.progress?.total ?? null;
  const loaded = controller.progress?.loaded ?? controller.events.length;
  const atEnd =
    clock.atEnd === true ||
    (clock.durationMs > 0 && clock.positionMs >= clock.durationMs && !clock.playing);
  const live = controller.sessionActive ?? isActive(session);
  const notFound =
    controller.status === 'error' && controller.problem?.code === 'SESSION_NOT_FOUND';

  if (notFound) return <ReplayNotFound />;

  const seal = (
    <span
      role="status"
      className="inline-flex items-center gap-1 rounded-chip border border-replay-seal-border bg-replay-seal-bg px-2 py-0.5 text-small font-medium text-replay-seal-text"
    >
      <History aria-hidden="true" className="size-icon-sm" />
      {t('replay.seal', { hora: formatClockSeconds(clock.startedAtMs + clock.positionMs) })}
    </span>
  );

  const goLive = live ? (
    <Button asChild size="sm" variant="secondary">
      <Link href={sessionHref(session.sessionId)} title={t('replay.go-live-hint')}>
        {t('replay.go-live')}
      </Link>
    </Button>
  ) : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-tabs-height shrink-0 items-center justify-between gap-3 border-b border-line-subtle px-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button asChild variant="ghost" size="sm">
            <Link href={ROUTES.history}>
              <ArrowLeft aria-hidden="true" />
              {t('replay.back')}
            </Link>
          </Button>
          <h1 tabIndex={-1} className="min-w-0 truncate text-body-strong text-fg-strong">
            {projectName} · {when}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="secondary">
            <Link href={sessionHref(session.sessionId, 'metricas')}>{t('replay.metrics')}</Link>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('replay.menu')}
                title={t('replay.menu')}
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={openShortcuts}>
                {t('escritorio.menu.shortcuts')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {controller.oldVersion === true ? (
        <p
          role="status"
          className="shrink-0 border-b border-banner-info-border bg-banner-info-bg px-3 py-2 text-small text-banner-info-text"
        >
          {t('replay.old-version')}
        </p>
      ) : null}
      {total !== null && total > LARGE_RUN_EVENTS ? (
        <p
          role="status"
          className="shrink-0 border-b border-banner-warning-border bg-banner-warning-bg px-3 py-2 text-small text-banner-warning-text"
        >
          {t('replay.large', { n: formatNumber(total) })}
        </p>
      ) : null}

      <div className="min-h-0 flex-1">
        <SceneWorkspace
          mode="replay"
          sessionId={session.sessionId}
          controller={controller}
          projectName={projectName}
          projectDir={projectDir}
          sessionLabel={sessionLabel}
          seal={seal}
          announcements={!clock.playing}
          listLoading={loading}
          onSceneKeyDown={onSceneKeyDown}
          {...(goLive ? { hudTrailing: goLive } : {})}
          footer={
            <div className="flex shrink-0 flex-col gap-2 border-t border-line-subtle p-3">
              <ReplayTransport
                clock={clock}
                enabledKinds={enabledKinds}
                onToggleKind={toggleKind}
                onAction={perform}
                onJump={onJump}
                loadingRest={stillLoading && !loading}
              />
              <Timeline
                clock={clock}
                enabledKinds={enabledKinds}
                onJump={onJump}
                onAction={perform}
              />
              <LiveRegion announcer={jumpAnnouncer} />
            </div>
          }
          overlay={
            <>
              {loading && showLoading ? (
                <div
                  role="status"
                  aria-busy="true"
                  className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-scene-backdrop px-8 text-body text-fg-secondary"
                >
                  <p>
                    {total !== null
                      ? t('replay.loading', { n: formatNumber(total) })
                      : t('replay.loading-count', { n: formatNumber(loaded) })}
                  </p>
                  <Progress
                    className="max-w-md"
                    aria-label={t('common.loading')}
                    {...(total !== null && total > 0
                      ? { value: Math.round((loaded / total) * 100) }
                      : {})}
                  />
                </div>
              ) : null}
              {controller.status === 'empty' ? (
                <div className="absolute inset-0 flex items-center justify-center">
                  <EmptyState icon={History} title={t('replay.empty')} />
                </div>
              ) : null}
              {controller.status === 'error' ? (
                <div className="absolute inset-x-4 top-4">
                  <InlineError
                    message={`${t('replay.error.title')}. ${t('replay.error.body')}`}
                    retryLabel={t('replay.error.retry')}
                    onRetry={onRetry}
                  >
                    <Button asChild variant="secondary" size="sm">
                      <Link href={ROUTES.history}>{t('replay.error.back')}</Link>
                    </Button>
                  </InlineError>
                </div>
              ) : null}
              {atEnd && controller.status === 'ready' ? (
                <div
                  role="status"
                  className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-card border border-hud-border bg-hud-bg px-3 py-2 text-small text-hud-text"
                >
                  {t('replay.end')}
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      perform({ type: 'seek-to', positionMs: 0 });
                    }}
                  >
                    {t('replay.start')}
                  </Button>
                </div>
              ) : null}
            </>
          }
        />
      </div>
    </div>
  );
}
