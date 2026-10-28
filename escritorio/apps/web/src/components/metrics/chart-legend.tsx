// ChartLegend: the areas that appear in a chart, each with its shape, its color and its name (docs/design/ux/metricas.md §5).
import type { AgentArea } from '@escritorio/contracts';

import { t } from '@/lib/i18n';

import { AREA_NAMES, AreaShape } from './area-shape';

export function ChartLegend({ areas }: { readonly areas: readonly AgentArea[] }) {
  if (areas.length === 0) return null;
  return (
    <ul
      aria-label={t('metricas.chart.legend')}
      className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-caption text-fg-secondary"
    >
      {areas.map((area) => (
        <li key={area} className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="-6 -6 12 12" aria-hidden="true" focusable="false">
            <AreaShape area={area} x={0} y={0} r={5} />
          </svg>
          {AREA_NAMES[area]}
        </li>
      ))}
    </ul>
  );
}
