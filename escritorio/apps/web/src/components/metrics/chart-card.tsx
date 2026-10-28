// ChartCard: a `figure` with its `figcaption` (the title), a one-line text summary, and either the chart or the table. The
// table equivalent always exists for assistive technology: in "Gráfico" mode it is in the page but visually hidden.
import { cn } from 'cn';
import { useId, type ReactNode } from 'react';

import { t } from '@/lib/i18n';

export interface ChartCardProps {
  readonly title: string;
  /** Text summary read before the table ("TechLead 2 h 10 min · UI 58 min"). */
  readonly summary: string | null;
  readonly view: 'chart' | 'table';
  readonly chart: ReactNode;
  readonly table: ReactNode;
  /** Replaces both when there is nothing to draw (e.g. "Nenhuma ferramenta usada nesta sessão."). */
  readonly empty?: string | undefined;
  readonly legend?: ReactNode;
  readonly className?: string;
}

export function ChartCard({
  title,
  summary,
  view,
  chart,
  table,
  empty,
  legend,
  className,
}: ChartCardProps) {
  const captionId = useId();
  return (
    <figure
      aria-labelledby={captionId}
      className={cn(
        'm-0 flex min-w-0 flex-col gap-stack-sm rounded-card border border-card-border bg-card-bg p-card-padding',
        className,
      )}
    >
      <figcaption id={captionId} className="text-title-3 text-fg-strong">
        {title}
      </figcaption>
      {empty === undefined ? (
        <>
          {summary === null ? null : <p className="text-caption text-fg-secondary">{summary}</p>}
          {view === 'chart' ? (
            <>
              {chart}
              {legend}
              <div className="sr-only">{table}</div>
            </>
          ) : (
            <div
              className="overflow-x-auto"
              role="region"
              aria-label={t('metricas.chart.table-caption', { grafico: title })}
              tabIndex={0}
            >
              {table}
            </div>
          )}
        </>
      ) : (
        <p className="text-small text-fg-secondary">{empty}</p>
      )}
    </figure>
  );
}
