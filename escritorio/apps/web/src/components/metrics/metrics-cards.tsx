'use client';

// The charts of the metrics screen, each as a `ChartCard` (chart + table equivalent). All text goes through `t()`;
// figures are formatted for pt-BR. The rows come from `MetricsV1` (`getMetricsV1`) through the pure derivations of
// ./model.ts. Agent content (task descriptions) only through `PlainText`.
import type { AgentArea } from '@escritorio/contracts';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';

import { replayHref } from '@/components/shell/routes';
import { Checkbox } from '@/components/ui/checkbox';
import { PlainText } from '@/components/untrusted/plain-text';
import { t } from '@/lib/i18n';

import { AREA_NAMES } from './area-shape';
import { BarChart, type BarRow } from './bar-chart';
import { ChartCard } from './chart-card';
import { ChartLegend } from './chart-legend';
import { DataTable, type Column } from './data-table';
import { formatCompact, formatDuration, formatInteger } from './format';
import {
  groupByLead,
  sortDescending,
  totalTokens,
  type AgentRow,
  type Bottlenecks,
  type CategoryRow,
  type ProjectMetricsV1,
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

/** "1 min 30 s" for a closed agent, "1 min 30 s · em andamento" for one still working (its duration is partial). */
const durationText = (row: Pick<AgentRow, 'durationMs' | 'open'>): string =>
  row.durationMs === null
    ? ''
    : row.open
      ? t('metricas.duration.partial', { tempo: formatDuration(row.durationMs) })
      : formatDuration(row.durationMs);

/** A card that has nothing to draw for this scope, with the reason. */
function EmptyCard({ title, view, text }: { title: string; view: ChartView; text: string }) {
  return (
    <ChartCard title={title} summary={null} view={view} chart={null} table={null} empty={text} />
  );
}

// ------------------------------------------------------------------------------------------------ duration

export function DurationCard({
  title,
  rows: input,
  view,
  noTools,
}: {
  readonly title: string;
  readonly rows: readonly AgentRow[];
  readonly view: ChartView;
  /** The scope had no tool call and no agent: say so instead of an empty chart. */
  readonly noTools: boolean;
}) {
  const rows = sortDescending(input, (r) => r.durationMs);
  const bars: BarRow[] = rows.map((r) => ({
    key: r.key,
    label: r.label,
    area: r.area,
    value: r.durationMs,
    valueText: durationText(r),
    title:
      r.durationMs === null
        ? `${r.label}: ${t('metricas.unavailable.duration')}`
        : `${r.label}: ${durationText(r)}`,
  }));
  const columns: Column<AgentRow>[] = [
    agentColumn(),
    areaColumn(),
    {
      id: 'duration',
      header: t('metricas.tile.duration'),
      numeric: true,
      sort: (row) => row.durationMs,
      cell: (row) => (row.durationMs === null ? unavailable() : durationText(row)),
    },
  ];
  return (
    <ChartCard
      title={title}
      summary={summaryOf(bars)}
      view={view}
      empty={noTools && rows.length === 0 ? t('metricas.no-tools') : undefined}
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
  title,
  rows: base,
  view,
  groupable,
}: {
  readonly title: string;
  readonly rows: readonly AgentRow[];
  readonly view: ChartView;
  /** Offers "Agrupar por lead" (rows of agents; not for areas). */
  readonly groupable: boolean;
}) {
  const [byLead, setByLead] = useState(false);
  const rows = sortDescending(groupable && byLead ? groupByLead(base) : base, (r) =>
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
  const checkboxId = 'metricas-by-lead';
  return (
    <ChartCard
      title={title}
      summary={summaryOf(bars)}
      view={view}
      chart={
        <>
          {groupable ? (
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
          ) : null}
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

const waveText = (wave: number | null): string =>
  wave === null ? t('metricas.chart.tasks.no-wave') : t('metricas.chart.tasks.wave', { n: wave });

export function TasksCard({
  bars,
  totalMs,
  view,
  sessionId,
}: {
  /** `null` = the scope has no tasks (project): pick a session. */
  readonly bars: readonly TaskBar[] | null;
  /** ms from the first to the last event of the session. */
  readonly totalMs: number;
  readonly view: ChartView;
  readonly sessionId: string | null;
}) {
  const title = t('metricas.chart.tasks');
  if (bars === null)
    return <EmptyCard title={title} view={view} text={t('metricas.chart.pick-session')} />;
  const grouped = bars.some((b) => b.wave !== null);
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
      id: 'task',
      header: t('metricas.chart.tasks.col.task'),
      sort: (row) => row.task,
      cell: (row) => (row.task === null ? '—' : <PlainText text={row.task} />),
    },
    ...(grouped
      ? [
          {
            id: 'wave',
            header: t('metricas.chart.tasks.col.wave'),
            numeric: true,
            sort: (row: TaskBar) => row.wave,
            cell: (row: TaskBar) => (row.key === 'main' ? '—' : waveText(row.wave)),
          },
        ]
      : []),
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
    ...(sessionId === null
      ? []
      : [
          {
            id: 'replay',
            header: t('metricas.bottlenecks.replay'),
            cell: (row: TaskBar) => (
              <Link
                href={replayHref(sessionId, row.startIso)}
                className="text-fg-link underline-offset-4 hover:text-fg-link-hover hover:underline"
              >
                {t('metricas.bottlenecks.replay')}
              </Link>
            ),
          },
        ]),
  ];
  return (
    <ChartCard
      title={title}
      summary={null}
      view={view}
      empty={bars.length === 0 ? t('metricas.no-tools') : undefined}
      chart={
        <TaskTimelineChart
          bars={bars}
          totalMs={totalMs}
          groupLabel={grouped ? waveText : undefined}
        />
      }
      legend={<ChartLegend areas={areasOf(bars)} />}
      table={
        <DataTable
          caption={t('metricas.chart.table-caption', { grafico: title })}
          columns={columns}
          rows={bars}
          rowKey={(r) => r.key}
        />
      }
    />
  );
}

// ------------------------------------------------------------------------------------------------ actions

const categoryLabel = (row: CategoryRow): string => t(`metricas.category.${row.id}`);

export function ActionsCard({
  rows,
  view,
}: {
  /** `null` = the scope has no categories (project): pick a session. */
  readonly rows: readonly CategoryRow[] | null;
  readonly view: ChartView;
}) {
  const title = t('metricas.chart.actions');
  if (rows === null)
    return <EmptyCard title={title} view={view} text={t('metricas.chart.pick-session')} />;
  const bars: BarRow[] = rows.map((r) => {
    const label = categoryLabel(r);
    return {
      key: r.id,
      label,
      area: null,
      value: r.actions,
      valueText: formatInteger(r.actions),
      title: `${label}: ${t('metricas.chart.actions.actions')} ${formatInteger(r.actions)}, ${t('metricas.chart.actions.errors')} ${formatInteger(r.errors)}`,
      ...(r.errors > 0
        ? { secondary: { value: r.errors, valueText: formatInteger(r.errors) } }
        : {}),
    };
  });
  const columns: Column<CategoryRow>[] = [
    { id: 'category', header: title, sort: categoryLabel, cell: categoryLabel },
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

function ReplayLink({ sessionId, at }: { sessionId: string | null; at: string | null }) {
  if (sessionId === null) return null;
  return (
    <Link
      href={replayHref(sessionId, at ?? undefined)}
      className="ml-3 text-fg-link underline-offset-4 hover:text-fg-link-hover hover:underline"
    >
      {t('metricas.bottlenecks.replay')}
    </Link>
  );
}

function Who({ label, name }: { label: string; name: string | null }) {
  return (
    <>
      {label}
      {name === null ? null : (
        <span className="ml-2 font-mono text-caption text-fg-tertiary">{name}</span>
      )}
    </>
  );
}

function BottleneckList({
  id,
  title,
  items,
}: {
  readonly id: string;
  readonly title: string;
  readonly items: readonly { readonly key: string; readonly node: ReactNode }[];
}) {
  return (
    <div className="flex flex-col gap-stack-xs">
      <h4 id={id} className="text-small font-medium text-fg-secondary">
        {title}
      </h4>
      {items.length === 0 ? (
        <p className="text-small text-fg-tertiary">{t('metricas.bottlenecks.none')}</p>
      ) : (
        <ol
          aria-labelledby={id}
          className="m-0 flex list-decimal flex-col gap-1 pl-5 text-small text-fg-primary"
        >
          {items.map((item) => (
            <li key={item.key} className="tabular-nums">
              {item.node}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function BottlenecksCard({
  data,
  sessionId,
}: {
  readonly data: Bottlenecks;
  /** The session of the scope (session scope): the replay links go there. */
  readonly sessionId: string | null;
}) {
  const stuckText = (reason: 'waiting' | 'pause' | 'gap', ms: number): string => {
    const tempo = formatDuration(ms);
    if (reason === 'pause') return t('metricas.bottlenecks.stuck.pause', { tempo });
    if (reason === 'gap') return t('metricas.bottlenecks.stuck.gap', { tempo });
    return t('metricas.bottlenecks.stuck.waiting', { tempo });
  };
  return (
    <section
      aria-labelledby="metricas-bottlenecks"
      className="flex min-w-0 flex-col gap-stack-sm rounded-card border border-card-border bg-card-bg p-card-padding"
    >
      <h3 id="metricas-bottlenecks" className="text-title-3 text-fg-strong">
        {t('metricas.bottlenecks')}
      </h3>
      <BottleneckList
        id="metricas-bottlenecks-slowest"
        title={t('metricas.bottlenecks.slowest')}
        items={data.slowest.map((item) => ({
          key: item.key,
          node: (
            <>
              <Who label={item.label} name={item.name} />
              {item.task === null ? null : (
                <>
                  {' · '}
                  <PlainText text={item.task} />
                </>
              )}
              {' · '}
              {item.average
                ? t('metricas.bottlenecks.slowest.average', { tempo: formatDuration(item.valueMs) })
                : formatDuration(item.valueMs)}
              <ReplayLink sessionId={sessionId} at={item.at} />
            </>
          ),
        }))}
      />
      <BottleneckList
        id="metricas-bottlenecks-corrections"
        title={t('metricas.bottlenecks.corrections')}
        items={data.corrected.map((item) => ({
          key: item.key,
          node: (
            <>
              {t('metricas.bottlenecks.corrections.item', { nome: item.label, n: item.value })}
              {item.name === null ? null : (
                <span className="ml-2 font-mono text-caption text-fg-tertiary">{item.name}</span>
              )}
              <ReplayLink sessionId={item.sessionId} at={item.at} />
            </>
          ),
        }))}
      />
      <BottleneckList
        id="metricas-bottlenecks-errors"
        title={t('metricas.bottlenecks.errors')}
        items={data.errors.map((item) => ({
          key: item.key,
          node: (
            <>
              {t('metricas.bottlenecks.errors.item', { nome: item.label, n: item.value })}
              {item.name === null ? null : (
                <span className="ml-2 font-mono text-caption text-fg-tertiary">{item.name}</span>
              )}
              <ReplayLink sessionId={item.sessionId} at={item.at} />
            </>
          ),
        }))}
      />
      <BottleneckList
        id="metricas-bottlenecks-stuck"
        title={t('metricas.bottlenecks.stuck')}
        items={data.stuck.map((item) => ({
          key: item.key,
          node: (
            <>
              <Who label={item.label} name={item.name} />
              {' · '}
              {stuckText(item.reason, item.valueMs)}
              <ReplayLink sessionId={item.sessionId} at={item.at} />
            </>
          ),
        }))}
      />
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ sessions

type SessionRow = ProjectMetricsV1['sessionsList'][number];

const DATE = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export function SessionsCard({ sessions }: { readonly sessions: readonly SessionRow[] }) {
  const title = t('metricas.sessions.title');
  const columns: Column<SessionRow>[] = [
    {
      id: 'start',
      header: t('metricas.sessions.col.start'),
      sort: (row) => row.from,
      cell: (row) => (
        <>
          {DATE.format(new Date(row.from))}
          {row.active ? (
            <span className="ml-2 text-caption text-fg-tertiary">
              {t('metricas.sessions.active')}
            </span>
          ) : null}
        </>
      ),
    },
    {
      id: 'duration',
      header: t('metricas.tile.duration'),
      numeric: true,
      sort: (row) => row.durationMs,
      cell: (row) => formatDuration(row.durationMs),
    },
    {
      id: 'agents',
      header: t('metricas.sessions.col.agents'),
      numeric: true,
      sort: (row) => row.agents,
      cell: (row) => formatInteger(row.agents),
    },
    {
      id: 'waves',
      header: t('metricas.sessions.col.waves'),
      numeric: true,
      sort: (row) => row.waves,
      cell: (row) => formatInteger(row.waves),
    },
    {
      id: 'actions',
      header: t('metricas.tile.actions'),
      numeric: true,
      sort: (row) => row.toolCalls,
      cell: (row) => formatInteger(row.toolCalls),
    },
    {
      id: 'errors',
      header: t('metricas.tile.errors'),
      numeric: true,
      sort: (row) => row.toolErrors,
      cell: (row) => formatInteger(row.toolErrors),
    },
    {
      id: 'tokens',
      header: t('metricas.tile.tokens'),
      numeric: true,
      sort: (row) => (row.tokens === null ? null : row.tokens.total),
      cell: (row) => (row.tokens === null ? unavailable() : formatInteger(row.tokens.total)),
    },
    {
      id: 'replay',
      header: t('metricas.bottlenecks.replay'),
      cell: (row) => (
        <Link
          href={replayHref(row.sessionId)}
          className="text-fg-link underline-offset-4 hover:text-fg-link-hover hover:underline"
        >
          {t('metricas.bottlenecks.replay')}
        </Link>
      ),
    },
  ];
  return (
    <section
      aria-labelledby="metricas-sessions"
      className="flex min-w-0 flex-col gap-stack-sm rounded-card border border-card-border bg-card-bg p-card-padding"
    >
      <h3 id="metricas-sessions" className="text-title-3 text-fg-strong">
        {title}
      </h3>
      <div
        className="overflow-x-auto"
        role="region"
        aria-label={t('metricas.chart.table-caption', { grafico: title })}
        tabIndex={0}
      >
        <DataTable
          caption={title}
          columns={columns}
          rows={sessions}
          rowKey={(r) => r.sessionId}
          initialSort={{ id: 'start', direction: 'desc' }}
        />
      </div>
    </section>
  );
}
