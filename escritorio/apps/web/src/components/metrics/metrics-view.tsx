'use client';

// SEAM: owner sub B (metrics screen body, docs/design/ux/metricas.md). Sub A mounts it in the "Metricas" tab of the
// session page; the route /metricas/ (sub B) renders it with scope "project" or the project picker.
//
// Everything comes from `getMetricsV1` (contract v1.2; docs/dados/metricas.md): no `getMetrics` (v0) and no paging of the
// timeline any more (the L-13 workaround is gone).
// Scope `session`: the figures of one session, its agents, tasks (Gantt by wave), M-07 categories and bottlenecks.
// Scope `project`: the project aggregate (by agent type, by area, the sessions list), or one session chosen in "Sessões".
// A value the contract does not have is "indisponível", never 0 (premise P8).
import { BarChart3 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { EmptyState } from '@/components/feedback/empty-state';
import { InlineError } from '@/components/feedback/inline-error';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { useToast } from '@/components/feedback/toast';
import { Button } from '@/components/ui/button';
import { NativeOption, NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcQuery, type QueryResult } from '@/lib/ipc';

import { AREA_NAMES } from './area-shape';
import { formatCompact, formatDuration, formatInteger, formatPercent } from './format';
import {
  ActionsCard,
  BottlenecksCard,
  DurationCard,
  SessionsCard,
  TasksCard,
  TokensCard,
  type ChartView,
} from './metrics-cards';
import { MetricTile } from './metric-tile';
import {
  agentRows,
  areaRows,
  categoryRows,
  isStale,
  overviewOf,
  projectBottlenecks,
  sessionBottlenecks,
  taskBars,
  typeRows,
  type MetricsV1,
  type ProjectMetricsV1,
  type SessionMetricsV1,
} from './model';
import { SegmentedControl } from './segmented-control';
import { STALE_REFRESH_MS, useRefreshEvery } from './use-metrics-data';

export type MetricsViewProps =
  | {
      readonly scope: 'session';
      readonly sessionId: string;
    }
  | {
      readonly scope: 'project';
      readonly projectId: string | null;
      /** Called when the user picks another project in the selector (the route puts it in the URL). */
      readonly onProjectChange?: (projectId: string) => void;
    };

export function MetricsView(props: MetricsViewProps): ReactNode {
  return props.scope === 'session' ? (
    <SessionMetrics sessionId={props.sessionId} />
  ) : (
    <ProjectMetrics
      projectId={props.projectId}
      {...(props.onProjectChange === undefined ? {} : { onProjectChange: props.onProjectChange })}
    />
  );
}

// ------------------------------------------------------------------------------------------------ states

function MetricsSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-stack-md">
      <div className="grid grid-cols-2 gap-stack-sm compact:grid-cols-3 wide:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <div className="grid gap-stack-md wide:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-56" />
        ))}
      </div>
    </div>
  );
}

function QueryProblem({
  query,
  onRetry,
}: {
  readonly query: Extract<QueryResult<unknown>, { status: 'error' }>;
  readonly onRetry: () => void;
}) {
  if (query.problem.code === 'NOT_FOUND')
    return <EmptyState icon={BarChart3} title={t('metricas.not-found')} />;
  return (
    <InlineError
      message={`${t('metricas.error.title')}. ${t('metricas.error.body')}`}
      retryLabel={t('metricas.error.retry')}
      onRetry={onRetry}
    />
  );
}

// ------------------------------------------------------------------------------------------------ body

interface BodyProps {
  readonly metrics: QueryResult<MetricsV1>;
  /** Number for the "Sessões" tile. */
  readonly sessionCount: number | null;
  readonly live: boolean;
  readonly toolbar?: ReactNode;
  readonly footer?: ReactNode;
}

