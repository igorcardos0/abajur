// A shape and a color per area for the charts: the color is never the only carrier (docs/design/ux/metricas.md §5, WCAG 1.4.1).
// The shape sits next to the label of each row and in the legend; the fill comes from `color.chart.area.<id>`.
import type { AgentArea } from '@escritorio/contracts';

/** Literal class names, so Tailwind sees them. */
export const AREA_FILL: Readonly<Record<AgentArea, string>> = {
  techlead: 'fill-chart-area-techlead',
  frontend: 'fill-chart-area-frontend',
  backend: 'fill-chart-area-backend',
  dados: 'fill-chart-area-dados',
  infra: 'fill-chart-area-infra',
  design: 'fill-chart-area-design',
  qa: 'fill-chart-area-qa',
  seguranca: 'fill-chart-area-seguranca',
  mobile: 'fill-chart-area-mobile',
  video: 'fill-chart-area-video',
  social: 'fill-chart-area-social',
};

export const AREA_NAMES: Readonly<Record<AgentArea, string>> = {
  techlead: 'TechLead',
  frontend: 'Frontend',
  backend: 'Backend',
  dados: 'Dados',
  infra: 'Infra',
  design: 'Design',
  qa: 'QA',
  seguranca: 'Segurança',
  mobile: 'Mobile',
  video: 'Vídeo',
  social: 'Mídia Social',
};

const polygon = (points: readonly (readonly [number, number])[]): string =>
  `${points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ')} Z`;

const regular = (sides: number, r: number, rotation = -Math.PI / 2): string =>
  polygon(
    Array.from({ length: sides }, (_, i) => {
      const angle = rotation + (i * 2 * Math.PI) / sides;
      return [r * Math.cos(angle), r * Math.sin(angle)] as const;
    }),
  );

/** Outline of the shape of an area, centered on (0, 0), `r` from the center to the farthest point. */
export function areaShapePath(area: AgentArea | null, r = 5): string {
  switch (area) {
    case 'techlead':
      return polygon([
        [0, -r],
        [r * 0.3, -r * 0.3],
        [r, 0],
        [r * 0.3, r * 0.3],
        [0, r],
        [-r * 0.3, r * 0.3],
        [-r, 0],
        [-r * 0.3, -r * 0.3],
      ]);
    case 'frontend':
      return polygon([
        [-r * 0.85, -r * 0.85],
        [r * 0.85, -r * 0.85],
        [r * 0.85, r * 0.85],
        [-r * 0.85, r * 0.85],
      ]);
    case 'backend':
      return regular(3, r);
    case 'dados':
      return regular(4, r);
    case 'infra':
      return regular(6, r, 0);
    case 'design': {
      const radius = r.toFixed(2);
      return `M${(-r).toFixed(2)} 0a${radius} ${radius} 0 1 0 ${(2 * r).toFixed(2)} 0a${radius} ${radius} 0 1 0 ${(-2 * r).toFixed(2)} 0Z`;
    }
    case 'qa': {
      const t = r * 0.38;
      return polygon([
        [-t, -r],
        [t, -r],
        [t, -t],
        [r, -t],
        [r, t],
        [t, t],
        [t, r],
        [-t, r],
        [-t, t],
        [-r, t],
        [-r, -t],
        [-t, -t],
      ]);
    }
    case 'seguranca':
      return regular(5, r);
    case 'mobile':
      return regular(8, r, Math.PI / 8);
    case 'video':
      // A play triangle pointing right (the backend triangle points up).
      return polygon([
        [-r * 0.7, -r],
        [r, 0],
        [-r * 0.7, r],
      ]);
    case 'social': {
      // A heart.
      const k = r / 5;
      return `M0 ${(4.5 * k).toFixed(2)}L${(-4.6 * k).toFixed(2)} ${(-0.2 * k).toFixed(2)}A${(2.5 * k).toFixed(2)} ${(2.5 * k).toFixed(2)} 0 0 1 0 ${(-3.4 * k).toFixed(2)}A${(2.5 * k).toFixed(2)} ${(2.5 * k).toFixed(2)} 0 0 1 ${(4.6 * k).toFixed(2)} ${(-0.2 * k).toFixed(2)}Z`;
    }
    case null:
      return regular(4, r, Math.PI / 4);
  }
}

export interface AreaShapeProps {
  readonly area: AgentArea | null;
  readonly x: number;
  readonly y: number;
  readonly r?: number;
}

export function AreaShape({ area, x, y, r = 5 }: AreaShapeProps) {
  return (
    <path
      d={areaShapePath(area, r)}
      transform={`translate(${String(x)} ${String(y)})`}
      className={area === null ? 'fill-chart-axis' : AREA_FILL[area]}
    />
  );
}
