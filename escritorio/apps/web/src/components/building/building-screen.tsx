'use client';

import { Building2, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { EmptyState } from '@/components/feedback/empty-state';
import { InlineError } from '@/components/feedback/inline-error';
import { LiveRegion, useAnnouncer } from '@/components/feedback/use-announcer';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { useToast } from '@/components/feedback/toast';
import { usePageMeta } from '@/components/shell/page-meta';
import { ReadOnlyButton, useReadOnly } from '@/components/shell/read-only';
import { ROUTES, sessionHref } from '@/components/shell/routes';
import { useBand } from '@/components/shell/use-band';
import {
  SESSION_PAGE_SIZE,
  reasonFor,
  useOverview,
  type SessionItem,
  type SessionPage,
} from '@/components/shell/use-overview';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { formatClock } from '@/lib/format';
import { useNow } from '@/lib/format/use-now';
import { problemText } from '@/lib/format/problem';
import { t, type MessageKey } from '@/lib/i18n';
import { useConnectionState, useEscritorio } from '@/lib/ipc';
import { usePrefs } from '@/lib/prefs';

import { BuildingFacade } from './building-facade';
import {
  FACADE_COLUMNS,
  RECENT_PAGE,
  applyFilters,
  facadeModel,
  groupSessions,
  isActive,
  sortSessions,
  summarize,
  type BuildingFilters,
} from './building-model';
import { FilterBar } from './filter-bar';
import { SessionCard } from './session-card';

// BuildingScreen (docs/design/ux/predio.md): the home. Facade + "Ativas" + "Recentes" cards from `listSessions`,
// kept live by `onSessionsChanged` (through the data layer's refetch), with filters/sort saved as UI preferences.
// States: loading (skeleton after 300 ms), empty (with hooks / without hooks / broken hooks / by filter), no active,
// reading the spool (G6 chip), list error (the old content stays), load-more error, stale reading (G1), control down.
const STATUS_KEY: Record<SessionItem['status'], MessageKey> = {
  active: 'predio.card.status.active',
  idle: 'predio.card.status.idle',
  waiting_user: 'predio.card.status.waiting-user',
  stopping: 'predio.card.status.stopping',
  stopped: 'predio.card.status.stopped',
  ended: 'predio.card.status.ended',
};

const HIGHLIGHT_MS = 1600; // motion.duration.pulse
const ANNOUNCE_EVERY_MS = 10_000;

function SkeletonCards() {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(var(--esc-session-card-min-width),1fr))] gap-stack-md">
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i}>
          <Skeleton className="h-44 rounded-card" />
        </li>
      ))}
    </ul>
  );
}

