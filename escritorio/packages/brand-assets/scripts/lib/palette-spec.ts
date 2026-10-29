// Palette parameters (the single source of truth for palette/palette.json).
// Every color is built from OKLCH: L comes from the ramp of its family, C = family chroma × step curve,
// H is fixed per family. Out-of-gamut colors are mapped by chroma reduction (see color.ts).

export const STEPS = [
  '50',
  '100',
  '200',
  '300',
  '400',
  '500',
  '600',
  '700',
  '800',
  '900',
  '950',
] as const;
export type Step = (typeof STEPS)[number];

type StepTable = Readonly<Record<Step, number>>;

/** Lightness of the chromatic families (areas, states, primary and support families). */
export const CHROMATIC_L: StepTable = {
  '50': 0.97,
  '100': 0.935,
  '200': 0.885,
  '300': 0.815,
  '400': 0.725,
  '500': 0.635,
  '600': 0.545,
  '700': 0.455,
  '800': 0.365,
  '900': 0.285,
  '950': 0.225,
};

/** Chroma multiplier per step: full chroma in the middle, less near white and black. */
export const CHROMA_CURVE: StepTable = {
  '50': 0.18,
  '100': 0.3,
  '200': 0.52,
  '300': 0.78,
  '400': 1,
  '500': 1,
  '600': 0.94,
  '700': 0.84,
  '800': 0.7,
  '900': 0.55,
  '950': 0.45,
};

/**
 * Warm neutrals: the dark end is denser because the UI is dark-first and needs 4 distinct dark backgrounds
 * (950 app background, 900 surface, 800 raised, 700 selected/strong border).
 */
export const NEUTRAL_L: StepTable = {
  '50': 0.965,
  '100': 0.925,
  '200': 0.86,
  '300': 0.785,
  '400': 0.69,
  '500': 0.585,
  '600': 0.48,
  '700': 0.38,
  '800': 0.295,
  '900': 0.235,
  '950': 0.19,
};

/** How much of a family lShift applies on each step (keeps 50 and 950 close to the shared ramp). */
export const LSHIFT_TAPER: StepTable = {
  '50': 0.15,
  '100': 0.3,
  '200': 0.6,
  '300': 1,
  '400': 1,
  '500': 1,
  '600': 1,
  '700': 1,
  '800': 0.7,
  '900': 0.4,
  '950': 0.25,
};

/** Absolute chroma of the neutrals (warm, just enough to read as wood and paper, never gray). */
export const NEUTRAL_C: StepTable = {
  '50': 0.008,
  '100': 0.012,
  '200': 0.016,
  '300': 0.02,
  '400': 0.022,
  '500': 0.022,
  '600': 0.021,
  '700': 0.019,
  '800': 0.017,
  '900': 0.015,
  '950': 0.013,
};

export interface FamilySpec {
  readonly id: string;
  readonly hue: number;
  readonly chroma: number;
  /** Lightness added to the shared ramp (full on 300–700, tapered toward 50 and 950). */
  readonly lShift?: number;
  readonly description: string;
}

export const NEUTRAL: FamilySpec & { readonly hue: number } = {
  id: 'neutral',
  hue: 58,
  chroma: 0,
  description:
    'Neutros quentes (madeira escura, papel). 950 fundo do app, 900 superfície, 800 elevado, 700 selecionado e divisória, 500 borda de componente e texto desabilitado, 400 texto terciário, 300 texto secundário, 100/50 texto primário.',
};

export const BRAND_FAMILIES: readonly FamilySpec[] = [
  {
    id: 'primary',
    hue: 70,
    chroma: 0.165,
    description:
      'Âmbar do abajur: acento principal da marca. 400 preenchimento de ação primária e foco, 300 texto de destaque e link, 500 hover do preenchimento.',
  },
  {
    id: 'phosphor',
    hue: 162,
    chroma: 0.13,
    description:
      'Brilho de fósforo do monitor CRT (apoio). Só na cena (telas ligadas, código rolando) e em detalhes de terminal; não é cor de estado na UI.',
  },
  {
    id: 'night',
    hue: 262,
    chroma: 0.075,
    description:
      'Azul da noite nas janelas (apoio). Céu, reflexos frios e contraluz da cena; na UI só em ilustração, nunca como acento.',
  },
];

