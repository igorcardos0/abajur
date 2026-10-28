// Layout rules of the session screen (docs/design/ux/README.md section 3.1; escritorio.md section 2). Pure.
import type { Band } from '@/components/shell/use-band';

/** Column widths in CSS px at 100 % interface size (tokens scene-list.width.* and panel.width.*, in rem x 16). */
const LIST_PX: Record<Exclude<Band, 'compact'>, number> = { standard: 360, wide: 400 };
const PANEL_PX: Record<Exclude<Band, 'compact'>, number> = { standard: 400, wide: 440 };
/** Below this the scene is too small and the side columns turn into drawers. */
export const MIN_SCENE_PX = 560;

export interface SessionLayout {
  /** The accessible list is a drawer over the scene (compact band, or not enough room for the columns). */
  readonly listAsDrawer: boolean;
  /** The agent panel is a drawer over the scene. */
  readonly panelAsDrawer: boolean;
}

/**
 * `width` is the width of the area the scene screen lives in (0 = not measured yet, assume it fits).
 * The list yields first; the panel becomes a drawer only if the scene would still be too narrow with it alone.
 */
export function sessionLayout(
  band: Band,
  width: number,
  listOpen: boolean,
  panelOpen: boolean,
): SessionLayout {
  if (band === 'compact') return { listAsDrawer: true, panelAsDrawer: true };
  const list = LIST_PX[band];
  const panel = PANEL_PX[band];
  if (width === 0) return { listAsDrawer: false, panelAsDrawer: false };
  const listAsDrawer = listOpen && width - list - (panelOpen ? panel : 0) < MIN_SCENE_PX;
  const panelAsDrawer = panelOpen && width - panel < MIN_SCENE_PX;
  return { listAsDrawer, panelAsDrawer };
}
