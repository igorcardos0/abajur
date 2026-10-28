'use client';

// SEAM: owner sub B (metrics screen body, docs/design/ux/metricas.md). Sub A mounts it in the "Metricas" tab of the
// session page; the route /metricas/ (sub B) renders it with scope "project" or the project picker.
//
// Scope `session`: figures of one session (`getMetrics({ scope: 'session' })`) plus the charts built from its events.
// Scope `project`: the sessions added up, or one of them chosen in "Sessões". A value the contract does not have is
// "indisponível", never 0 (premise P8).
import { BarChart3 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { EmptyState } from '@/components/feedback/empty-state';
import { InlineError } from '@/components/feedback/inline-error';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { useToast } from '@/components/feedback/toast';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcQuery, type QueryResult } from '@/lib/ipc';

import { formatCompact, formatDuration, formatInteger, formatPercent } from './format';
import {
  ActionsCard,
  BottlenecksCard,
  DurationCard,
  TasksCard,
  TokensCard,
  type ChartView,
} from './metrics-cards';
import { MetricTile } from './metric-tile';
import type { MetricsV0 } from './model';
import { SegmentedControl } from './segmented-control';
import { useChartEvents, useRefreshEvery } from './use-metrics-data';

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
  readonly metrics: QueryResult<MetricsV0>;
  /** Number for the "Sessões" tile. */
  readonly sessionCount: number | null;
  /** Session whose events feed the task and category charts; `null` = project scope. */
  readonly chartSessionId: string | null;
  readonly live: boolean;
  readonly toolbar?: ReactNode;
  readonly footer?: ReactNode;
}

function MetricsBody({ metrics, sessionCount, chartSessionId, live, toolbar, footer }: BodyProps) {
  const [view, setView] = useState<ChartView>('chart');
  const chart = useChartEvents(chartSessionId);
  useRefreshEvery(() => {
    metrics.refetch();
    chart.refetch();
  }, live);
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
  const allUnavailable = data.durationMs === null && data.tokens === null && data.toolCalls === 0;
  const events = chartSessionId === null ? null : chart.events;
  const startOf = (key: string): string | null =>
    chart.events.find((e) => e.kind === 'agent_start' && e.agent_id === key)?.ts ?? null;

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
      {allUnavailable ? (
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
          value={data.durationMs === null ? null : formatDuration(data.durationMs)}
          unavailableReason={t('metricas.unavailable.duration')}
        />
        <MetricTile
          label={t('metricas.tile.sessions')}
          value={sessionCount === null ? null : formatInteger(sessionCount)}
        />
        <MetricTile
          label={t('metricas.tile.tokens')}
          value={
            data.tokens === null
              ? null
              : formatCompact(
                  data.tokens.input +
                    data.tokens.output +
                    data.tokens.cacheCreation +
                    data.tokens.cacheRead,
                )
          }
          unavailableReason={t('metricas.unavailable.tokens')}
          details={
            data.tokens === null
              ? []
              : [
                  t('metricas.tile.tokens.in', { n: formatCompact(data.tokens.input) }),
                  t('metricas.tile.tokens.out', { n: formatCompact(data.tokens.output) }),
                  t('metricas.tile.tokens.cache', {
                    n: formatCompact(data.tokens.cacheCreation + data.tokens.cacheRead),
                  }),
                ]
          }
        />
        <MetricTile label={t('metricas.tile.actions')} value={formatInteger(data.toolCalls)} />
        <MetricTile
          label={t('metricas.tile.errors')}
          value={formatInteger(data.errors)}
          details={
            data.toolCalls > 0
              ? [t('metricas.tile.errors.rate', { p: formatPercent(data.errors / data.toolCalls) })]
              : []
          }
        />
      </section>

      <div className="grid gap-stack-md wide:grid-cols-2">
        <DurationCard metrics={data} view={view} />
        <TokensCard metrics={data} view={view} />
        <TasksCard
          metrics={data}
          view={view}
          events={events}
          loading={chart.status === 'loading' || !chart.complete}
        />
        <ActionsCard
          view={view}
          events={events}
          loading={chart.status === 'loading' || !chart.complete}
        />
      </div>
      <BottlenecksCard metrics={data} sessionId={chartSessionId} startOf={startOf} />
      {footer}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ session scope

function SessionMetrics({ sessionId }: { readonly sessionId: string }) {
  const metrics = useIpcQuery('getMetrics', { scope: 'session', sessionId });
  const sessions = useIpcQuery('listSessions', { limit: 200 });
  const status =
    sessions.status === 'ready'
      ? sessions.data.items.find((s) => s.sessionId === sessionId)?.status
      : undefined;
  const live = status === 'active' || status === 'waiting_user' || status === 'idle';
  return <MetricsBody metrics={metrics} sessionCount={1} chartSessionId={sessionId} live={live} />;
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
  const metrics = useIpcQuery('getMetrics', input);
  const anyActive = sessionItems.some(
    (s) => s.status === 'active' || s.status === 'waiting_user' || s.status === 'idle',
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
        <Select
          value={selected}
          onValueChange={(id) => {
            setChosen(id);
            setFilter('all');
            onProjectChange?.(id);
          }}
        >
          <SelectTrigger aria-label={t('metricas.scope.project')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((p) => (
              <SelectItem key={p.projectId} value={p.projectId}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      <label className="flex items-center gap-2 text-small text-fg-secondary">
        {t('metricas.scope.sessions')}
        <Select value={activeFilter} onValueChange={setFilter}>
          <SelectTrigger aria-label={t('metricas.scope.sessions')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('metricas.scope.sessions.all')}</SelectItem>
            {sessionItems.map((s) => (
              <SelectItem key={s.sessionId} value={s.sessionId}>
                {DATE.format(new Date(s.startedAt))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
      chartSessionId={activeFilter === 'all' ? null : activeFilter}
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
