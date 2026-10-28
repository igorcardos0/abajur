'use client';

// The charts of the metrics screen, each as a `ChartCard` (chart + table equivalent). All text goes through `t()`;
// figures are formatted for pt-BR. The data comes from `MetricsV0` and, for the session scope, from the events of the
// timeline (L-13: tasks and categories are not in the contract yet).
import type { AgentArea, NormalizedEvent } from '@escritorio/contracts';
import Link from 'next/link';
import { useState } from 'react';

import { Checkbox } from '@/components/ui/checkbox';
import { replayHref } from '@/components/shell/routes';
import { t } from '@/lib/i18n';

import { AREA_NAMES } from './area-shape';
import { BarChart, type BarRow } from './bar-chart';
import { ChartCard } from './chart-card';
import { ChartLegend } from './chart-legend';
import { DataTable, type Column } from './data-table';
import { formatCompact, formatDuration, formatInteger } from './format';
import {
  agentRows,
  categoryRows,
  groupByLead,
  sortDescending,
  taskBars,
  totalTokens,
  type AgentRow,
  type CategoryRow,
  type MetricsV0,
  type TaskBar,
  type Tokens,
} from './model';
import { TaskTimelineChart } from './task-timeline-chart';

export type ChartView = 'chart' | 'table';

function areasOf(rows: readonly { readonly area: AgentArea | null }[]): AgentArea[] {
  const present = new Set(rows.flatMap((r) => (r.area === null ? [] : [r.area])));
  return (Object.keys(AREA_NAMES) as AgentArea[]).filter((a) => present.has(a));
}

function summaryOf(rows: readonly BarRow[]): string | null {
  if (rows.length === 0) return null;
  return rows
    .slice(0, 3)
    .map((r) => `${r.label} ${r.value === null ? t('metricas.unavailable') : r.valueText}`)
    .join(' · ');
}

const agentColumn = (): Column<AgentRow> => ({
  id: 'agent',
  header: t('escritorio.list.col.agent'),
  sort: (row) => row.label,
  cell: (row) => (
    <>
      {row.label}
      {row.name === null ? null : (
        <span className="ml-2 font-mono text-caption text-fg-tertiary">{row.name}</span>
      )}
    </>
  ),
});

const areaColumn = (): Column<AgentRow> => ({
  id: 'area',
  header: t('escritorio.list.col.area'),
  sort: (row) => (row.area === null ? null : AREA_NAMES[row.area]),
  cell: (row) => (row.area === null ? '—' : AREA_NAMES[row.area]),
});

const unavailable = (): string => t('metricas.unavailable');

// ------------------------------------------------------------------------------------------------ duration

export function DurationCard({
  metrics,
  view,
}: {
  readonly metrics: MetricsV0;
  readonly view: ChartView;
}) {
  const rows = sortDescending(agentRows(metrics), (r) => r.durationMs);
  const bars: BarRow[] = rows.map((r) => ({
    key: r.key,
    label: r.label,
    area: r.area,
    value: r.durationMs,
    valueText: r.durationMs === null ? '' : formatDuration(r.durationMs),
    title:
      r.durationMs === null
        ? `${r.label}: ${t('metricas.unavailable.duration')}`
        : `${r.label}: ${formatDuration(r.durationMs)}`,
  }));
  const columns: Column<AgentRow>[] = [
    agentColumn(),
    areaColumn(),
    {
      id: 'duration',
      header: t('metricas.tile.duration'),
      numeric: true,
      sort: (row) => row.durationMs,
      cell: (row) => (row.durationMs === null ? unavailable() : formatDuration(row.durationMs)),
    },
  ];
  const title = t('metricas.chart.duration');
  return (
    <ChartCard
      title={title}
      summary={summaryOf(bars)}
      view={view}
      empty={metrics.toolCalls === 0 && rows.length === 0 ? t('metricas.no-tools') : undefined}
      chart={<BarChart rows={bars} formatTick={formatDuration} />}
      legend={<ChartLegend areas={areasOf(rows)} />}
      table={
        <DataTable
          caption={t('metricas.chart.table-caption', { grafico: title })}
          columns={columns}
          rows={rows}
          rowKey={(r) => r.key}
          initialSort={{ id: 'duration', direction: 'desc' }}
        />
      }
    />
  );
}

// ------------------------------------------------------------------------------------------------ tokens

function tokenLines(tokens: Tokens): string {
  return [
    t('metricas.tile.tokens.in', { n: tokens.input }),
    t('metricas.tile.tokens.out', { n: tokens.output }),
    t('metricas.tile.tokens.cache', { n: tokens.cacheCreation + tokens.cacheRead }),
  ].join(' · ');
}

