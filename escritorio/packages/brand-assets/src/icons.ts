// Status (8) and area (11) icons as data, in the Lucide grid (brand guide §9): 24 × 24, live area 20, stroke 2,
// round caps and joins, no fill, currentColor. The frontend builds its React component from this data; the SVG files
// in icons/ (and icons/sprite.svg) are generated from it by scripts/build-icons.ts. Same metaphors as the pixel
// status icons of the scene (pixel/ui/status-icons.json). Generic controls use lucide-react (ISC).

import type { AreaId, StatusId } from './index.ts';

export type IconElement =
  | readonly ['path', { readonly d: string }]
  | readonly ['circle', { readonly cx: number; readonly cy: number; readonly r: number }]
  | readonly [
      'ellipse',
      { readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number },
    ]
  | readonly [
      'rect',
      {
        readonly x: number;
        readonly y: number;
        readonly width: number;
        readonly height: number;
        readonly rx: number;
      },
    ]
  | readonly [
      'line',
      { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number },
    ];

export interface IconData {
  readonly viewBox: '0 0 24 24';
  readonly label: string;
  readonly metaphor: string;
  readonly elements: readonly IconElement[];
}

export type StatusIconName = `status-${StatusId}`;
export type AreaIconName = `area-${AreaId}`;
export type IconName = StatusIconName | AreaIconName;

/** Attributes of the root <svg> of every icon. */
export const ICON_ROOT_ATTRS = {
  xmlns: 'http://www.w3.org/2000/svg',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': 2,
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
} as const;

/** Stroke width that keeps a 1.5 px line when the icon is drawn at 16 px (brand guide §9). */
export const STROKE_WIDTH_AT_16 = 2.25;
export const ICON_SIZES = [16, 20, 24] as const;

const v = '0 0 24 24' as const;

