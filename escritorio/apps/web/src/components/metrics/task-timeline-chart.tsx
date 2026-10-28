// Task timeline (Gantt) in hand-made SVG: the main thread, then one bar per task (M-03) from the call to its return, in
// the time of the session, grouped by wave (M-04) with a label row per group. A bar without an end (still running) runs to
// the last event and has a hatched end (shape, not only color). Decorative like the other charts: the table equivalent
// carries the data.
import { useId } from 'react';

import { t } from '@/lib/i18n';

import { AREA_FILL, AreaShape } from './area-shape';
import { formatDuration, niceMax } from './format';
import type { TaskBar } from './model';

export interface TaskTimelineChartProps {
  readonly bars: readonly TaskBar[];
  /** ms from the start of the session to the last event. */
  readonly totalMs: number;
  /** When given, a label row ("Onda 2", "Sem onda") opens each group of bars of the same wave (not the main bar). */
  readonly groupLabel?: ((wave: number | null) => string) | undefined;
}

const WIDTH = 640;
const LABEL_W = 176;
const RIGHT = 16;
const ROW_H = 22;
const GROUP_H = 18;
const TOP = 6;
const AXIS_H = 22;
const TICKS = 4;

const truncate = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

type Line =
  | { readonly kind: 'group'; readonly key: string; readonly label: string; readonly y: number }
  | { readonly kind: 'bar'; readonly bar: TaskBar; readonly y: number };

function layout(bars: readonly TaskBar[], groupLabel: TaskTimelineChartProps['groupLabel']) {
  const lines: Line[] = [];
  let y = TOP;
  let previous: number | null | undefined;
  for (const bar of bars) {
    if (groupLabel !== undefined && bar.key !== 'main' && bar.wave !== previous) {
      previous = bar.wave;
      lines.push({
        kind: 'group',
        key: `group-${String(bar.wave)}`,
        label: groupLabel(bar.wave),
        y,
      });
      y += GROUP_H;
    }
    lines.push({ kind: 'bar', bar, y });
    y += ROW_H;
  }
  return { lines, bottom: y };
}

export function TaskTimelineChart({ bars, totalMs, groupLabel }: TaskTimelineChartProps) {
  const id = useId();
  const plotW = WIDTH - LABEL_W - RIGHT;
  const max = niceMax(Math.max(1, totalMs));
  const { lines, bottom } = layout(bars, groupLabel);
  const height = bottom + AXIS_H;
  const x = (ms: number): number => LABEL_W + (plotW * Math.min(ms, max)) / max;

  return (
    <svg
      viewBox={`0 0 ${String(WIDTH)} ${String(height)}`}
      className="h-auto w-full"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <pattern
          id={`${id}-open`}
          width="5"
          height="5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <path d="M0 0V5" className="stroke-chart-label" strokeWidth="1.5" />
        </pattern>
      </defs>
      {Array.from({ length: TICKS + 1 }, (_, i) => {
        const value = (max * i) / TICKS;
        return (
          <g key={i}>
            <line
              x1={x(value)}
              x2={x(value)}
              y1={TOP}
              y2={bottom}
              className="stroke-chart-grid"
              strokeWidth="1"
            />
            <text
              x={x(value)}
              y={height - 6}
              textAnchor="middle"
              className="fill-chart-label text-caption tabular-nums"
            >
              {formatDuration(value)}
            </text>
          </g>
        );
      })}
      {lines.map((line) => {
        if (line.kind === 'group') {
          return (
            <text
              key={line.key}
              x={4}
              y={line.y + GROUP_H / 2 + 2}
              dominantBaseline="central"
              className="fill-chart-label text-caption font-medium"
            >
              {line.label}
            </text>
          );
        }
        const { bar, y } = line;
        const open = bar.endMs === null;
        const end = bar.endMs ?? totalMs;
        const startX = x(bar.startMs);
        return (
          <g key={bar.key}>
            <title>
              {open
                ? `${bar.label} · ${formatDuration(end - bar.startMs)} · ${t('metricas.chart.tasks.open')}`
                : `${bar.label} · ${formatDuration(end - bar.startMs)}`}
            </title>
            <AreaShape area={bar.area} x={10} y={y + ROW_H / 2} r={4.5} />
            <text
              x={24}
              y={y + ROW_H / 2}
              dominantBaseline="central"
              className="fill-fg-primary text-caption"
            >
              {truncate(bar.label, 24)}
            </text>
            <rect
              x={startX}
              y={y + 4}
              width={Math.max(2, x(end) - startX)}
              height={ROW_H - 8}
              rx="2"
              className={bar.area === null ? 'fill-accent-fill' : AREA_FILL[bar.area]}
            />
            {open ? (
              <rect
                x={Math.max(startX, x(end) - 12)}
                y={y + 4}
                width={Math.min(12, Math.max(2, x(end) - startX))}
                height={ROW_H - 8}
                fill={`url(#${id}-open)`}
              />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