export function BuildingScreen() {
  const router = useRouter();
  const api = useEscritorio();
  const toast = useToast();
  const overview = useOverview();
  const connection = useConnectionState();
  const { readOnly, reason: readOnlyReason } = useReadOnly();
  const [prefs, setPrefs] = usePrefs();
  const band = useBand();
  const now = useNow();
  usePageMeta({ crumbs: [], titleName: null });

  // ---- sessions: first page from the data layer, extra pages loaded on demand
  const query = overview.sessions;
  const [lastPage, setLastPage] = useState<SessionPage | null>(null);
  // Keep the last good page: when a refetch fails the old rows stay on screen (derived state, set while rendering).
  if (query.status === 'ready' && lastPage !== query.data) setLastPage(query.data);
  const firstPage = query.status === 'ready' ? query.data : lastPage;

  const [extra, setExtra] = useState<{ items: SessionItem[]; cursor: string | null } | null>(null);
  const [moreError, setMoreError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const nextCursor = extra ? extra.cursor : (firstPage?.nextCursor ?? null);

  const sessions = useMemo<SessionItem[]>(() => {
    if (!firstPage) return [];
    const seen = new Set(firstPage.items.map((s) => s.sessionId));
    return [...firstPage.items, ...(extra?.items ?? []).filter((s) => !seen.has(s.sessionId))];
  }, [firstPage, extra]);

  const loading = query.status === 'loading' && firstPage === null;
  const showSkeleton = useDelayedFlag(loading);

  // ---- derived view
  const filters = useMemo<BuildingFilters>(
    () => ({
      origin: prefs.buildingOrigin,
      status: prefs.buildingFilter,
      project: prefs.buildingProject,
    }),
    [prefs.buildingOrigin, prefs.buildingFilter, prefs.buildingProject],
  );
  const projects = overview.projects.status === 'ready' ? overview.projects.data.items : [];
  const projectIds = new Set(projects.map((p) => p.projectId));
  // A saved project filter may point to a project that no longer exists: then it filters nothing.
  const effectiveFilters = useMemo<BuildingFilters>(
    () => (projectIds.has(filters.project) ? filters : { ...filters, project: 'all' }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filters, projects],
  );

  const { projectName } = overview;
  const filtered = useMemo(
    () => applyFilters(sessions, effectiveFilters),
    [sessions, effectiveFilters],
  );
  const sorted = useMemo(
    () => sortSessions(filtered, prefs.buildingSort, projectName),
    [filtered, prefs.buildingSort, projectName],
  );
  const grouped = useMemo(() => groupSessions(sorted, now), [sorted, now]);
  const summary = useMemo(() => summarize(sessions, now), [sessions, now]);

  const [shownRecent, setShownRecent] = useState(RECENT_PAGE);
  const recentShown = grouped.recent.slice(0, shownRecent);
  const hiddenRecent = grouped.recent.length - recentShown.length;
  const canLoadMore = hiddenRecent > 0 || nextCursor !== null;

  const activeProjects = useMemo(
    () => new Set(sessions.filter(isActive).map((s) => s.projectId)),
    [sessions],
  );

  const loadPage = useCallback(
    async (cursor: string) => {
      setLoadingMore(true);
      setMoreError(false);
      const result = await api.listSessions({ cursor, limit: SESSION_PAGE_SIZE });
      setLoadingMore(false);
      if (!result.ok) {
        setMoreError(true);
        return;
      }
      setExtra((current) => ({
        items: [...(current?.items ?? []), ...result.data.items],
        cursor: result.data.nextCursor,
      }));
    },
    [api],
  );

  const onLoadMore = () => {
    setShownRecent((n) => n + RECENT_PAGE);
    if (hiddenRecent <= RECENT_PAGE && nextCursor !== null) void loadPage(nextCursor);
  };

  // ---- facade
  const facade = useMemo(
    () => facadeModel([...grouped.active, ...recentShown]),
    [grouped.active, recentShown],
  );
  const compact = band === 'compact';
  const [floor, setFloor] = useState(0);
  const floorIndex = Math.min(floor, facade.floors - 1);
  const facadeSlots = compact
    ? facade.slots.slice(floorIndex * FACADE_COLUMNS, (floorIndex + 1) * FACADE_COLUMNS)
    : facade.slots;
  const facadeFloors = compact ? 1 : facade.floors;

  const cards = useRef(new Map<string, HTMLElement>());
  const [highlight, setHighlight] = useState<string | null>(null);
  useEffect(() => {
    if (highlight === null) return;
    const timer = window.setTimeout(() => {
      setHighlight(null);
    }, HIGHLIGHT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [highlight]);

  const focusCard = (session: SessionItem) => {
    cards.current.get(session.sessionId)?.scrollIntoView({ block: 'nearest' });
    setHighlight(session.sessionId);
  };

  // ---- live announcements: a new session, a session that now needs the user (grouped, 1 per 10 s)
  const announcer = useAnnouncer(ANNOUNCE_EVERY_MS, (messages) =>
    t('predio.live.grouped', { n: messages.length }),
  );
  const known = useRef<Map<string, boolean> | null>(null);
  const { announce } = announcer;
  useEffect(() => {
    if (firstPage === null) return;
    const previous = known.current;
    const next = new Map(sessions.map((s) => [s.sessionId, s.needsAttention]));
    known.current = next;
    if (previous === null) return;
    for (const session of sessions) {
      const project = toSafeLabel(projectName(session.projectId) || session.sessionId, 40);
      const before = previous.get(session.sessionId);
      if (before === undefined) announce(t('predio.live.new-session', { projeto: project }));
      else if (!before && session.needsAttention) {
        announce(t('predio.live.needs-you', { projeto: project }));
      }
    }
  }, [sessions, firstPage, projectName, announce]);

  // ---- actions
  const fail = useCallback(
    (problem: Parameters<typeof problemText>[0]) => {
      const text = problemText(problem);
      toast.show({
        kind: 'error',
        title: text.title,
        ...(text.nextStep ? { description: text.nextStep } : {}),
      });
    },
    [toast],
  );
  const onStop = useCallback(
    async (session: SessionItem) => {
      const result = await api.stopSession({ sessionId: session.sessionId });
      if (!result.ok) fail(result.error);
      else if (result.data.outcome !== 'cancelled') query.refetch();
    },
    [api, fail, query],
  );
  const onDelete = useCallback(
    async (session: SessionItem) => {
      const result = await api.deleteProject({ projectId: session.projectId });
      if (!result.ok) fail(result.error);
      else if (result.data.outcome === 'deleted') {
        setExtra(null);
        query.refetch();
      }
    },
    [api, fail, query],
  );

  const setFilters = (patch: Partial<BuildingFilters>) => {
    setPrefs({
      ...(patch.origin ? { buildingOrigin: patch.origin } : {}),
      ...(patch.status ? { buildingFilter: patch.status } : {}),
      ...(patch.project ? { buildingProject: patch.project } : {}),
    });
    setShownRecent(RECENT_PAGE);
  };

  // ---- global state reflected here
  const hooks = connection?.hooks ?? null;
  const ingest = connection?.ingest ?? null;
  const controlDown = connection?.controlServer === 'down';
  const hooksBroken = hooks === 'broken';
  const staleSince = connection?.lastEventAt
    ? formatClock(Date.parse(connection.lastEventAt))
    : null;

  const newProject = readOnlyReason ? (
    <ReadOnlyButton reason={readOnlyReason}>
      <Plus aria-hidden="true" />
      {t('predio.new-project')}
    </ReadOnlyButton>
  ) : (
    <Button asChild>
      <Link href={ROUTES.newProject}>
        <Plus aria-hidden="true" />
        {t('predio.new-project')}
      </Link>
    </Button>
  );

  const summaryText =
    ingest === 'stopped' && staleSince
      ? t('predio.stale', { hora: staleSince })
      : summary.ativas === 0
        ? t('predio.summary.none-active', { recentes: summary.recentes })
        : t('predio.summary', {
            ativas: summary.ativas,
            precisam: summary.precisam,
            recentes: summary.recentes,
          });

  const header = (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
        <h1 tabIndex={-1} className="text-title-1 text-fg-strong">
          {t('predio.title')}
        </h1>
        {!loading ? <p className="text-small text-fg-secondary">{summaryText}</p> : null}
        {ingest === 'catching_up' ? (
          <span role="status" className="text-small text-connection-catching-up-text">
            {t('predio.catching-up')}
          </span>
        ) : null}
      </div>
    </header>
  );

  const pageClass = 'flex flex-col gap-section p-gutter-page-compact standard:p-gutter-page';

  // ---- loading
  if (loading) {
    return (
      <div className={pageClass} aria-busy="true">
        {header}
        <p className="sr-only">{t('common.loading')}</p>
        {showSkeleton ? (
          <>
            <BuildingFacade
              skeleton
              slots={Array.from({ length: FACADE_COLUMNS }, () => null)}
              floors={1}
              overflow={0}
              ariaLabel={t('common.loading')}
              describe={() => ''}
              onWindowClick={() => undefined}
              onWindowOpen={() => undefined}
            />
            <SkeletonCards />
          </>
        ) : null}
      </div>
    );
  }

  const noSessionsAtAll = sessions.length === 0 && query.status !== 'error';
  // A failed first read with nothing on screen is not "filtered out": the inline error already says what happened, and
  // "Limpar filtros" would point at filters nobody set (seen in the real window without the preload, O2-FE-02).
  const failedEmpty = sessions.length === 0 && query.status === 'error';
  const filteredOut =
    !noSessionsAtAll && !failedEmpty && grouped.active.length + grouped.recent.length === 0;

  const emptyState = noSessionsAtAll ? (
    hooks === 'not_installed' ? (
      <EmptyState
        icon={Building2}
        title={t('predio.empty-no-hooks.title')}
        description={t('predio.empty-no-hooks.body')}
        action={
          <Button asChild>
            <Link href="/configuracoes/?secao=hooks">{t('predio.empty-no-hooks.install')}</Link>
          </Button>
        }
        secondaryAction={
          readOnlyReason ? (
            <ReadOnlyButton reason={readOnlyReason} variant="secondary">
              {t('predio.new-project')}
            </ReadOnlyButton>
          ) : (
            <Button asChild variant="secondary">
              <Link href={ROUTES.newProject}>{t('predio.new-project')}</Link>
            </Button>
          )
        }
      />
    ) : hooks === 'broken' ? (
      <EmptyState
        icon={Building2}
        title={t('predio.empty-hooks-broken.title')}
        description={t('predio.empty-hooks-broken.body')}
        action={
          <Button asChild>
            <Link href="/configuracoes/?secao=hooks">{t('predio.empty-hooks-broken.action')}</Link>
          </Button>
        }
      />
    ) : (
      <EmptyState
        icon={Building2}
        title={t('predio.empty.title')}
        description={t('predio.empty.body')}
        action={newProject}
      />
    )
  ) : filteredOut ? (
    <EmptyState
      icon={Building2}
      title={t('predio.empty-filtered.title')}
      description={t('predio.empty-filtered.body')}
      action={
        <Button
          type="button"
          onClick={() => {
            setFilters({ origin: 'all', status: 'all', project: 'all' });
          }}
        >
          {t('predio.filter.clear')}
        </Button>
      }
    />
  ) : null;

  const facadeLabel = t('predio.facade.label', {
    ativas: summary.ativas,
    precisam: summary.precisam,
  });
  const describeWindow = (session: SessionItem) =>
    [
      t('predio.facade.window-tooltip', {
        projeto: toSafeLabel(projectName(session.projectId) || session.sessionId, 40),
        status: t(STATUS_KEY[session.status]),
      }),
      session.needsAttention ? t('predio.facade.window-needs-you') : null,
    ]
      .filter(Boolean)
      .join(' · ');

  const renderCard = (session: SessionItem) => (
    <li key={session.sessionId}>
      <SessionCard
        session={session}
        projectName={projectName(session.projectId)}
        now={now}
        reason={session.needsAttention ? reasonFor(session, overview.pending) : null}
        readOnly={readOnly}
        controlDown={controlDown}
        hooksBroken={hooksBroken}
        projectHasActive={activeProjects.has(session.projectId)}
        highlighted={highlight === session.sessionId}
        onStop={(s) => void onStop(s)}
        onDelete={(s) => void onDelete(s)}
        cardRef={(element) => {
          if (element) cards.current.set(session.sessionId, element);
          else cards.current.delete(session.sessionId);
        }}
      />
    </li>
  );

  const grid =
    'grid grid-cols-[repeat(auto-fill,minmax(var(--esc-session-card-min-width),1fr))] gap-stack-md';

  return (
    <div className={pageClass}>
      {header}
      <LiveRegion announcer={announcer} />

      {query.status === 'error' ? (
        <InlineError
          message={`${t('predio.error.title')}. ${t('predio.error.body')}`}
          retryLabel={t('predio.error.retry')}
          onRetry={query.refetch}
        />
      ) : null}

      <div className="flex flex-col items-center gap-2">
        <BuildingFacade
          slots={facadeSlots}
          floors={facadeFloors}
          overflow={facade.overflow}
          ariaLabel={facadeLabel}
          describe={describeWindow}
          onWindowClick={focusCard}
          onWindowOpen={(session) => {
            router.push(sessionHref(session.sessionId));
          }}
        />
        {compact && facade.floors > 1 ? (
          <div className="flex items-center gap-2 text-small text-fg-secondary">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t('predio.facade.prev')}
              disabled={floorIndex === 0}
              onClick={() => {
                setFloor(floorIndex - 1);
              }}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <span>{t('predio.facade.floor', { n: floorIndex + 1, total: facade.floors })}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t('predio.facade.next')}
              disabled={floorIndex >= facade.floors - 1}
              onClick={() => {
                setFloor(floorIndex + 1);
              }}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </div>

      <FilterBar
        filters={effectiveFilters}
        sort={prefs.buildingSort}
        projects={projects}
        compact={compact}
        onFilters={setFilters}
        onSort={(sort) => {
          setPrefs({ buildingSort: sort });
        }}
        trailing={newProject}
      />

      {failedEmpty
        ? null
        : (emptyState ?? (
            <>
              <section aria-labelledby="building-active" className="flex flex-col gap-stack-sm">
                <h2 id="building-active" className="text-title-3 text-fg-strong">
                  {t('predio.section.active')}
                </h2>
                {grouped.active.length > 0 ? (
                  <ul className={grid}>{grouped.active.map(renderCard)}</ul>
                ) : (
                  <p className="text-small text-fg-secondary">{t('predio.no-active')}</p>
                )}
              </section>

              {grouped.recent.length > 0 ? (
                <section aria-labelledby="building-recent" className="flex flex-col gap-stack-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <h2 id="building-recent" className="text-title-3 text-fg-strong">
                      {t('predio.section.recent')}
                    </h2>
                    <Link
                      href={ROUTES.history}
                      className="text-small text-fg-link underline underline-offset-2 hover:text-fg-link-hover"
                    >
                      {t('predio.section.recent-all')} →
                    </Link>
                  </div>
                  <ul className={grid}>{recentShown.map(renderCard)}</ul>
                  {moreError ? (
                    <div
                      className="flex flex-wrap items-center gap-3 text-small text-feedback-danger-text"
                      role="alert"
                    >
                      <span>{t('predio.error-more')}</span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          if (nextCursor !== null) void loadPage(nextCursor);
                        }}
                      >
                        {t('common.retry')}
                      </Button>
                    </div>
                  ) : canLoadMore ? (
                    <div>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={loadingMore}
                        onClick={onLoadMore}
                      >
                        {t('predio.load-more')}
                      </Button>
                    </div>
                  ) : null}
                </section>
              ) : null}
            </>
          ))}
    </div>
  );
}
