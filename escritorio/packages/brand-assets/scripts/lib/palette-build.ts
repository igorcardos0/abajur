// Builds the DTCG palette object from palette-spec.ts and computes the analysis tables
// (WCAG contrast of the documented pairs, OKLab ΔE between areas and states, color-vision simulations).

import {
  clampChromaToSrgb,
  contrastRatio,
  deltaEOk,
  hexToOklab,
  inSrgbGamut,
  type Cvd,
  type Oklch,
  oklchToHex,
  round,
  simulateCvd,
} from './color.ts';
import {
  AREAS,
  BRAND_FAMILIES,
  CHROMA_CURVE,
  CHROMATIC_L,
  LSHIFT_TAPER,
  type FamilySpec,
  NEUTRAL,
  NEUTRAL_C,
  NEUTRAL_L,
  ROLES,
  STATUSES,
  STEPS,
  type Step,
} from './palette-spec.ts';

export interface DtcgColorValue {
  colorSpace: 'oklch';
  components: [number, number, number];
  hex: string;
}
export interface DtcgColorToken {
  $value: DtcgColorValue;
  $description?: string;
}
export type Ramp = Record<Step, DtcgColorToken>;

/** Rounds OKLCH to the stored precision and recomputes the hex from the rounded value. */
export function finalizeColor(requested: Oklch): DtcgColorValue {
  // Map into sRGB, then round; if rounding pushed the color out of gamut, step the chroma down by 0.0001.
  const mapped = clampChromaToSrgb(requested);
  const l = Math.min(1, Math.max(0, round(mapped.l, 4)));
  const h = round(mapped.h, 2);
  let c = round(mapped.c, 4);
  while (c > 0 && !inSrgbGamut({ l, c, h })) c = round(c - 0.0001, 4);
  return { colorSpace: 'oklch', components: [l, c, h], hex: oklchToHex({ l, c, h }) };
}

function rampFrom(lTable: Record<Step, number>, chroma: (step: Step) => number, hue: number): Ramp {
  const out = {} as Ramp;
  for (const step of STEPS) {
    out[step] = { $value: finalizeColor({ l: lTable[step], c: chroma(step), h: hue }) };
  }
  return out;
}

export function chromaticRamp(spec: FamilySpec): Ramp {
  const shift = spec.lShift ?? 0;
  const lTable = {} as Record<Step, number>;
  for (const step of STEPS) lTable[step] = CHROMATIC_L[step] + shift * LSHIFT_TAPER[step];
  return rampFrom(lTable, (s) => spec.chroma * CHROMA_CURVE[s], spec.hue);
}

export function neutralRamp(): Ramp {
  return rampFrom(NEUTRAL_L, (s) => NEUTRAL_C[s], NEUTRAL.hue);
}

export const GENERATOR = 'packages/brand-assets/scripts/build-palette.ts';

export function buildPalette(): Record<string, unknown> {
  const group = (spec: FamilySpec, ramp: Ramp) => ({
    $type: 'color',
    $description: spec.description,
    $extensions: {
      'com.escritorio.brand': { hue: spec.hue, chroma: spec.chroma, lShift: spec.lShift ?? 0 },
    },
    ...ramp,
  });
  const nested = (specs: readonly FamilySpec[], description: string) => {
    const g: Record<string, unknown> = { $type: 'color', $description: description };
    for (const spec of specs) {
      g[spec.id] = {
        $description: spec.description,
        $extensions: {
          'com.escritorio.brand': { hue: spec.hue, chroma: spec.chroma, lShift: spec.lShift ?? 0 },
        },
        ...chromaticRamp(spec),
      };
    }
    return g;
  };
  const brand: Record<string, unknown> = {};
  for (const spec of BRAND_FAMILIES) brand[spec.id] = group(spec, chromaticRamp(spec));

  return {
    $description:
      'Paleta da marca do Escritório (W3C DTCG, Format Module 2025.10). Gerada por scripts/build-palette.ts: não edite à mão.',
    $extensions: {
      'com.escritorio.brand': {
        generator: GENERATOR,
        steps: [...STEPS],
        lightness: { chromatic: CHROMATIC_L, neutral: NEUTRAL_L },
        chromaCurve: CHROMA_CURVE,
        lShiftTaper: LSHIFT_TAPER,
        gamutMapping:
          'sRGB por redução de croma com L e H fixos (bisseção); componentes arredondados (L e C com 4 casas, H com 2); se o arredondamento sair do gamut, C desce 0,0001 por vez; o hex é recalculado do valor arredondado.',
        roles: ROLES,
      },
    },
    neutral: {
      $type: 'color',
      $description: NEUTRAL.description,
      $extensions: { 'com.escritorio.brand': { hue: NEUTRAL.hue, chroma: NEUTRAL_C } },
      ...neutralRamp(),
    },
    ...brand,
    area: nested(
      AREAS,
      'Cor de cada área do time: roupa na pixel art e chip na UI. Tom-base = 400; texto = 300; chip suave = 900 com texto 200.',
    ),
    status: nested(
      STATUSES,
      'Cor de cada estado do agente. Nunca é o único portador: sempre com ícone e rótulo. Tom de ponto/ícone = 400; texto = 300.',
    ),
  };
}

