// Task timeline (Gantt) in hand-made SVG: one bar per agent from its arrival to its report, grouped by area order, in the
// time of the session. A bar without an end (the agent is still running) runs to the last event and has a dashed end
// (shape, not only color). Decorative like the other charts: the table equivalent carries the data.
import { useId } from 'react';

import { t } from '@/lib/i18n';

import { AREA_FILL, AreaShape } from './area-shape';
import { formatDuration, niceMax } from './format';
import type { TaskBar } from './model';

export interface TaskTimelineChartProps {
  readonly bars: readonly TaskBar[];
  /** ms from the start of the session to the last event. */
  readonly totalMs: number;
}

const WIDTH = 640;
const LABEL_W = 176;
const RIGHT = 16;
const ROW_H = 22;
const TOP = 6;
const AXIS_H = 22;
const TICKS = 4;

const truncate = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

export function TaskTimelineChart({ bars, totalMs }: TaskTimelineChartProps) {
  const id = useId();
  const plotW = WIDTH - LABEL_W - RIGHT;
  const max = niceMax(Math.max(1, totalMs));
  const height = TOP + bars.length * ROW_H + AXIS_H;
  const x = (ms: number): number => LABEL_W + (plotW * ms) / max;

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
              y2={TOP + bars.length * ROW_H}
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
      {bars.map((bar, index) => {
        const y = TOP + index * ROW_H;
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
