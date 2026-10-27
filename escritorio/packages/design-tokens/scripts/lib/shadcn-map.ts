// Variables that shadcn/ui components read (apps/web/src/app/globals.css of the scaffold), mapped to tokens.
// Only the dark theme exists in v1: everything is defined on :root and the `.dark` class is not used.

export const SHADCN_COLOR_MAP: readonly (readonly [shadcnVar: string, tokenPath: string])[] = [
  ['background', 'color.surface.app'],
  ['foreground', 'color.fg.primary'],
  ['card', 'color.surface.base'],
  ['card-foreground', 'color.fg.primary'],
  ['popover', 'color.surface.raised'],
  ['popover-foreground', 'color.fg.primary'],
  ['primary', 'color.accent.fill'],
  ['primary-foreground', 'color.fg.on-accent'],
  ['secondary', 'color.surface.raised'],
  ['secondary-foreground', 'color.fg.primary'],
  ['muted', 'color.surface.raised'],
  ['muted-foreground', 'color.fg.secondary'],
  ['accent', 'color.surface.pressed'],
  ['accent-foreground', 'color.fg.strong'],
  ['destructive', 'color.feedback.danger.solid.bg'],
  ['destructive-foreground', 'color.feedback.danger.solid.text'],
  ['border', 'color.line.subtle'],
  ['input', 'color.line.component'],
  ['ring', 'color.focus.ring'],
  ['chart-1', 'color.chart.area.techlead'],
  ['chart-2', 'color.chart.area.frontend'],
  ['chart-3', 'color.chart.area.backend'],
  ['chart-4', 'color.chart.area.dados'],
  ['chart-5', 'color.chart.area.infra'],
  ['sidebar', 'color.surface.base'],
  ['sidebar-foreground', 'color.fg.primary'],
  ['sidebar-primary', 'color.accent.fill'],
  ['sidebar-primary-foreground', 'color.fg.on-accent'],
  ['sidebar-accent', 'color.surface.pressed'],
  ['sidebar-accent-foreground', 'color.fg.strong'],
  ['sidebar-border', 'color.line.subtle'],
  ['sidebar-ring', 'color.focus.ring'],
];

/** `--radius` drives shadcn's radius math; it equals the card radius. */
export const SHADCN_RADIUS_TOKEN = 'radius.lg';

/** Tailwind shadow scale used by shadcn components, aliased to the semantic shadows. */
export const TAILWIND_SHADOW_ALIASES: readonly (readonly [name: string, tokenPath: string])[] = [
  ['xs', 'shadow.raised'],
  ['sm', 'shadow.raised'],
  ['md', 'shadow.overlay'],
  ['lg', 'shadow.dialog'],
  ['xl', 'shadow.dialog'],
];