// ---------------------------------------------------------------------------------------------------------
// Analysis

export type PaletteJson = Record<string, unknown>;

/** Resolves a dotted path like "area.qa.400" or "neutral.950" to a hex color. */
export function hexAt(palette: PaletteJson, path: string): string {
  let node: unknown = palette;
  for (const key of path.split('.')) {
    if (typeof node !== 'object' || node === null || !(key in node)) {
      throw new Error(`palette path not found: ${path}`);
    }
    node = (node as Record<string, unknown>)[key];
  }
  const value = (node as { $value?: { hex?: unknown } }).$value;
  if (typeof value?.hex !== 'string') throw new Error(`not a color token: ${path}`);
  return value.hex;
}

export type PairKind = 'text' | 'large-text' | 'ui';
export const TARGET: Record<PairKind, number> = { text: 4.5, 'large-text': 3, ui: 3 };

export interface ContrastPair {
  readonly group: string;
  readonly fg: string;
  readonly bg: string;
  readonly kind: PairKind;
  readonly use: string;
}

export const DARK_BACKGROUNDS = [
  'neutral.950',
  'neutral.900',
  'neutral.800',
  'neutral.700',
] as const;
const MAIN_BACKGROUNDS = ['neutral.950', 'neutral.900', 'neutral.800'] as const;

/** Every color pair the UI is expected to use (brand-guide.md §5.5). */
export function documentedPairs(): ContrastPair[] {
  const pairs: ContrastPair[] = [];
  const textTones: [string, string][] = [
    ['neutral.50', 'texto primário'],
    ['neutral.100', 'texto primário (alternativo)'],
    ['neutral.300', 'texto secundário'],
    ['neutral.400', 'texto terciário'],
    ['neutral.500', 'texto desabilitado (não é conteúdo)'],
  ];
  for (const [fg, use] of textTones) {
    for (const bg of DARK_BACKGROUNDS) pairs.push({ group: 'texto', fg, bg, kind: 'text', use });
  }
  for (const bg of MAIN_BACKGROUNDS) {
    pairs.push({
      group: 'marca',
      fg: 'primary.300',
      bg,
      kind: 'text',
      use: 'texto de destaque / link',
    });
    pairs.push({ group: 'foco', fg: 'primary.400', bg, kind: 'ui', use: 'anel de foco (2 px)' });
    pairs.push({
      group: 'borda',
      fg: 'neutral.500',
      bg,
      kind: 'ui',
      use: 'borda de campo/componente',
    });
  }
  pairs.push({
    group: 'borda',
    fg: 'neutral.700',
    bg: 'neutral.900',
    kind: 'ui',
    use: 'divisória (decorativa)',
  });
  pairs.push({
    group: 'marca',
    fg: 'neutral.950',
    bg: 'primary.400',
    kind: 'text',
    use: 'texto no botão primário',
  });
  pairs.push({
    group: 'marca',
    fg: 'neutral.950',
    bg: 'primary.300',
    kind: 'text',
    use: 'texto no botão primário (hover)',
  });
  pairs.push({
    group: 'claro',
    fg: 'neutral.950',
    bg: 'neutral.50',
    kind: 'text',
    use: 'texto sobre fundo claro',
  });
  pairs.push({
    group: 'claro',
    fg: 'primary.700',
    bg: 'neutral.50',
    kind: 'text',
    use: 'destaque âmbar sobre fundo claro',
  });

  const families: [string, readonly FamilySpec[]][] = [
    ['area', AREAS],
    ['status', STATUSES],
  ];
  for (const [prefix, specs] of families) {
    for (const spec of specs) {
      const id = `${prefix}.${spec.id}`;
      for (const bg of MAIN_BACKGROUNDS) {
        pairs.push({
          group: prefix,
          fg: `${id}.300`,
          bg,
          kind: 'text',
          use: 'texto/rótulo da cor',
        });
      }
      for (const bg of MAIN_BACKGROUNDS) {
        pairs.push({ group: prefix, fg: `${id}.400`, bg, kind: 'ui', use: 'ponto/ícone/tom-base' });
      }
      pairs.push({
        group: prefix,
        fg: 'neutral.950',
        bg: `${id}.400`,
        kind: 'text',
        use: 'chip sólido (texto escuro)',
      });
      pairs.push({
        group: prefix,
        fg: `${id}.200`,
        bg: `${id}.900`,
        kind: 'text',
        use: 'chip suave (texto)',
      });
      pairs.push({
        group: prefix,
        fg: `${id}.500`,
        bg: 'neutral.900',
        kind: 'ui',
        use: 'borda do chip suave',
      });
    }
  }
  return pairs;
}

