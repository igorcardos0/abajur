// Conversions from resolved W3C DTCG (Format Module 2025.10) values to CSS strings and plain numbers.
// Pure functions: used by the Style Dictionary transform (CSS outputs) and by the TS/JSON formats.

/** DTCG 2025.10 color object. The palette always carries `hex`, which is the source of truth for sRGB. */
export interface DtcgColor {
  colorSpace: string;
  components: (number | 'none')[];
  alpha?: number;
  hex?: string;
}

export interface DtcgDimension {
  value: number;
  unit: 'px' | 'rem';
}

export interface DtcgDuration {
  value: number;
  unit: 'ms' | 's';
}

export interface DtcgShadowLayer {
  color: unknown;
  offsetX: unknown;
  offsetY: unknown;
  blur: unknown;
  spread: unknown;
  inset?: boolean;
}

export interface DtcgTypography {
  fontFamily: unknown;
  fontSize: unknown;
  fontWeight: unknown;
  letterSpacing: unknown;
  lineHeight: unknown;
}

/** Typography with every field already as a CSS string. */
export interface CssTypography {
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  letterSpacing: string;
  lineHeight: string;
}

/** Root font size used to convert px to rem (browser default; the UI-size preference changes `html { font-size }`). */
export const ROOT_FONT_PX = 16;

const HEX6 = /^#[0-9a-f]{6}$/;
const HEX8 = /^#[0-9a-f]{8}$/;
const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-sans-serif',
  'ui-monospace',
  'ui-serif',
  'math',
  'emoji',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isDtcgColor(value: unknown): value is DtcgColor {
  return isRecord(value) && typeof value.colorSpace === 'string' && Array.isArray(value.components);
}

export function isDtcgDimension(value: unknown): value is DtcgDimension {
  return (
    isRecord(value) &&
    typeof value.value === 'number' &&
    (value.unit === 'px' || value.unit === 'rem')
  );
}

export function isDtcgDuration(value: unknown): value is DtcgDuration {
  return (
    isRecord(value) &&
    typeof value.value === 'number' &&
    (value.unit === 'ms' || value.unit === 's')
  );
}

/** Rounds to at most 4 decimals and prints without trailing zeros (`0.875`, `1.4286`, `-0.16`). */
export function formatNumber(value: number): string {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function alphaOf(color: DtcgColor): number {
  return typeof color.alpha === 'number' ? color.alpha : 1;
}

/** `#rrggbb` of a DTCG color. The `hex` member is required: it is exactly the stored OKLCH (brand guide §5.1). */
export function colorHex(value: unknown): string {
  if (typeof value === 'string' && HEX6.test(value)) return value;
  if (typeof value === 'string' && HEX8.test(value)) return value.slice(0, 7);
  if (!isDtcgColor(value)) throw new Error(`Not a DTCG color: ${JSON.stringify(value)}`);
  const hex = value.hex?.toLowerCase();
  if (hex === undefined || !HEX6.test(hex)) {
    throw new Error(`DTCG color without a valid "hex" member: ${JSON.stringify(value)}`);
  }
  return hex;
}

/** Alpha (0–1) of a DTCG color or of a `#rrggbb[aa]` string. */
export function colorAlpha(value: unknown): number {
  if (typeof value === 'string' && HEX8.test(value)) {
    return Math.round((parseInt(value.slice(7, 9), 16) / 255) * 100) / 100;
  }
  if (typeof value === 'string' && HEX6.test(value)) return 1;
  if (!isDtcgColor(value)) throw new Error(`Not a DTCG color: ${JSON.stringify(value)}`);
  return alphaOf(value);
}

/** CSS color: `#rrggbb`, or `#rrggbbaa` when alpha < 1. */
export function colorToCss(value: unknown): string {
  if (typeof value === 'string' && (HEX6.test(value) || HEX8.test(value))) return value;
  const hex = colorHex(value);
  const alpha = colorAlpha(value);
  if (alpha >= 1) return hex;
  const byte = Math.round(alpha * 255)
    .toString(16)
    .padStart(2, '0');
  return `${hex}${byte}`;
}

/** `0xRRGGBB` as a number (PixiJS and canvas code). */
export function colorNumber(value: unknown): number {
  return parseInt(colorHex(value).slice(1), 16);
}

/** Dimension in px (number). Accepts DTCG objects and `Npx`/`Nrem` strings. */
export function dimensionPx(value: unknown): number {
  if (isDtcgDimension(value)) {
    return value.unit === 'px' ? value.value : value.value * ROOT_FONT_PX;
  }
  if (typeof value === 'string') {
    const match = /^(-?[\d.]+)(px|rem)$/.exec(value);
    if (match?.[1] !== undefined) {
      const n = Number(match[1]);
      return match[2] === 'px' ? n : n * ROOT_FONT_PX;
    }
  }
  if (value === 0) return 0;
  throw new Error(`Not a DTCG dimension: ${JSON.stringify(value)}`);
}

/** CSS dimension: rem by default (scales with the UI-size preference), px when `keepPx` (strokes, focus ring). */
export function dimensionToCss(value: unknown, keepPx: boolean): string {
  if (typeof value === 'string' && /^-?[\d.]+(px|rem)$/.test(value)) return value;
  const pxValue = dimensionPx(value);
  if (pxValue === 0) return '0';
  if (keepPx) return `${formatNumber(pxValue)}px`;
  return `${formatNumber(pxValue / ROOT_FONT_PX)}rem`;
}

/** Duration in ms (number). */
export function durationMs(value: unknown): number {
  if (isDtcgDuration(value)) return value.unit === 'ms' ? value.value : value.value * 1000;
  if (typeof value === 'string') {
    const match = /^([\d.]+)(ms|s)$/.exec(value);
    if (match?.[1] !== undefined)
      return match[2] === 'ms' ? Number(match[1]) : Number(match[1]) * 1000;
  }
  throw new Error(`Not a DTCG duration: ${JSON.stringify(value)}`);
}

export function durationToCss(value: unknown): string {
  return `${formatNumber(durationMs(value))}ms`;
}

export function cubicBezierToCss(value: unknown): string {
  if (typeof value === 'string' && value.startsWith('cubic-bezier(')) return value;
  if (
    !Array.isArray(value) ||
    value.length !== 4 ||
    !value.every((n): n is number => typeof n === 'number')
  ) {
    throw new Error(`Not a DTCG cubicBezier: ${JSON.stringify(value)}`);
  }
  return `cubic-bezier(${value.map(formatNumber).join(', ')})`;
}

export function fontFamilyList(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value) && value.every((v): v is string => typeof v === 'string')) return value;
  throw new Error(`Not a DTCG fontFamily: ${JSON.stringify(value)}`);
}