function Charts({
  data,
  view,
  noTools,
}: {
  readonly data: SessionMetricsV1 | ProjectMetricsV1;
  readonly view: ChartView;
  readonly noTools: boolean;
}) {
  if (data.scope === 'project') {
    return (
      <>
        <div className="grid gap-stack-md wide:grid-cols-2">
          <DurationCard
            title={t('metricas.chart.duration.by-type')}
            rows={typeRows(data)}
            view={view}
            noTools={noTools}
          />
          <TokensCard
            title={t('metricas.chart.tokens.by-area')}
            rows={areaRows(data, (area) => AREA_NAMES[area])}
            view={view}
            groupable={false}
          />
          <TasksCard bars={null} totalMs={0} view={view} sessionId={null} />
          <ActionsCard rows={null} view={view} />
        </div>
        <BottlenecksCard data={projectBottlenecks(data)} sessionId={null} />
        {data.sessionsList.length > 0 ? <SessionsCard sessions={data.sessionsList} /> : null}
      </>
    );
  }
  const agents = agentRows(data);
  return (
    <>
      <div className="grid gap-stack-md wide:grid-cols-2">
        <DurationCard
          title={t('metricas.chart.duration')}
          rows={agents}
          view={view}
          noTools={noTools}
        />
        <TokensCard title={t('metricas.chart.tokens')} rows={agents} view={view} groupable />
        <TasksCard
          bars={taskBars(data)}
          totalMs={data.durationMs}
          view={view}
          sessionId={data.sessionId}
        />
        <ActionsCard rows={categoryRows(data)} view={view} />
      </div>
      <BottlenecksCard data={sessionBottlenecks(data)} sessionId={data.sessionId} />
    </>
  );
}