export interface ContrastRow extends ContrastPair {
  readonly fgHex: string;
  readonly bgHex: string;
  readonly ratio: number;
  readonly target: number;
  readonly pass: boolean;
  readonly verdict: string;
}

export function contrastTable(palette: PaletteJson): ContrastRow[] {
  return documentedPairs().map((p) => {
    const fgHex = hexAt(palette, p.fg);
    const bgHex = hexAt(palette, p.bg);
    const ratio = round(contrastRatio(fgHex, bgHex), 2);
    const target = TARGET[p.kind];
    const pass = ratio >= target;
    let verdict: string;
    if (pass) verdict = p.kind === 'ui' ? 'ok (componente)' : 'ok (AA)';
    else if (p.kind !== 'ui' && ratio >= 3)
      verdict = 'só texto grande (≥ 18,66 px negrito / 24 px)';
    else
      verdict = p.kind === 'ui' ? 'decorativa (não identifica componente)' : 'proibido para texto';
    return { ...p, fgHex, bgHex, ratio, target, pass, verdict };
  });
}

export interface DeltaMatrix {
  readonly ids: string[];
  readonly hex: string[];
  readonly matrix: number[][];
  readonly min: { a: string; b: string; value: number };
}

export function deltaMatrix(ids: string[], hex: string[]): DeltaMatrix {
  const labs = hex.map(hexToOklab);
  const matrix = labs.map((x) => labs.map((y) => round(deltaEOk(x, y), 3)));
  let min = { a: '', b: '', value: Infinity };
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const v = matrix[i]?.[j] ?? Infinity;
      if (v < min.value) min = { a: ids[i] ?? '', b: ids[j] ?? '', value: v };
    }
  }
  return { ids, hex, matrix, min };
}

export const CVD_KINDS: readonly Cvd[] = ['protanopia', 'deuteranopia', 'tritanopia'];
/** Below this ΔEOK a pair is reported as "collapsing" under a simulation. */
export const CVD_COLLAPSE = 0.04;
/** Below this ΔEOK a pair is reported as "close" under a simulation. */
export const CVD_CLOSE = 0.08;

export interface CvdReport {
  readonly kind: Cvd;
  readonly min: { a: string; b: string; value: number };
  readonly collapsing: { a: string; b: string; value: number }[];
  readonly close: { a: string; b: string; value: number }[];
}

export function cvdReport(ids: string[], hex: string[]): CvdReport[] {
  return CVD_KINDS.map((kind) => {
    const m = deltaMatrix(
      ids,
      hex.map((h) => simulateCvd(h, kind)),
    );
    const collapsing: CvdReport['collapsing'] = [];
    const close: CvdReport['close'] = [];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const value = m.matrix[i]?.[j] ?? 0;
        const entry = { a: ids[i] ?? '', b: ids[j] ?? '', value };
        if (value < CVD_COLLAPSE) collapsing.push(entry);
        else if (value < CVD_CLOSE) close.push(entry);
      }
    }
    return { kind, min: m.min, collapsing, close };
  });
}

export function baseTones(
  palette: PaletteJson,
  prefix: 'area' | 'status',
): { ids: string[]; hex: string[] } {
  const specs = prefix === 'area' ? AREAS : STATUSES;
  const ids = specs.map((s) => s.id);
  return { ids, hex: ids.map((id) => hexAt(palette, `${prefix}.${id}.400`)) };
}