export const ICONS: Readonly<Record<IconName, IconData>> = {
  'status-working': {
    viewBox: v,
    label: 'trabalhando',
    metaphor: 'teclado',
    elements: [
      ['rect', { x: 2, y: 6, width: 20, height: 12, rx: 2 }],
      ['path', { d: 'M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8' }],
    ],
  },
  'status-thinking': {
    viewBox: v,
    label: 'pensando',
    metaphor: 'balão com reticências',
    elements: [
      [
        'path',
        {
          d: 'M5 3.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7.5L7 20.5v-4H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z',
        },
      ],
      ['path', { d: 'M8 10h.01M12 10h.01M16 10h.01' }],
    ],
  },
  'status-idle': {
    viewBox: v,
    label: 'ocioso',
    metaphor: 'xícara com vapor',
    elements: [
      ['path', { d: 'M4 11h12v3.5a5.5 5.5 0 0 1-5.5 5.5h-1A5.5 5.5 0 0 1 4 14.5Z' }],
      ['path', { d: 'M16 12h1.5a2.5 2.5 0 0 1 0 5H16' }],
      ['path', { d: 'M8 3.5v3M12 3.5v3' }],
    ],
  },
  'status-paused': {
    viewBox: v,
    label: 'pausado',
    metaphor: 'duas barras',
    elements: [
      ['rect', { x: 6, y: 5, width: 4, height: 14, rx: 1 }],
      ['rect', { x: 14, y: 5, width: 4, height: 14, rx: 1 }],
    ],
  },
  'status-stopped': {
    viewBox: v,
    label: 'parado',
    metaphor: 'quadrado',
    elements: [['rect', { x: 5, y: 5, width: 14, height: 14, rx: 2 }]],
  },
  'status-error': {
    viewBox: v,
    label: 'erro',
    metaphor: 'triângulo com exclamação',
    elements: [
      [
        'path',
        {
          d: 'M10.3 4.5 2.9 17.4A2 2 0 0 0 4.6 20.4h14.8a2 2 0 0 0 1.7-3L13.7 4.5a2 2 0 0 0-3.4 0Z',
        },
      ],
      ['path', { d: 'M12 9.5v4M12 17h.01' }],
    ],
  },
  'status-delivered': {
    viewBox: v,
    label: 'entregue',
    metaphor: 'folha com visto',
    elements: [
      ['path', { d: 'M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-12Z' }],
      ['path', { d: 'M14 2.5v5h5' }],
      ['path', { d: 'm9 14.5 2 2 4-4' }],
    ],
  },
  'status-needs-you': {
    viewBox: v,
    label: 'precisa de você',
    metaphor: 'sino tocando',
    elements: [
      ['path', { d: 'M18 15.5V11a6 6 0 0 0-12 0v4.5L4.5 18h15Z' }],
      ['path', { d: 'M10 21h4' }],
      ['path', { d: 'M3 5.5 4.5 7M21 5.5 19.5 7' }],
    ],
  },
  'area-techlead': {
    viewBox: v,
    label: 'TechLead',
    metaphor: 'abajur',
    elements: [
      ['path', { d: 'M8.5 3h7l3.5 8H5Z' }],
      ['path', { d: 'M12 11v8M8 21h8' }],
    ],
  },
  'area-frontend': {
    viewBox: v,
    label: 'Frontend',
    metaphor: 'janela de navegador',
    elements: [
      ['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
      ['path', { d: 'M3 9h18M6.5 6.5h.01M9.5 6.5h.01' }],
    ],
  },
  'area-backend': {
    viewBox: v,
    label: 'Backend',
    metaphor: 'servidor',
    elements: [
      ['rect', { x: 4, y: 3, width: 16, height: 7.5, rx: 1.5 }],
      ['rect', { x: 4, y: 13.5, width: 16, height: 7.5, rx: 1.5 }],
      ['path', { d: 'M8 6.75h.01M8 17.25h.01M12 6.75h4M12 17.25h4' }],
    ],
  },
  'area-dados': {
    viewBox: v,
    label: 'Dados',
    metaphor: 'cilindro',
    elements: [
      ['ellipse', { cx: 12, cy: 5.5, rx: 8, ry: 3 }],
      ['path', { d: 'M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13' }],
      ['path', { d: 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3' }],
    ],
  },
  'area-infra': {
    viewBox: v,
    label: 'Infra',
    metaphor: 'nuvem',
    elements: [
      ['path', { d: 'M7 19a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.5A3.75 3.75 0 0 1 17.5 19Z' }],
    ],
  },
  'area-design': {
    viewBox: v,
    label: 'Design',
    metaphor: 'pincel',
    elements: [
      ['path', { d: 'm14 4.5 5.5 5.5L12 17.5 6.5 12Z' }],
      ['path', { d: 'm16.5 2 5.5 5.5' }],
      ['path', { d: 'M6.5 12 3 15.5a2.5 2.5 0 0 0 0 3.5L5 21a2.5 2.5 0 0 0 3.5 0l3.5-3.5' }],
    ],
  },
  'area-qa': {
    viewBox: v,
    label: 'QA',
    metaphor: 'lupa com visto',
    elements: [
      ['circle', { cx: 10.5, cy: 10.5, r: 7 }],
      ['path', { d: 'm21 21-5.5-5.5' }],
      ['path', { d: 'm7.5 10.5 2 2 3.5-3.5' }],
    ],
  },
  'area-seguranca': {
    viewBox: v,
    label: 'Segurança',
    metaphor: 'cadeado',
    elements: [
      ['rect', { x: 5, y: 11, width: 14, height: 10, rx: 2 }],
      ['path', { d: 'M8 11V7.5a4 4 0 0 1 8 0V11' }],
      ['path', { d: 'M12 15v2' }],
    ],
  },
  'area-mobile': {
    viewBox: v,
    label: 'Mobile',
    metaphor: 'celular',
    elements: [
      ['rect', { x: 6.5, y: 2, width: 11, height: 20, rx: 2.5 }],
      ['path', { d: 'M11 18h2' }],
    ],
  },
  'area-video': {
    viewBox: v,
    label: 'Vídeo',
    metaphor: 'claquete',
    elements: [
      ['rect', { x: 3, y: 10, width: 18, height: 11, rx: 2 }],
      ['path', { d: 'M3 14.5h18' }],
      ['path', { d: 'M3.6 10 2.8 6.6l16.1-3.8.8 3.4Z' }],
      ['path', { d: 'M9.2 5.1 8.4 8.9M14.1 3.9l-.8 3.8' }],
    ],
  },
  'area-social': {
    viewBox: v,
    label: 'Mídia Social',
    metaphor: 'balão com coração',
    elements: [
      [
        'path',
        {
          d: 'M5 3.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7.5l-4.5 4v-4H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2',
        },
      ],
      ['path', { d: 'M12 13.5 9.4 11a1.6 1.6 0 0 1 2.6-1.9 1.6 1.6 0 0 1 2.6 1.9Z' }],
    ],
  },
};

export const ICON_NAMES = Object.keys(ICONS) as IconName[];

/** Serializes one icon as a standalone SVG (before SVGO). */
export function iconToSvg(name: IconName): string {
  const icon = ICONS[name];
  const root = Object.entries(ICON_ROOT_ATTRS)
    .map(([k, val]) => `${k}="${String(val)}"`)
    .join(' ');
  const body = icon.elements
    .map(
      ([tag, attrs]) =>
        `<${tag} ${Object.entries(attrs)
          .map(([k, val]) => `${k}="${String(val)}"`)
          .join(' ')}/>`,
    )
    .join('');
  return `<svg ${root}>${body}</svg>`;
}