function MetricsBody({ metrics, sessionCount, live, toolbar, footer }: BodyProps) {
  const [view, setView] = useState<ChartView>('chart');
  const stale = metrics.status === 'ready' && isStale(metrics.data);
  useRefreshEvery(metrics.refetch, live && !stale);
  useRefreshEvery(metrics.refetch, stale, STALE_REFRESH_MS);
  const slow = useDelayedFlag(metrics.status === 'loading');

  const controls = (
    <div className="flex flex-wrap items-center justify-between gap-stack-sm">
      <div className="flex flex-wrap items-center gap-stack-sm">{toolbar}</div>
      <SegmentedControl
        value={view}
        onChange={setView}
        ariaLabel={t('metricas.title')}
        options={[
          { value: 'chart', label: t('metricas.view.chart') },
          { value: 'table', label: t('metricas.view.table') },
        ]}
      />
    </div>
  );

  if (metrics.status === 'loading') {
    return (
      <div className="flex flex-col gap-stack-md">
        {controls}
        {slow ? <MetricsSkeleton /> : <div aria-busy="true" />}
      </div>
    );
  }
  if (metrics.status === 'error') {
    return (
      <div className="flex flex-col gap-stack-md">
        {controls}
        <QueryProblem query={metrics} onRetry={metrics.refetch} />
      </div>
    );
  }
  const data = metrics.data;
  // The screen never asks for the agent scope (that is the agent panel, front C).
  if (data.scope === 'agent') return null;
  const overview = overviewOf(data);
  const tokens = overview.tokens;

  return (
    <div className="flex flex-col gap-stack-md">
      {controls}
      {live ? (
        <p
          role="status"
          className="w-fit rounded-chip border border-line-component px-chip-padding-x-md text-caption text-fg-secondary"
        >
          {t('metricas.live')}
        </p>
      ) : null}
      {overview.allUnavailable ? (
        <p
          role="status"
          className="rounded-card border border-line-component bg-surface-inset p-inset-card text-small text-fg-secondary"
        >
          {t('metricas.all-unavailable')}
        </p>
      ) : null}

      <section
        aria-label={t('metricas.title')}
        className="grid grid-cols-2 gap-stack-sm compact:grid-cols-3 wide:grid-cols-5"
      >
        <MetricTile
          label={t('metricas.tile.duration')}
          value={overview.durationMs === null ? null : formatDuration(overview.durationMs)}
          unavailableReason={t('metricas.unavailable.duration')}
          details={
            overview.durationMs !== null && data.scope === 'session' && data.active
              ? [t('metricas.duration.in-progress')]
              : []
          }
        />
        <MetricTile
          label={t('metricas.tile.sessions')}
          value={sessionCount === null ? null : formatInteger(sessionCount)}
        />
        <MetricTile
          label={t('metricas.tile.tokens')}
          value={tokens === null ? null : formatCompact(tokens.total)}
          unavailableReason={t(
            stale ? 'metricas.unavailable.tokens.stale' : 'metricas.unavailable.tokens',
          )}
          details={
            tokens === null
              ? []
              : [
                  t('metricas.tile.tokens.in', { n: formatCompact(tokens.input) }),
                  t('metricas.tile.tokens.out', { n: formatCompact(tokens.output) }),
                  t('metricas.tile.tokens.cache', {
                    n: formatCompact(tokens.cacheCreation + tokens.cacheRead),
                  }),
                ]
          }
        />
        <MetricTile label={t('metricas.tile.actions')} value={formatInteger(overview.toolCalls)} />
        <MetricTile
          label={t('metricas.tile.errors')}
          value={formatInteger(overview.errors)}
          details={
            overview.toolCalls > 0
              ? [
                  t('metricas.tile.errors.rate', {
                    p: formatPercent(overview.errors / overview.toolCalls),
                  }),
                ]
              : []
          }
        />
      </section>

      <Charts data={data} view={view} noTools={overview.toolCalls === 0} />
      {footer}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ session scope

function SessionMetrics({ sessionId }: { readonly sessionId: string }) {
  const sessions = useIpcQuery('listSessions', { limit: 200 });
  const status =
    sessions.status === 'ready'
      ? sessions.data.items.find((s) => s.sessionId === sessionId)?.status
      : undefined;
  const live = status === 'active' || status === 'waiting_user' || status === 'idle';
  // A session that is not live is re-read when the main says it changed (QA-204: the tokens of its transcripts arrive after
  // the first aggregate). A live one is refreshed every 30 s instead, not at every batch of events.
  const metrics = useIpcQuery(
    'getMetricsV1',
    { scope: 'session', sessionId },
    live ? {} : { refetchOnSessionsChanged: [sessionId] },
  );
  return <MetricsBody metrics={metrics} sessionCount={1} live={live} />;
}

// ------------------------------------------------------------------------------------------------ project scope

const DATE = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

function DeleteProjectButton({
  projectId,
  projectName,
  disabled,
}: {
  readonly projectId: string;
  readonly projectName: string;
  readonly disabled: boolean;
}) {
  const api = useEscritorio();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const reason = t('metricas.delete.disabled');
  const onClick = (): void => {
    if (disabled || busy) return;
    setBusy(true);
    void api.deleteProject({ projectId }).then((result) => {
      setBusy(false);
      if (!result.ok) {
        const text = problemText(result.error);
        toast.show({
          kind: 'error',
          title: text.title,
          ...(text.nextStep === undefined ? {} : { description: text.nextStep }),
        });
      } else if (result.data.outcome === 'deleted') {
        toast.show({ kind: 'success', title: t('metricas.deleted', { projeto: projectName }) });
      }
    });
  };
  return (
    <div className="flex justify-end">
      <Button
        variant="secondary"
        aria-disabled={disabled || busy}
        title={disabled ? reason : undefined}
        aria-describedby={disabled ? 'metricas-delete-reason' : undefined}
        onClick={onClick}
      >
        {t('metricas.delete')}
      </Button>
      {disabled ? (
        <span id="metricas-delete-reason" className="sr-only">
          {reason}
        </span>
      ) : null}
    </div>
  );
}

function ProjectMetrics({
  projectId,
  onProjectChange,
}: {
  readonly projectId: string | null;
  readonly onProjectChange?: (projectId: string) => void;
}) {
  const projects = useIpcQuery('listProjects', { limit: 200 }, { refetchOnSessionsChanged: 'all' });
  const [chosen, setChosen] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');
  const items = projects.status === 'ready' ? projects.data.items : [];
  const selected =
    [projectId, chosen].find((id) => id !== null && items.some((p) => p.projectId === id)) ??
    items[0]?.projectId ??
    null;
  const project = items.find((p) => p.projectId === selected);

  const sessions = useIpcQuery(
    'listSessions',
    selected === null ? null : { projectId: selected, limit: 200 },
    { refetchOnSessionsChanged: 'all' },
  );
  const sessionItems = sessions.status === 'ready' ? sessions.data.items : [];
  const activeFilter =
    filter !== 'all' && sessionItems.some((s) => s.sessionId === filter) ? filter : 'all';
  const input =
    selected === null || sessions.status !== 'ready' || sessionItems.length === 0
      ? null
      : activeFilter === 'all'
        ? ({ scope: 'project', projectId: selected } as const)
        : ({ scope: 'session', sessionId: activeFilter } as const);
  const anyActive = sessionItems.some(
    (s) => s.status === 'active' || s.status === 'waiting_user' || s.status === 'idle',
  );
  // Same rule as the session scope (QA-204): with nothing live, any change of a session of the project re-reads.
  const metrics = useIpcQuery(
    'getMetricsV1',
    input,
    anyActive ? {} : { refetchOnSessionsChanged: sessionItems.map((s) => s.sessionId) },
  );
  const slow = useDelayedFlag(projects.status === 'loading');

  if (projects.status === 'loading') return slow ? <MetricsSkeleton /> : <div aria-busy="true" />;
  if (projects.status === 'error')
    return <QueryProblem query={projects} onRetry={projects.refetch} />;
  if (items.length === 0 || selected === null) {
    return (
      <EmptyState
        icon={BarChart3}
        title={t('metricas.empty.title')}
        description={t('metricas.empty.body')}
      />
    );
  }

  const toolbar = (
    <>
      <label className="flex items-center gap-2 text-small text-fg-secondary">
        {t('metricas.scope.project')}
        <NativeSelect
          aria-label={t('metricas.scope.project')}
          value={selected}
          onChange={(event) => {
            const id = event.target.value;
            setChosen(id);
            setFilter('all');
            onProjectChange?.(id);
          }}
        >
          {items.map((p) => (
            <NativeOption key={p.projectId} value={p.projectId}>
              {p.name}
            </NativeOption>
          ))}
        </NativeSelect>
      </label>
      <label className="flex items-center gap-2 text-small text-fg-secondary">
        {t('metricas.scope.sessions')}
        <NativeSelect
          aria-label={t('metricas.scope.sessions')}
          value={activeFilter}
          onChange={(event) => {
            setFilter(event.target.value);
          }}
        >
          <NativeOption value="all">{t('metricas.scope.sessions.all')}</NativeOption>
          {sessionItems.map((s) => (
            <NativeOption key={s.sessionId} value={s.sessionId}>
              {DATE.format(new Date(s.startedAt))}
            </NativeOption>
          ))}
        </NativeSelect>
      </label>
    </>
  );

  if (sessions.status === 'ready' && sessionItems.length === 0) {
    return (
      <div className="flex flex-col gap-stack-md">
        <div className="flex flex-wrap items-center gap-stack-sm">{toolbar}</div>
        <EmptyState icon={BarChart3} title={t('metricas.empty-project')} />
      </div>
    );
  }

  return (
    <MetricsBody
      metrics={metrics}
      sessionCount={activeFilter === 'all' ? sessionItems.length : 1}
      live={anyActive}
      toolbar={toolbar}
      footer={
        project === undefined ? null : (
          <DeleteProjectButton
            projectId={project.projectId}
            projectName={project.name}
            disabled={anyActive}
          />
        )
      }
    />
  );
}
