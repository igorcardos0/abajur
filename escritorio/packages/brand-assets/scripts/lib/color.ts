// Color math shared by the palette build, the previews and the tests.
// OKLab/OKLCH per Björn Ottosson (https://bottosson.github.io/posts/oklab/), sRGB per IEC 61966-2-1,
// WCAG 2.2 relative luminance and contrast ratio, and Machado et al. (2009) color vision deficiency simulation.

export type Rgb = readonly [number, number, number];
export interface Oklch {
  readonly l: number;
  readonly c: number;
  readonly h: number;
}
export interface Oklab {
  readonly l: number;
  readonly a: number;
  readonly b: number;
}

export function oklchToOklab({ l, c, h }: Oklch): Oklab {
  const rad = (h * Math.PI) / 180;
  return { l, a: c * Math.cos(rad), b: c * Math.sin(rad) };
}

export function oklabToOklch({ l, a, b }: Oklab): Oklch {
  const c = Math.hypot(a, b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { l, c, h };
}

/** OKLab → linear sRGB (may fall outside [0, 1] when the color is out of gamut). */
export function oklabToLinearSrgb({ l, a, b }: Oklab): Rgb {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const ll = l_ ** 3;
  const mm = m_ ** 3;
  const ss = s_ ** 3;
  return [
    4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss,
    -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss,
    -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss,
  ];
}

export function linearSrgbToOklab([r, g, b]: Rgb): Oklab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function srgbEncode(x: number): number {
  return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
}

export function srgbDecode(x: number): number {
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}

const GAMUT_EPSILON = 1e-6;

export function inSrgbGamut(color: Oklch): boolean {
  return oklabToLinearSrgb(oklchToOklab(color)).every(
    (v) => v >= -GAMUT_EPSILON && v <= 1 + GAMUT_EPSILON,
  );
}

/**
 * Gamut mapping used by the palette: keep L and H, reduce C by bisection until the color fits sRGB.
 * (A simplified form of the CSS Color 4 algorithm, without the ΔEOK "just noticeable difference" shortcut:
 * the result is always strictly inside the gamut, so the hex is an exact rendering of the stored OKLCH.)
 */
export function clampChromaToSrgb(color: Oklch): Oklch {
  if (inSrgbGamut(color)) return color;
  let lo = 0;
  let hi = color.c;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (inSrgbGamut({ ...color, c: mid })) lo = mid;
    else hi = mid;
  }
  return { ...color, c: lo };
}

/** Encoded sRGB in [0, 255], clipped (only meaningful for in-gamut colors). */
export function oklchToSrgb255(color: Oklch): Rgb {
  const lin = oklabToLinearSrgb(oklchToOklab(color));
  const enc = lin.map((v) => Math.round(Math.min(1, Math.max(0, srgbEncode(v))) * 255));
  return [enc[0] ?? 0, enc[1] ?? 0, enc[2] ?? 0];
}

export function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function hexToRgb(hex: string): Rgb {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`invalid hex color: ${hex}`);
  return [parseInt(m[1] ?? '0', 16), parseInt(m[2] ?? '0', 16), parseInt(m[3] ?? '0', 16)];
}

export function oklchToHex(color: Oklch): string {
  return rgbToHex(oklchToSrgb255(color));
}

export function hexToOklab(hex: string): Oklab {
  const [r, g, b] = hexToRgb(hex);
  return linearSrgbToOklab([srgbDecode(r / 255), srgbDecode(g / 255), srgbDecode(b / 255)]);
}

/** Euclidean distance in OKLab (ΔEOK). */
export function deltaEOk(x: Oklab, y: Oklab): number {
  return Math.hypot(x.l - y.l, x.a - y.a, x.b - y.b);
}

/** WCAG 2.2 relative luminance of an sRGB hex color. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => srgbDecode(v / 255));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

/** WCAG 2.2 contrast ratio between two opaque sRGB colors, in [1, 21]. */
export function contrastRatio(fg: string, bg: string): number {
  const a = relativeLuminance(fg);
  const b = relativeLuminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export type Cvd = 'protanopia' | 'deuteranopia' | 'tritanopia';

/** Machado, Oliveira & Fernandes (2009), severity 1.0, applied to linear sRGB. */
const CVD_MATRICES: Record<Cvd, readonly (readonly [number, number, number])[]> = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

export function simulateCvd(hex: string, kind: Cvd): string {
  const lin = hexToRgb(hex).map((v) => srgbDecode(v / 255));
  const out = CVD_MATRICES[kind].map((row) =>
    Math.round(
      Math.min(
        1,
        Math.max(
          0,
          srgbEncode(row[0] * (lin[0] ?? 0) + row[1] * (lin[1] ?? 0) + row[2] * (lin[2] ?? 0)),
        ),
      ) * 255,
    ),
  );
  return rgbToHex([out[0] ?? 0, out[1] ?? 0, out[2] ?? 0]);
}

export function round(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}