export function TokensCard({
  metrics,
  view,
}: {
  readonly metrics: MetricsV0;
  readonly view: ChartView;
}) {
  const [byLead, setByLead] = useState(false);
  const base = agentRows(metrics);
  const rows = sortDescending(byLead ? groupByLead(base) : base, (r) =>
    r.tokens === null ? null : totalTokens(r.tokens),
  );
  const bars: BarRow[] = rows.map((r) => ({
    key: r.key,
    label: r.label,
    area: r.area,
    value: r.tokens === null ? null : totalTokens(r.tokens),
    valueText: r.tokens === null ? '' : formatCompact(totalTokens(r.tokens)),
    title:
      r.tokens === null
        ? `${r.label}: ${t('metricas.unavailable.tokens')}`
        : `${r.label}: ${tokenLines(r.tokens)}`,
  }));
  const columns: Column<AgentRow>[] = [
    agentColumn(),
    {
      id: 'tokens',
      header: t('metricas.chart.axis.tokens'),
      numeric: true,
      sort: (row) => (row.tokens === null ? null : totalTokens(row.tokens)),
      cell: (row) =>
        row.tokens === null ? (
          unavailable()
        ) : (
          <>
            {formatInteger(totalTokens(row.tokens))}
            <span className="block text-caption text-fg-tertiary">{tokenLines(row.tokens)}</span>
          </>
        ),
    },
  ];
  const title = t('metricas.chart.tokens');
  const checkboxId = 'metricas-by-lead';
  return (
    <ChartCard
      title={title}
      summary={summaryOf(bars)}
      view={view}
      chart={
        <>
          <div className="flex items-center gap-2">
            <Checkbox
              id={checkboxId}
              checked={byLead}
              onCheckedChange={(checked) => {
                setByLead(checked === true);
              }}
            />
            <label htmlFor={checkboxId} className="text-small text-fg-secondary">
              {t('metricas.chart.tokens.by-lead')}
            </label>
          </div>
          <BarChart rows={bars} formatTick={formatCompact} />
        </>
      }
      legend={<ChartLegend areas={areasOf(rows)} />}
      table={
        <DataTable
          caption={t('metricas.chart.table-caption', { grafico: title })}
          columns={columns}
          rows={rows}
          rowKey={(r) => r.key}
          initialSort={{ id: 'tokens', direction: 'desc' }}
        />
      }
    />
  );
}

// ------------------------------------------------------------------------------------------------ tasks

export function TasksCard({
  metrics,
  view,
  events,
  loading,
}: {
  readonly metrics: MetricsV0;
  readonly view: ChartView;
  /** `null` = the scope has no events (project): the contract has no per-task metric yet (L-13). */
  readonly events: readonly NormalizedEvent[] | null;
  readonly loading: boolean;
}) {
  const title = t('metricas.chart.tasks');
  if (events === null) {
    return (
      <ChartCard
        title={title}
        summary={null}
        view={view}
        chart={null}
        table={null}
        empty={t('metricas.bottlenecks.unavailable')}
      />
    );
  }
  if (loading && events.length === 0) {
    return (
      <ChartCard
        title={title}
        summary={null}
        view={view}
        chart={null}
        table={null}
        empty={t('common.loading')}
      />
    );
  }
  const bars = taskBars(events, metrics.from, metrics.to);
  const totalMs =
    metrics.from === null || metrics.to === null
      ? 0
      : Date.parse(metrics.to) - Date.parse(metrics.from);
  const columns: Column<TaskBar>[] = [
    {
      id: 'agent',
      header: t('escritorio.list.col.agent'),
      cell: (row) => (
        <>
          {row.label}
          {row.name === null ? null : (
            <span className="ml-2 font-mono text-caption text-fg-tertiary">{row.name}</span>
          )}
        </>
      ),
    },
    {
      id: 'start',
      header: t('metricas.chart.axis.time'),
      numeric: true,
      sort: (row) => row.startMs,
      cell: (row) => formatDuration(row.startMs),
    },
    {
      id: 'duration',
      header: t('metricas.tile.duration'),
      numeric: true,
      sort: (row) => (row.endMs === null ? null : row.endMs - row.startMs),
      cell: (row) =>
        row.endMs === null
          ? t('metricas.chart.tasks.open')
          : formatDuration(row.endMs - row.startMs),
    },
  ];
  return (
    <ChartCard
      title={title}
      summary={null}
      view={view}
      empty={bars.length === 0 ? t('metricas.no-tools') : undefined}
      chart={<TaskTimelineChart bars={bars} totalMs={totalMs} />}
      legend={<ChartLegend areas={areasOf(bars)} />}
      table={
        <DataTable
          caption={t('metricas.chart.table-caption', { grafico: title })}
          columns={columns}
          rows={bars}
          rowKey={(r) => r.key}
          initialSort={{ id: 'start', direction: 'asc' }}
        />
      }
    />
  );
}

