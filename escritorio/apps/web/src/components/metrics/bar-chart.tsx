// Horizontal bar chart in hand-made SVG (docs/design/ux/metricas.md §5). One row per agent or category: a shape and the
// label on the left (so the area is never only a color), the bar, and the value at its end. A row without a value is a
// hatched bar with the word "indisponível". The SVG is decorative (`aria-hidden`): the figure around it carries the summary
// and the table equivalent. The bars do not animate in (no misreading while they grow).
import type { AgentArea } from '@escritorio/contracts';
import { useId } from 'react';

import { t } from '@/lib/i18n';

import { AREA_FILL, AreaShape } from './area-shape';
import { niceMax } from './format';

export interface BarRow {
  readonly key: string;
  readonly label: string;
  readonly area: AgentArea | null;
  /** `null` = unavailable. */
  readonly value: number | null;
  readonly valueText: string;
  /** Full text of the hover title. */
  readonly title: string;
  /** A second, thinner bar (errors), hatched. */
  readonly secondary?: { readonly value: number; readonly valueText: string };
}

export interface BarChartProps {
  readonly rows: readonly BarRow[];
  /** Text of an axis tick. */
  readonly formatTick: (value: number) => string;
  /** Fill of the bars of rows without an area (categories). */
  readonly neutralFill?: string;
  /** Fill class of the secondary bars. */
  readonly secondaryFill?: string;
}

const WIDTH = 640;
const LABEL_W = 176;
const VALUE_W = 104;
const ROW_H = 28;
const TOP = 6;
const AXIS_H = 22;
const TICKS = 4;

const truncate = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

export function BarChart({
  rows,
  formatTick,
  neutralFill = 'fill-accent-fill',
  secondaryFill = 'fill-feedback-danger-base',
}: BarChartProps) {
  const id = useId();
  const hatch = `${id}-hatch`;
  const errorHatch = `${id}-error-hatch`;
  const plotW = WIDTH - LABEL_W - VALUE_W;
  const max = niceMax(Math.max(0, ...rows.flatMap((r) => [r.value ?? 0, r.secondary?.value ?? 0])));
  const height = TOP + rows.length * ROW_H + AXIS_H;
  const x = (value: number): number => LABEL_W + (plotW * value) / max;

  return (
    <svg
      viewBox={`0 0 ${String(WIDTH)} ${String(height)}`}
      className="h-auto w-full"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <pattern
          id={hatch}
          width="6"
          height="6"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <path d="M0 0V6" className="stroke-chart-unavailable-hatch" strokeWidth="2" />
        </pattern>
        <pattern
          id={errorHatch}
          width="4"
          height="4"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width="4" height="4" className={secondaryFill} fillOpacity="0.35" />
          <path d="M0 0V4" className="stroke-feedback-danger-base" strokeWidth="1.5" />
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
              y2={TOP + rows.length * ROW_H}
              className="stroke-chart-grid"
              strokeWidth="1"
            />
            <text
              x={x(value)}
              y={height - 6}
              textAnchor="middle"
              className="fill-chart-label text-caption tabular-nums"
            >
              {formatTick(value)}
            </text>
          </g>
        );
      })}

      {rows.map((row, index) => {
        const y = TOP + index * ROW_H;
        const barH = row.secondary === undefined ? 14 : 10;
        const barY = y + (row.secondary === undefined ? 7 : 4);
        const unavailable = row.value === null;
        return (
          <g key={row.key}>
            <title>{row.title}</title>
            <AreaShape area={row.area} x={10} y={y + ROW_H / 2} r={5} />
            <text
              x={24}
              y={y + ROW_H / 2}
              dominantBaseline="central"
              className="fill-fg-primary text-caption"
            >
              {truncate(row.label, 24)}
            </text>
            {unavailable ? (
              <>
                <rect
                  x={LABEL_W}
                  y={barY}
                  width={plotW}
                  height={barH}
                  rx="2"
                  fill={`url(#${hatch})`}
                  className="stroke-chart-unavailable-hatch"
                  strokeWidth="1"
                />
                <text
                  x={LABEL_W + plotW / 2}
                  y={barY + barH / 2}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className="fill-fg-primary text-caption"
                >
                  {t('metricas.unavailable')}
                </text>
              </>
            ) : (
              <>
                <rect
                  x={LABEL_W}
                  y={barY}
                  width={Math.max(2, x(row.value) - LABEL_W)}
                  height={barH}
                  rx="2"
                  className={row.area === null ? neutralFill : AREA_FILL[row.area]}
                />
                <text
                  x={x(row.value) + 6}
                  y={barY + barH / 2}
                  dominantBaseline="central"
                  className="fill-fg-secondary text-caption tabular-nums"
                >
                  {row.valueText}
                </text>
              </>
            )}
            {row.secondary === undefined ? null : (
              <>
                <rect
                  x={LABEL_W}
                  y={barY + barH + 2}
                  width={Math.max(2, x(row.secondary.value) - LABEL_W)}
                  height={6}
                  rx="1"
                  fill={`url(#${errorHatch})`}
                  className="stroke-feedback-danger-base"
                  strokeWidth="1"
                />
                <text
                  x={x(row.secondary.value) + 6}
                  y={barY + barH + 5}
                  dominantBaseline="central"
                  className="fill-fg-secondary text-caption tabular-nums"
                >
                  {row.secondary.valueText}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}
