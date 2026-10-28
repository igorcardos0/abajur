// Drawing of the placeholder scene on a 2D canvas, in physical pixels with an integer zoom. Colors come from the design
// tokens (CSS variables of the page); a missing variable falls back to a system color, never to a hard-coded hex.
import { AGENT_AREAS, type AgentArea } from '@escritorio/contracts';

import type { AgentUiStatus } from '@/lib/scene/types';

import {
  GRID_COLS,
  GRID_ROWS,
  TILE_H,
  TILE_W,
  islandOrigin,
  markerRadius,
  screenPosition,
  type Layout,
  type View,
} from './placeholder-layout';

export interface PlaceholderTheme {
  readonly backdrop: string;
  readonly grid: string;
  readonly selection: string;
  readonly focus: string;
  readonly needsYou: string;
  readonly text: string;
  readonly mono: string;
  readonly areaBase: Readonly<Record<AgentArea, string>>;
  readonly areaSoft: Readonly<Record<AgentArea, string>>;
  readonly status: Readonly<Record<AgentUiStatus, string>>;
}

const STATUSES: readonly AgentUiStatus[] = [
  'working',
  'thinking',
  'idle',
  'error',
  'paused',
  'stopped',
  'needs-you',
  'delivered',
];

/** A shape per status, so the state never depends on color alone (docs/design/ux/acessibilidade.md). */
export const STATUS_GLYPH: Readonly<Record<AgentUiStatus, string>> = {
  working: '▶',
  thinking: '…',
  idle: '–',
  error: '!',
  paused: '‖',
  stopped: '■',
  'needs-you': '?',
  delivered: '✓',
};

export function readTheme(element: Element): PlaceholderTheme {
  const style = getComputedStyle(element);
  const read = (name: string, fallback: string): string => {
    const value = style.getPropertyValue(name).trim();
    return value === '' ? fallback : value;
  };
  const byArea = (suffix: string, fallback: string): Record<AgentArea, string> =>
    Object.fromEntries(
      AGENT_AREAS.map((a) => [a, read(`--esc-color-area-${a}-${suffix}`, fallback)]),
    ) as Record<AgentArea, string>;
  return {
    backdrop: read('--esc-color-scene-backdrop', 'Canvas'),
    grid: read('--esc-color-line-subtle', 'GrayText'),
    selection: read('--esc-color-scene-selection', 'Highlight'),
    focus: read('--esc-color-focus-ring', 'Highlight'),
    needsYou: read('--esc-color-scene-needs-you-halo', 'Mark'),
    text: read('--esc-color-fg-primary', 'CanvasText'),
    mono: read('--esc-font-family-mono', 'monospace'),
    areaBase: byArea('base', 'GrayText'),
    areaSoft: byArea('soft-bg', 'Canvas'),
    status: Object.fromEntries(
      STATUSES.map((s) => [s, read(`--esc-color-status-${s}-base`, 'GrayText')]),
    ) as Record<AgentUiStatus, string>,
  };
}

export interface DrawInput {
  readonly layout: Layout;
  readonly view: View;
  readonly theme: PlaceholderTheme;
  readonly width: number;
  readonly height: number;
  readonly selectedKey: string | null;
  readonly focusKey: string | null;
  /** Device pixel ratio: the text size follows it so the labels stay readable at 125 % and 150 %. */
  readonly dpr: number;
  /** Thicker halo around "needs you" agents (the pulse); a constant when motion is reduced. */
  readonly halo: boolean;
}

function diamond(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - halfH);
  ctx.lineTo(cx + halfW, cy);
  ctx.lineTo(cx, cy + halfH);
  ctx.lineTo(cx - halfW, cy);
  ctx.closePath();
}

export function drawPlaceholder(ctx: CanvasRenderingContext2D, input: DrawInput): void {
  const { layout, view, theme, width, height, selectedKey, focusKey, dpr, halo } = input;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = theme.backdrop;
  ctx.fillRect(0, 0, width, height);

  const halfW = (TILE_W / 2) * view.zoom;
  const halfH = (TILE_H / 2) * view.zoom;
  const tileAt = (col: number, row: number): { x: number; y: number } => ({
    x: Math.round(view.offsetX + ((col - row) * TILE_W * view.zoom) / 2),
    y: Math.round(view.offsetY + ((col + row) * TILE_H * view.zoom) / 2 + halfH),
  });

  // Islands: one soft diamond per area, with a grid line per tile.
  ctx.lineWidth = 1;
  ctx.strokeStyle = theme.grid;
  for (let col = 0; col < GRID_COLS; col += 1) {
    for (let row = 0; row < GRID_ROWS; row += 1) {
      const at = tileAt(col, row);
      diamond(ctx, at.x, at.y, halfW, halfH);
      ctx.stroke();
    }
  }
  AGENT_AREAS.forEach((area, index) => {
    const origin = islandOrigin(index);
    const near = tileAt(origin.col + 2, origin.row + 2);
    ctx.fillStyle = theme.areaSoft[area];
    diamond(ctx, near.x, near.y, halfW * 2.6, halfH * 2.6);
    ctx.fill();
  });

  const radius = markerRadius(view);
  const fontPx = Math.max(8, Math.round(9 * dpr));
  ctx.font = `${String(fontPx)}px ${theme.mono}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const agent of layout.agents) {
    const at = screenPosition(agent, view);
    const base = agent.area === null ? theme.text : theme.areaBase[agent.area];

    if (agent.needsYou) {
      ctx.lineWidth = halo ? 3 * view.zoom : view.zoom;
      ctx.strokeStyle = theme.needsYou;
      ctx.beginPath();
      ctx.arc(at.x, at.y, radius * 1.7, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (agent.key === selectedKey) {
      ctx.lineWidth = 2 * view.zoom;
      ctx.strokeStyle = theme.selection;
      diamond(ctx, at.x, at.y + radius, radius * 2, radius);
      ctx.stroke();
    }
    if (agent.key === focusKey) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = theme.focus;
      ctx.strokeRect(at.x - radius * 1.5, at.y - radius * 1.5, radius * 3, radius * 3);
    }

    // Body: a rounded block in the area color with the status color as its rim.
    ctx.fillStyle = base;
    ctx.fillRect(at.x - radius / 2, at.y - radius, radius, radius * 1.6);
    ctx.lineWidth = Math.max(1, view.zoom);
    ctx.strokeStyle = theme.status[agent.status];
    ctx.strokeRect(at.x - radius / 2, at.y - radius, radius, radius * 1.6);

    ctx.fillStyle = theme.text;
    ctx.fillText(STATUS_GLYPH[agent.status], at.x, at.y - radius * 1.6);
    const text = agent.label.length > 14 ? `${agent.label.slice(0, 13)}…` : agent.label;
    ctx.fillText(text, at.x, at.y + radius * 1.5 + fontPx / 2);
  }
}
