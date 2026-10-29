// Public API of @escritorio/design-tokens: typed token values generated from tokens.json (semantic and component
// layers only) plus the shared ids. CSS consumers import the generated stylesheets instead (see README.md).
import { cssVar, type TokenPath } from '../generated/ts/tokens.ts';

export * from '../generated/ts/tokens.ts';

/** Area ids (same as @escritorio/contracts AGENT_AREAS and @escritorio/brand-assets AREA_IDS). */
export const AREA_IDS = [
  'techlead',
  'frontend',
  'backend',
  'dados',
  'infra',
  'design',
  'qa',
  'seguranca',
  'mobile',
  'video',
  'social',
] as const;
export type AreaId = (typeof AREA_IDS)[number];

/** Agent state ids (shared contract with the pixel kit; brand guide §5.4). */
export const STATUS_IDS = [
  'working',
  'thinking',
  'idle',
  'paused',
  'stopped',
  'error',
  'delivered',
  'needs-you',
] as const;
export type StatusId = (typeof STATUS_IDS)[number];

/** `var(--esc-…)` reference of a token, for inline styles and canvas-free code. */
export function cssVarRef(path: TokenPath): string {
  return `var(${cssVar[path]})`;
}
