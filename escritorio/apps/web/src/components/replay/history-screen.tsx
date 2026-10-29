'use client';

import { History, ListFilter } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useMemo, useState } from 'react';

import { OriginChip } from '@/components/agent/origin-chip';
import { EmptyState } from '@/components/feedback/empty-state';
import { InlineError } from '@/components/feedback/inline-error';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { usePageMeta } from '@/components/shell/page-meta';
import { replayHref } from '@/components/shell/routes';
import { useBand } from '@/components/shell/use-band';
import {
  SESSION_PAGE_SIZE,
  useOverview,
  type SessionItem,
  type SessionPage,
} from '@/components/shell/use-overview';
import { Button } from '@/components/ui/button';
import { LabeledSelect } from '@/components/ui/labeled-select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { formatDayTime, formatDuration, formatNumber } from '@/lib/format';
import { useNow } from '@/lib/format/use-now';
import { t } from '@/lib/i18n';
import { useEscritorio } from '@/lib/ipc';
import { usePrefs, type UiPrefs } from '@/lib/prefs';

import { ACTIVE_STATUSES } from '@/components/building/building-model';
import { filterHistory, historyFilterCount, type HistoryFilters } from './history-model';

// HistoryScreen (docs/design/ux/replay.md section 2): the list of executions with "Rever". `listSessions` pages
// (most recent activity first), `listProjects` names the projects. "Eventos" is `eventCount` (contract v1.2, L-17); a session
// without the field says "indisponível". The origin column folds into a chip in the compact band; the filters fold into
// "Filtros (N)". Only the period is remembered; project and origin reset with the window.
// States: skeleton (8 rows after 300 ms), empty, empty by filter, error (old rows stay), load-more error.
type Period = UiPrefs['historyPeriod'];

function periodValue(period: Period): string {
  return String(period);
}