// ------------------------------------------------------------------------------------------------ actions

export function ActionsCard({
  view,
  events,
  loading,
}: {
  readonly view: ChartView;
  readonly events: readonly NormalizedEvent[] | null;
  readonly loading: boolean;
}) {
  const title = t('metricas.chart.actions');
  if (events === null) {
    return (
      <ChartCard
        title={title}
        summary={null}
        view={view}
        chart={null}
        table={null}
        empty={t('metricas.bottlenecks.unavailable')}
      />
    );
  }
  if (loading && events.length === 0) {
    return (
      <ChartCard
        title={title}
        summary={null}
        view={view}
        chart={null}
        table={null}
        empty={t('common.loading')}
      />
    );
  }
  const rows = categoryRows(events);
  const bars: BarRow[] = rows.map((r) => ({
    key: r.id,
    label: r.label,
    area: null,
    value: r.actions,
    valueText: formatInteger(r.actions),
    title: `${r.label}: ${t('metricas.chart.actions.actions')} ${formatInteger(r.actions)}, ${t('metricas.chart.actions.errors')} ${formatInteger(r.errors)}`,
    ...(r.errors > 0 ? { secondary: { value: r.errors, valueText: formatInteger(r.errors) } } : {}),
  }));
  const columns: Column<CategoryRow>[] = [
    { id: 'category', header: title, sort: (row) => row.label, cell: (row) => row.label },
    {
      id: 'actions',
      header: t('metricas.chart.actions.actions'),
      numeric: true,
      sort: (row) => row.actions,
      cell: (row) => formatInteger(row.actions),
    },
    {
      id: 'errors',
      header: t('metricas.chart.actions.errors'),
      numeric: true,
      sort: (row) => row.errors,
      cell: (row) => formatInteger(row.errors),
    },
  ];
  return (
    <ChartCard
      title={title}
      summary={summaryOf(bars)}
      view={view}
      empty={rows.length === 0 ? t('metricas.no-tools') : undefined}
      chart={<BarChart rows={bars} formatTick={formatInteger} />}
      table={
        <DataTable
          caption={t('metricas.chart.table-caption', { grafico: title })}
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          initialSort={{ id: 'actions', direction: 'desc' }}
        />
      }
    />
  );
}

// ------------------------------------------------------------------------------------------------ bottlenecks

const BOTTLENECK_ITEMS = 5;

export function BottlenecksCard({
  metrics,
  sessionId,
  startOf,
}: {
  readonly metrics: MetricsV0;
  readonly sessionId: string | null;
  readonly startOf: (key: string) => string | null;
}) {
  const slowest = sortDescending(agentRows(metrics), (r) => r.durationMs)
    .filter((r) => r.durationMs !== null)
    .slice(0, BOTTLENECK_ITEMS);
  return (
    <section
      aria-labelledby="metricas-bottlenecks"
      className="flex min-w-0 flex-col gap-stack-sm rounded-card border border-card-border bg-card-bg p-card-padding"
    >
      <h3 id="metricas-bottlenecks" className="text-title-3 text-fg-strong">
        {t('metricas.bottlenecks')}
      </h3>
      <div className="flex flex-col gap-stack-xs">
        <h4 className="text-small font-medium text-fg-secondary">
          {t('metricas.bottlenecks.slowest')}
        </h4>
        {slowest.length === 0 ? (
          <p className="text-small text-fg-tertiary">{t('metricas.bottlenecks.unavailable')}</p>
        ) : (
          <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-small text-fg-primary">
            {slowest.map((row) => {
              const start = sessionId === null ? null : startOf(row.key);
              return (
                <li key={row.key} className="tabular-nums">
                  {row.label}
                  {row.name === null ? null : (
                    <span className="ml-2 font-mono text-caption text-fg-tertiary">{row.name}</span>
                  )}
                  {' · '}
                  {row.durationMs === null ? '' : formatDuration(row.durationMs)}
                  {sessionId === null ? null : (
                    <Link
                      href={replayHref(sessionId, start ?? undefined)}
                      className="ml-3 text-fg-link underline-offset-4 hover:text-fg-link-hover hover:underline"
                    >
                      {t('metricas.bottlenecks.replay')}
                    </Link>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {(['metricas.bottlenecks.corrections', 'metricas.bottlenecks.stuck'] as const).map((key) => (
        <div key={key} className="flex flex-col gap-stack-xs">
          <h4 className="text-small font-medium text-fg-secondary">{t(key)}</h4>
          <p className="text-small text-fg-tertiary">{t('metricas.bottlenecks.unavailable')}</p>
        </div>
      ))}
    </section>
  );
}
