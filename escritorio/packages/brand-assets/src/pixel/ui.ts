// Scene UI in pixels: balloons (9-slice), status icons, badges, selection ring, "Zzz", building facade.
// None of these is lit: they are drawn after the lighting (docs/design/pixel-art.md §9).

import { badgeLabelFor, recipeFor } from './recipes.ts';
import { balloonData, buildingData, sceneUiData, statusIconData } from './data.ts';
import {
  blit,
  createImage,
  drawRows,
  freeze,
  type MutableImage,
  type Rgb,
  setPixel,
} from './image.ts';
import { rgbOf } from './palette.ts';
import { measurePixelText, renderPixelText } from './text.ts';
import type { BalloonKind, BuildingWindowState, PixelImage, StatusId } from './types.ts';
import type { NineSlice } from './ui-types.ts';

function legendResolver(
  legend: Readonly<Record<string, string>>,
  slots: Readonly<Record<string, string>> = {},
) {
  const cache = new Map<string, Rgb>();
  return (ch: string): Rgb | null => {
    const hit = cache.get(ch);
    if (hit) return hit;
    const ref = legend[ch];
    if (ref === undefined) throw new Error(`ui legend has no "${ch}"`);
    const rgb = rgbOf(slots[ref] ?? ref);
    cache.set(ch, rgb);
    return rgb;
  };
}