export function HistoryScreen() {
  const api = useEscritorio();
  const overview = useOverview();
  const band = useBand();
  const now = useNow();
  const [prefs, setPrefs] = usePrefs();
  usePageMeta({
    crumbs: [{ label: t('replay.history.title') }],
    titleName: t('replay.history.title'),
  });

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
    const all = [...firstPage.items, ...(extra?.items ?? []).filter((s) => !seen.has(s.sessionId))];
    return all.sort((a, b) => Date.parse(b.lastEventAt) - Date.parse(a.lastEventAt));
  }, [firstPage, extra]);

  const loading = query.status === 'loading' && firstPage === null;
  const showSkeleton = useDelayedFlag(loading);

  const [project, setProject] = useState('all');
  const [origin, setOrigin] = useState<HistoryFilters['origin']>('all');
  const filters = useMemo<HistoryFilters>(
    () => ({ project, origin, period: prefs.historyPeriod }),
    [project, origin, prefs.historyPeriod],
  );
  const projects = overview.projects.status === 'ready' ? overview.projects.data.items : [];
  const rows = useMemo(() => filterHistory(sessions, filters, now), [sessions, filters, now]);
  const filterCount = historyFilterCount(filters);

  const loadMore = useCallback(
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

  const clearFilters = () => {
    setProject('all');
    setOrigin('all');
    setPrefs({ historyPeriod: 'all' });
  };

  const fields = (
    <>
      <LabeledSelect
        label={t('replay.history.filter.project')}
        value={project}
        onValueChange={setProject}
        options={[
          { value: 'all', label: t('replay.history.filter.all') },
          ...projects.map((p) => ({ value: p.projectId, label: toSafeLabel(p.name, 60) })),
        ]}
      />
      <LabeledSelect
        label={t('replay.history.filter.origin')}
        value={origin}
        onValueChange={setOrigin}
        options={[
          { value: 'all', label: t('predio.filter.origin.all') },
          { value: 'external', label: t('predio.filter.origin.external') },
          { value: 'hosted', label: t('predio.filter.origin.hosted') },
        ]}
      />
      <LabeledSelect
        label={t('replay.history.filter.period')}
        value={periodValue(prefs.historyPeriod)}
        onValueChange={(value) => {
          setPrefs({ historyPeriod: value === 'all' ? 'all' : value === '7' ? 7 : 30 });
        }}
        options={[
          { value: '7', label: t('replay.history.filter.period.7') },
          { value: '30', label: t('replay.history.filter.period.30') },
          { value: 'all', label: t('replay.history.filter.period.all') },
        ]}
      />
    </>
  );

  const compact = band === 'compact';
  const pageClass = 'flex flex-col gap-stack-lg p-gutter-page-compact standard:p-gutter-page';
  const heading = (
    <h1 tabIndex={-1} className="text-title-1 text-fg-strong">
      {t('replay.history.title')}
    </h1>
  );

  if (loading) {
    return (
      <div className={pageClass} aria-busy="true">
        {heading}
        <p className="sr-only">{t('common.loading')}</p>
        {showSkeleton ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  const noSessions = sessions.length === 0 && query.status !== 'error';
  const filteredOut = !noSessions && rows.length === 0 && sessions.length > 0;

  return (
    <div className={pageClass}>
      {heading}

      {query.status === 'error' ? (
        <InlineError
          message={t('replay.history.error')}
          retryLabel={t('replay.history.error.retry')}
          onRetry={query.refetch}
        />
      ) : null}

      {noSessions ? (
        <EmptyState
          icon={History}
          title={t('replay.history.empty.title')}
          description={t('replay.history.empty.body')}
        />
      ) : (
        <>
          <div
            role="group"
            aria-label={t('replay.history.filters')}
            className="flex flex-wrap items-end gap-3"
          >
            {compact ? (
              <Popover>
                <PopoverTrigger asChild>
                  <Button type="button" variant="secondary">
                    <ListFilter aria-hidden="true" />
                    {filterCount > 0
                      ? t('replay.history.filters.count', { n: filterCount })
                      : t('replay.history.filters')}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="flex w-64 flex-col gap-3">
                  {fields}
                </PopoverContent>
              </Popover>
            ) : (
              fields
            )}
          </div>

          {filteredOut ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-small text-fg-secondary">{t('replay.history.empty-filtered')}</p>
              <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                {t('replay.history.filter.clear')}
              </Button>
            </div>
          ) : (
            <Table>
              <TableCaption className="sr-only">{t('replay.history.caption')}</TableCaption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col">{t('replay.history.col.project')}</TableHead>
                  <TableHead scope="col" aria-sort="descending">
                    {t('replay.history.col.session')}
                  </TableHead>
                  {!compact ? (
                    <TableHead scope="col">{t('replay.history.col.origin')}</TableHead>
                  ) : null}
                  <TableHead scope="col">{t('replay.history.col.duration')}</TableHead>
                  <TableHead scope="col">{t('replay.history.col.events')}</TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">{t('replay.history.action')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((session) => {
                  const projectName = toSafeLabel(
                    overview.projectName(session.projectId) || session.sessionId,
                    80,
                  );
                  const started = Date.parse(session.startedAt);
                  const last = Date.parse(session.lastEventAt);
                  const live = (ACTIVE_STATUSES as readonly string[]).includes(session.status);
                  // C-12: a hosted session that is still open lasts until NOW, not until its last event (it may be waiting for the user).
                  const end = live && session.origin === 'hosted' ? Math.max(last, now) : last;
                  const when = formatDayTime(started, now);
                  const title = session.title ? toSafeLabel(session.title, 80) : null;
                  return (
                    <TableRow key={session.sessionId}>
                      <TableCell className="max-w-56 truncate font-medium" title={projectName}>
                        {projectName}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span>
                            {when}
                            {live ? ` · ${t('replay.history.live')}` : ''}
                          </span>
                          {compact ? <OriginChip origin={session.origin} /> : null}
                        </div>
                        {title ? (
                          <div
                            className="max-w-80 truncate text-caption text-fg-secondary"
                            title={title}
                          >
                            {title}
                          </div>
                        ) : null}
                      </TableCell>
                      {!compact ? (
                        <TableCell>
                          <OriginChip origin={session.origin} />
                        </TableCell>
                      ) : null}
                      <TableCell>
                        {end >= started
                          ? formatDuration(end - started)
                          : t('replay.history.unavailable')}
                      </TableCell>
                      {session.eventCount === undefined ? (
                        <TableCell className="text-fg-secondary">
                          {t('replay.history.unavailable')}
                        </TableCell>
                      ) : (
                        <TableCell>{formatNumber(session.eventCount)}</TableCell>
                      )}
                      <TableCell className="text-right">
                        <Button asChild variant="secondary" size="sm">
                          <Link
                            href={replayHref(session.sessionId)}
                            aria-label={t('replay.history.rever-label', {
                              projeto: projectName,
                              sessao: title ?? when,
                            })}
                          >
                            {t('replay.history.action')}
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          {moreError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 text-small text-feedback-danger-text"
            >
              <span>{t('replay.history.error-more')}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (nextCursor !== null) void loadMore(nextCursor);
                }}
              >
                {t('common.retry')}
              </Button>
            </div>
          ) : nextCursor !== null ? (
            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={loadingMore}
                onClick={() => {
                  void loadMore(nextCursor);
                }}
              >
                {t('replay.history.load-more')}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
