// Token naming: one public path per token (the DTCG path without the layer) and the names derived from it.

export const LAYERS = ['primitive', 'semantic', 'component'] as const;
export type Layer = (typeof LAYERS)[number];

/** Prefix of every CSS variable of tokens.css (avoids cycles with Tailwind's `--color-*` theme namespace). */
export const CSS_PREFIX = 'esc';

/** Group of semantic tokens that override `semantic.motion` under reduced motion. */
export const REDUCED_MOTION_GROUP = 'motion-reduced';

export function layerOf(path: readonly string[]): Layer {
  const [layer] = path;
  if (layer === 'primitive' || layer === 'semantic' || layer === 'component') return layer;
  throw new Error(`Token outside the three layers: ${path.join('.')}`);
}

/** `semantic.color.surface.app` → `color.surface.app`; `component.button.primary.bg` → `button.primary.bg`. */
export function publicPath(path: readonly string[]): string {
  layerOf(path);
  return path.slice(1).join('.');
}

/** `color.surface.app` → `--esc-color-surface-app`. */
export function cssVarName(publicTokenPath: string): string {
  return `--${CSS_PREFIX}-${publicTokenPath.replaceAll('.', '-')}`;
}

/** `motion-reduced.duration.ui` → `motion.duration.ui` (the token it overrides). */
export function reducedTarget(publicTokenPath: string): string | null {
  const prefix = `${REDUCED_MOTION_GROUP}.`;
  return publicTokenPath.startsWith(prefix)
    ? `motion.${publicTokenPath.slice(prefix.length)}`
    : null;
}

/** CSS variable names of the sub-properties of a typography token. */
export const TYPOGRAPHY_FIELDS = [
  ['fontFamily', 'font-family'],
  ['fontSize', 'font-size'],
  ['fontWeight', 'font-weight'],
  ['letterSpacing', 'letter-spacing'],
  ['lineHeight', 'line-height'],
] as const;