/** Draws a 9-slice box of any size ≥ the fixed borders. */
function nineSlice(
  img: MutableImage,
  nine: NineSlice,
  x0: number,
  y0: number,
  w: number,
  h: number,
  resolve: (ch: string) => Rgb | null,
) {
  const [l, t, r, b] = nine.slice;
  const sw = nine.rows[0]?.length ?? 0;
  const sh = nine.rows.length;
  const srcX = (x: number) => (x < l ? x : x >= w - r ? sw - (w - x) : l);
  const srcY = (y: number) => (y < t ? y : y >= h - b ? sh - (h - y) : t);
  for (let y = 0; y < h; y++) {
    const row = nine.rows[srcY(y)] ?? '';
    for (let x = 0; x < w; x++) {
      const ch = row[srcX(x)] ?? '.';
      if (ch === '.') continue;
      const rgb = resolve(ch);
      if (rgb) setPixel(img, x0 + x, y0 + y, rgb);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------
// Status icons

/** 9 × 9 status icon. needs-you has 2 frames (halo / no halo); with reduced motion use reducedFrame. */
export function composeStatusIcon(
  status: StatusId,
  frame = 0,
  opts: { reducedMotion?: boolean } = {},
): PixelImage {
  const def = statusIconData.icons[status];
  const n = def.frames.length;
  const index = opts.reducedMotion ? def.reducedFrame : ((frame % n) + n) % n;
  const rows = def.frames[index] ?? def.frames[0] ?? [];
  const size = statusIconData.size;
  const img = createImage(size, size, Math.floor(size / 2), size - 1);
  const slots: Record<string, string> = {};
  for (const [slot, step] of Object.entries(statusIconData.slots))
    slots[slot] = `status.${status}.${step}`;
  drawRows(img, rows, 0, 0, legendResolver(statusIconData.legend, slots));
  return freeze(img);
}

/** Pulse of the needs-you icon (brand guide §8): opacity per frame; fixed at 1 with reduced motion. */
export const NEEDS_YOU_PULSE = { alpha: [1, 0.6], periodMs: 1600 } as const;

// ---------------------------------------------------------------------------------------------------------
// Balloons

export interface BalloonOptions {
  /** Text (already chosen and truncated by the UI rules; ≤ 28 characters). */
  readonly text?: string;
  /** Status icon shown before the text (speech) or alone (status). */
  readonly status?: StatusId;
  /** Thinking dots frame (thought balloons without text). */
  readonly frame?: number;
}

/** Balloon image; anchor = tip of the tail (place it gapAboveHead px above the head top). */
export function composeBalloon(kind: BalloonKind, opts: BalloonOptions = {}): PixelImage {
  const def = balloonData.kinds[kind];
  const resolve = legendResolver(balloonData.legend);
  const icon = opts.status ? composeStatusIcon(opts.status, opts.frame ?? 0) : null;
  const text = kind === 'status' ? '' : (opts.text ?? '');
  const textW = text ? Math.min(measurePixelText(text).width, balloonData.maxContentWidth) : 0;
  const dots = kind === 'thought' && !text ? balloonData.thinkingDots : null;
  const dotsW = dots ? (dots.frames[0]?.[0]?.length ?? 0) : 0;
  const lineH = 11;
  const iconW = icon ? icon.width : 0;
  const gap = icon && (text || dots) ? 3 : 0;
  const contentW = iconW + gap + (text ? textW : dotsW);
  const contentH = kind === 'status' ? (icon?.height ?? 9) : lineH;
  const [pl, pt, pr, pb] = def.padding;
  const w = Math.max(def.minWidth, pl + contentW + pr);
  const h = pt + contentH + pb;
  const tailRows = def.tail.rows;
  const tailH = tailRows.length + def.tail.y;
  const img = createImage(w, h + tailH, 0, 0);
  nineSlice(img, def.nine, 0, 0, w, h, resolve);
  const cx = Math.floor(w / 2);
  drawRows(img, tailRows, cx + def.tail.x, h + def.tail.y, resolve);
  let x = pl;
  const top = pt;
  if (icon) {
    blit(img, icon, x, top + Math.floor((contentH - icon.height) / 2));
    x += iconW + gap;
  }
  if (text) {
    blit(img, renderPixelText(text, { color: balloonData.textColor }), x, top);
  } else if (dots) {
    const n = dots.frames.length;
    const rows = dots.frames[(((opts.frame ?? 0) % n) + n) % n] ?? [];
    drawRows(img, rows, x, top + 8, () => rgbOf(balloonData.textColor));
  }
  img.anchor = { x: cx, y: img.height - 1 };
  return freeze(img);
}

// ---------------------------------------------------------------------------------------------------------
// Badges

/** Name badge (crachá): plate in the area color with the badgeLabel; anchor = bottom center. */
export function composeBadge(agentName: string, instance = 1): PixelImage {
  const recipe = recipeFor(agentName);
  const style = sceneUiData.badge.styles[recipe.role];
  const areaColor = recipe.area === null ? 'neutral.300' : `area.${recipe.area}.400`;
  const res = (ref: string) => rgbOf(ref === 'area' ? areaColor : ref);
  const label = badgeLabelFor(agentName, instance);
  const t = renderPixelText(label, { color: style.text });
  const px = sceneUiData.badge.paddingX;
  const w = t.width + 2 * (px + 2);
  const h = sceneUiData.badge.height;
  const img = createImage(w, h, Math.floor(w / 2), h - 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const outer = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      const corner = (x === 0 || x === w - 1) && (y === 0 || y === h - 1);
      if (corner) continue;
      const border = x === 1 || y === 1 || x === w - 2 || y === h - 2;
      setPixel(
        img,
        x,
        y,
        outer ? res(style.shadow) : border ? res(style.border) : res(style.plate),
      );
    }
  }
  blit(img, t, px + 2, 2);
  return freeze(img);
}

// ---------------------------------------------------------------------------------------------------------
// Selection ring and Zzz

/** Isometric selection/focus ring around the feet (2:1 ellipse, 1 px ring + outline). Anchor = ring center. */
export function composeSelectionRing(): PixelImage {
  const { radius, color, outline } = sceneUiData.selection;
  const rx = radius;
  const ry = radius / 2;
  const w = rx * 2 + 3;
  const h = Math.ceil(ry * 2) + 3;
  const img = createImage(w, h, Math.floor(w / 2), Math.floor(h / 2));
  const cx = img.anchor.x + 0.5;
  const cy = img.anchor.y + 0.5;
  const ring = rgbOf(color);
  const dark = rgbOf(outline);
  const d = (x: number, y: number, r: number) =>
    Math.hypot((x + 0.5 - cx) / r, (y + 0.5 - cy) / (r / 2));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const outer = d(x, y, rx);
      const inner = d(x, y, rx - 2);
      if (outer <= 1 && inner > 1) setPixel(img, x, y, ring);
      else if (outer <= 1 + 1.6 / rx && outer > 1) setPixel(img, x, y, dark);
      else if (inner <= 1 && d(x, y, rx - 3) > 1) setPixel(img, x, y, dark);
    }
  }
  return freeze(img);
}