/**
 * The 11 areas. Hues ~40° apart (video and social, added in R29, sit in the lime gap between qa and backend and in the
 * blue gap between dados and infra, with their own lightness shift) and a lightness shift per family (found by a search
 * that maximizes the smallest
 * OKLab ΔE under normal vision and under protanopia, deuteranopia and tritanopia simulations).
 */
export const AREAS: readonly FamilySpec[] = [
  {
    id: 'techlead',
    hue: 84,
    chroma: 0.15,
    lShift: 0.05,
    description: 'TechLead: ouro do abajur (a luz da sala).',
  },
  { id: 'frontend', hue: 32, chroma: 0.15, lShift: 0.04, description: 'Frontend: coral.' },
  { id: 'backend', hue: 156, chroma: 0.15, lShift: 0, description: 'Backend: verde-folha.' },
  { id: 'dados', hue: 224, chroma: 0.14, lShift: -0.08, description: 'Dados: azul-petróleo.' },
  { id: 'infra', hue: 280, chroma: 0.15, lShift: -0.08, description: 'Infra: anil.' },
  { id: 'design', hue: 346, chroma: 0.15, lShift: -0.05, description: 'Design: rosa-framboesa.' },
  { id: 'qa', hue: 104, chroma: 0.15, lShift: -0.08, description: 'QA: oliva.' },
  {
    id: 'seguranca',
    hue: 300,
    chroma: 0.15,
    lShift: 0.01,
    description: 'Segurança: lavanda-violeta.',
  },
  { id: 'mobile', hue: 192, chroma: 0.14, lShift: 0.07, description: 'Mobile: verde-água.' },
  {
    id: 'video',
    hue: 128,
    chroma: 0.15,
    lShift: 0.1,
    description: 'Vídeo: verde-lima (o fundo de chroma key do estúdio).',
  },
  {
    id: 'social',
    hue: 252,
    chroma: 0.15,
    lShift: 0.08,
    description: 'Mídia Social: azul-royal (o feed).',
  },
];

/** The 8 agent states (ids fixed by the product). Same search as the areas, with the product rules as constraints. */
export const STATUSES: readonly FamilySpec[] = [
  {
    id: 'working',
    hue: 148,
    chroma: 0.14,
    lShift: 0.03,
    description: 'Trabalhando: verde de fósforo (monitor ligado).',
  },
  { id: 'thinking', hue: 292, chroma: 0.12, lShift: 0.06, description: 'Pensando: lavanda.' },
  {
    id: 'idle',
    hue: 77,
    chroma: 0.035,
    lShift: -0.04,
    description: 'Ocioso: areia (discreto, quente).',
  },
  {
    id: 'paused',
    hue: 245,
    chroma: 0.11,
    lShift: -0.055,
    description: 'Pausado: azul-aço (frio, calmo).',
  },
  {
    id: 'stopped',
    hue: 270,
    chroma: 0.03,
    lShift: -0.1,
    description: 'Parado pelo usuário: ardósia fria e escura (discreto, diferente do ocioso).',
  },
  {
    id: 'error',
    hue: 32,
    chroma: 0.17,
    lShift: -0.09,
    description: 'Erro: vermelho-telha, macio.',
  },
  {
    id: 'delivered',
    hue: 80,
    chroma: 0.15,
    lShift: -0.015,
    description: 'Entregue: dourado (relatório entregue).',
  },
  {
    id: 'needs-you',
    hue: 354,
    chroma: 0.2,
    lShift: 0.08,
    description:
      'Precisa de você: rosa-chama claro, o de maior saliência; sempre com pulso suave, ícone e rótulo.',
  },
];

/** Role of each step in the UI (on the dark theme). Documented in brand-guide.md §5. */
export const ROLES = {
  neutral: {
    'bg-app': '950',
    'bg-surface': '900',
    'bg-raised': '800',
    'bg-selected': '700',
    'border-subtle': '700',
    'border-component': '500',
    'text-tertiary': '400',
    'text-secondary': '300',
    'text-primary': '50',
  },
  chromatic: {
    text: '300',
    'fill-solid': '400',
    'fill-solid-hover': '300',
    'text-on-solid': 'neutral.950',
    'fill-subtle': '900',
    'text-on-subtle': '200',
    border: '500',
    'base-tone': '400',
  },
} as const;