/** CSS font-family list: names quoted with single quotes, generic families bare. */
export function fontFamilyToCss(value: unknown): string {
  if (typeof value === 'string' && value.includes(',')) return value;
  return fontFamilyList(value)
    .map((name) => (GENERIC_FAMILIES.has(name) ? name : `'${name.replaceAll("'", "\\'")}'`))
    .join(', ');
}

export function fontWeightNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  throw new Error(`Not a numeric fontWeight: ${JSON.stringify(value)}`);
}

function isShadowLayer(value: unknown): value is DtcgShadowLayer {
  return isRecord(value) && 'color' in value && 'offsetX' in value && 'offsetY' in value;
}

export function shadowToCss(value: unknown): string {
  if (typeof value === 'string') return value;
  const layers: unknown[] = Array.isArray(value) ? value : [value];
  return layers
    .map((layer) => {
      if (!isShadowLayer(layer)) throw new Error(`Not a DTCG shadow: ${JSON.stringify(layer)}`);
      const parts = [
        dimensionToCss(layer.offsetX, true),
        dimensionToCss(layer.offsetY, true),
        dimensionToCss(layer.blur, true),
        dimensionToCss(layer.spread, true),
        colorToCss(layer.color),
      ];
      return `${layer.inset === true ? 'inset ' : ''}${parts.join(' ')}`;
    })
    .join(', ');
}

export function isDtcgTypography(value: unknown): value is DtcgTypography {
  return isRecord(value) && 'fontFamily' in value && 'fontSize' in value && 'lineHeight' in value;
}

export function typographyToCss(value: unknown): CssTypography {
  if (!isDtcgTypography(value)) throw new Error(`Not a DTCG typography: ${JSON.stringify(value)}`);
  const lineHeight = value.lineHeight;
  if (typeof lineHeight !== 'number' && typeof lineHeight !== 'string') {
    throw new Error(`Invalid lineHeight: ${JSON.stringify(lineHeight)}`);
  }
  return {
    fontFamily: fontFamilyToCss(value.fontFamily),
    fontSize: dimensionToCss(value.fontSize, false),
    fontWeight: String(fontWeightNumber(value.fontWeight)),
    letterSpacing: dimensionToCss(value.letterSpacing, true),
    lineHeight: typeof lineHeight === 'number' ? formatNumber(lineHeight) : lineHeight,
  };
}

/** Converts any supported resolved value to its CSS representation (typography → object of strings). */
export function valueToCss(type: string, value: unknown, keepPx: boolean): string | CssTypography {
  switch (type) {
    case 'color':
      return colorToCss(value);
    case 'dimension':
      return dimensionToCss(value, keepPx);
    case 'duration':
      return durationToCss(value);
    case 'cubicBezier':
      return cubicBezierToCss(value);
    case 'fontFamily':
      return fontFamilyToCss(value);
    case 'fontWeight':
      return String(fontWeightNumber(value));
    case 'number':
      if (typeof value === 'number') return formatNumber(value);
      if (typeof value === 'string') return value;
      throw new Error(`Not a number: ${JSON.stringify(value)}`);
    case 'shadow':
      return shadowToCss(value);
    case 'typography':
      return typographyToCss(value);
    default:
      throw new Error(`Unsupported token type "${type}"`);
  }
}