/** "Zzz" of a sleeping agent (2 frames, decorative: frozen on frame 0 with reduced motion). */
export function composeZzz(frame = 0): PixelImage {
  const z = sceneUiData.zzz;
  const n = z.frames.length;
  const sprite = z.frames[((frame % n) + n) % n];
  if (!sprite) throw new Error('no zzz frames');
  const w = Math.max(...sprite.rows.map((r) => r.length));
  const img = createImage(w, sprite.rows.length, 0, sprite.rows.length - 1);
  drawRows(img, sprite.rows, 0, 0, legendResolver(z.legend));
  return freeze(img);
}

// ---------------------------------------------------------------------------------------------------------
// Building facade

export interface BuildingOptions {
  /** One state per window (session), filled row by row from the top floor; missing = "off". */
  readonly windows: readonly BuildingWindowState[];
  readonly columns?: number;
  readonly floors?: number;
  readonly frame?: number;
  /** Draw the sign with the symbol on the roof. */
  readonly sign?: boolean;
}

/** One window in a state (14 × 15 incl. sill). */
export function composeBuildingWindow(state: BuildingWindowState, frame = 0): PixelImage {
  const def = buildingData.window.states[state];
  const frames = def.frames ?? [def.rows];
  const n = frames.length;
  const rows = frames[((frame % n) + n) % n] ?? def.rows;
  const w = rows[0]?.length ?? 0;
  const img = createImage(w, rows.length, 0, 0);
  drawRows(img, rows, 0, 0, legendResolver(buildingData.legend));
  return freeze(img);
}

/** Facade: roof (+ sign), `floors` × `columns` modules with a window each, ground floor with the door. */
export function composeBuilding(opts: BuildingOptions): PixelImage {
  const b = buildingData;
  const cols = Math.max(1, opts.columns ?? 4);
  const floors = Math.max(1, opts.floors ?? Math.ceil(opts.windows.length / cols));
  const signH = opts.sign === false ? 0 : b.sign.height;
  const W = cols * b.module.width;
  const H = signH + b.roof.height + floors * b.module.height + b.ground.height;
  const img = createImage(W, H, 0, 0);
  const res = legendResolver(b.legend);
  if (signH) {
    const sx = Math.floor((W - b.sign.width) / 2);
    drawRows(img, b.sign.rows, sx, 0, res);
    drawRows(img, b.sign.symbol.rows, sx + b.sign.symbol.x, b.sign.symbol.y, res);
  }
  let y = signH;
  for (let c = 0; c < cols; c++) drawRows(img, b.roof.rows, c * b.module.width, y, res);
  y += b.roof.height;
  for (let f = 0; f < floors; f++) {
    for (let c = 0; c < cols; c++) {
      const x = c * b.module.width;
      drawRows(img, b.module.rows, x, y, res);
      const state = opts.windows[f * cols + c] ?? 'off';
      blit(img, composeBuildingWindow(state, opts.frame ?? 0), x + b.window.x, y + b.window.y);
    }
    y += b.module.height;
  }
  for (let c = 0; c < cols; c++) drawRows(img, b.ground.rows, c * b.module.width, y, res);
  const doorX =
    Math.floor(cols / 2) * b.module.width - Math.floor((b.ground.door.rows[0]?.length ?? 0) / 2);
  drawRows(img, b.ground.door.rows, doorX, y + b.ground.door.y, res);
  return freeze(img);
}
