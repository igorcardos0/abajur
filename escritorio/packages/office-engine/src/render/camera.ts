// Camera math (escritorio.md §4.2, API.md §4). Pure: no DOM, no PixiJS.
//
// Spaces: world tiles (x, y) → art px at 1× (isoToScreen, rounded per sprite) → physical px of the canvas
// (origin + art × zoom) → CSS px (physical / devicePixelRatio). The camera keeps its center in art px (float) at
// the center of the free area (canvas minus insets); the origin is rounded so every art pixel lands on an integer
// physical pixel.

import { isoToScreen, screenToIso } from '@escritorio/brand-assets/pixel';

import type { CameraState, Insets } from '../api.ts';
import { cubicBezier, type Bezier } from '../runtime/easing.ts';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
/** The camera center may leave the office by this many art px (escritorio.md §4.2). */
export const CAMERA_MARGIN_ART = 64;
/** Margin kept between an agent and the edge of the free area by ensureVisible (CSS px). */
export const ENSURE_VISIBLE_MARGIN_CSS = 16;

export interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Office bounds in art px (floor diamond plus the 72 px of wall above the back corner, like composeScene). */
export function officeBounds(grid: { readonly width: number; readonly height: number }): Bounds {
  return {
    minX: -grid.height * 16,
    maxX: grid.width * 16,
    minY: -72,
    maxY: (grid.width + grid.height) * 8,
  };
}

export const clampZoom = (z: number): number =>
  Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(z)));

/** escritorio.md §4.2: clamp(round(physicalHeight / 540), 1, 4). */
export function defaultZoomFor(physicalHeight: number): number {
  return clampZoom(Math.round(physicalHeight / 540));
}

/** Largest integer zoom (1–4) at which `bounds` fits in a w × h physical area (1 when nothing fits). */
export function fitZoomFor(bounds: Bounds, width: number, height: number): number {
  const bw = bounds.maxX - bounds.minX;
  const bh = bounds.maxY - bounds.minY;
  let z = MAX_ZOOM;
  while (z > MIN_ZOOM && (bw * z > width || bh * z > height)) z--;
  return z;
}

interface Animation {
  readonly from: Point;
  to: Point;
  readonly start: number;
  readonly duration: number;
  readonly ease: (t: number) => number;
}

export interface CameraOptions {
  readonly bounds: Bounds;
  readonly zoom: number | 'auto';
}

export class Camera {
  readonly bounds: Bounds;
  zoom = 2;
  userZoomed = false;
  following: string | null = null;
  /** Center of the free area, in art px (1×, world origin = 0, 0). */
  center: Point;
  private cssWidth = 0;
  private cssHeight = 0;
  private dpr = 1;
  private insets: Required<Insets> = { top: 0, right: 0, bottom: 0, left: 0 };
  private anim: Animation | null = null;

  constructor(opts: CameraOptions) {
    this.bounds = opts.bounds;
    this.center = {
      x: (opts.bounds.minX + opts.bounds.maxX) / 2,
      y: (opts.bounds.minY + opts.bounds.maxY) / 2,
    };
    if (opts.zoom !== 'auto') {
      this.zoom = clampZoom(opts.zoom);
      this.userZoomed = true;
    }
  }

  // ------------------------------------------------------------------------------------------- viewport

  /** Physical canvas size: CSS size × devicePixelRatio, rounded. */
  get physicalWidth(): number {
    return Math.max(1, Math.round(this.cssWidth * this.dpr));
  }

  get physicalHeight(): number {
    return Math.max(1, Math.round(this.cssHeight * this.dpr));
  }

  get devicePixelRatio(): number {
    return this.dpr;
  }

  /** Free area (canvas minus insets) in physical px. */
  freeRect(): Rect {
    const l = this.insets.left * this.dpr;
    const t = this.insets.top * this.dpr;
    const w = Math.max(1, this.physicalWidth - l - this.insets.right * this.dpr);
    const h = Math.max(1, this.physicalHeight - t - this.insets.bottom * this.dpr);
    return { x: l, y: t, width: w, height: h };
  }

  private freeCenter(): Point {
    const r = this.freeRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }

  autoZoom(): number {
    const r = this.freeRect();
    return Math.min(
      defaultZoomFor(this.physicalHeight),
      fitZoomFor(this.bounds, r.width, r.height),
    );
  }

  fitZoom(): number {
    const r = this.freeRect();
    return fitZoomFor(this.bounds, r.width, r.height);
  }

  /** New canvas size: keeps the center; recomputes the zoom only while the user has not zoomed. */
  setViewport(cssWidth: number, cssHeight: number, dpr: number): boolean {
    const changed = cssWidth !== this.cssWidth || cssHeight !== this.cssHeight || dpr !== this.dpr;
    this.cssWidth = Math.max(0, cssWidth);
    this.cssHeight = Math.max(0, cssHeight);
    this.dpr = dpr > 0 ? dpr : 1;
    if (!this.userZoomed) this.zoom = this.autoZoom();
    this.clamp();
    return changed;
  }

  setInsets(insets: Insets): void {
    this.insets = {
      top: Math.max(0, insets.top ?? 0),
      right: Math.max(0, insets.right ?? 0),
      bottom: Math.max(0, insets.bottom ?? 0),
      left: Math.max(0, insets.left ?? 0),
    };
    if (!this.userZoomed) this.zoom = this.autoZoom();
    this.clamp();
  }

  getInsets(): Required<Insets> {
    return this.insets;
  }

  // ------------------------------------------------------------------------------------------- transforms

  /** Physical px of the art origin (integer). */
  origin(): Point {
    const c = this.freeCenter();
    return {
      x: Math.round(c.x - this.center.x * this.zoom),
      y: Math.round(c.y - this.center.y * this.zoom),
    };
  }

  /** Art px → physical px (callers round art positions first, pixel-art.md §1.1). */
  artToPhysical(ax: number, ay: number): Point {
    const o = this.origin();
    return { x: o.x + ax * this.zoom, y: o.y + ay * this.zoom };
  }

  physicalToArt(px: number, py: number): Point {
    const o = this.origin();
    return { x: (px - o.x) / this.zoom, y: (py - o.y) / this.zoom };
  }

  /** World tiles → CSS px (the sprite anchor point: art position rounded before the zoom). */
  worldToCss(x: number, y: number): Point {
    const s = isoToScreen(x, y);
    const p = this.artToPhysical(Math.round(s.x), Math.round(s.y));
    return { x: p.x / this.dpr, y: p.y / this.dpr };
  }

  cssToArt(cx: number, cy: number): Point {
    return this.physicalToArt(cx * this.dpr, cy * this.dpr);
  }

  /** World point (floor plane) under a CSS point. */
  cssToWorld(cx: number, cy: number): Point {
    const a = this.cssToArt(cx, cy);
    return screenToIso(a.x, a.y);
  }

  /** Visible area in art px (for culling). */
  visibleArt(): Bounds {
    const a = this.physicalToArt(0, 0);
    const b = this.physicalToArt(this.physicalWidth, this.physicalHeight);
    return { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y };
  }

  // ------------------------------------------------------------------------------------------- moves

  clamp(): void {
    const b = this.bounds;
    const m = CAMERA_MARGIN_ART;
    this.center = {
      x: Math.max(b.minX - m, Math.min(b.maxX + m, this.center.x)),
      y: Math.max(b.minY - m, Math.min(b.maxY + m, this.center.y)),
    };
  }

  /** Integer zoom anchored at a CSS point (the art point under it stays put). Marks userZoomed. */
  setZoom(zoom: number, anchorCss?: Point): void {
    const z = clampZoom(zoom);
    this.userZoomed = true;
    this.applyZoom(z, anchorCss);
  }

  zoomBy(delta: number, anchorCss?: Point): void {
    this.setZoom(
      this.zoom + Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta))),
      anchorCss,
    );
  }

  resetZoom(): void {
    this.userZoomed = false;
    this.applyZoom(this.autoZoom());
  }

  private applyZoom(z: number, anchorCss?: Point): void {
    if (z === this.zoom) return;
    const c = this.freeCenter();
    const a = anchorCss ? { x: anchorCss.x * this.dpr, y: anchorCss.y * this.dpr } : c;
    const art = {
      x: this.center.x + (a.x - c.x) / this.zoom,
      y: this.center.y + (a.y - c.y) / this.zoom,
    };
    this.zoom = z;
    this.center = { x: art.x - (a.x - c.x) / z, y: art.y - (a.y - c.y) / z };
    this.anim = null;
    this.clamp();
  }

  /** Drag / Shift+arrows: the content moves by (dx, dy) CSS px. Turns follow off. */
  panBy(dxCss: number, dyCss: number): void {
    this.following = null;
    this.anim = null;
    this.shift(dxCss * this.dpr, dyCss * this.dpr);
  }

  /** Moves the content by physical px (no follow change). */
  private shift(dxPhys: number, dyPhys: number): void {
    this.center = {
      x: this.center.x - dxPhys / this.zoom,
      y: this.center.y - dyPhys / this.zoom,
    };
    this.clamp();
  }

  /** Centers an art point, eased (durationMs 0 = cut). */
  centerOnArt(target: Point, nowMs: number, durationMs: number, easing: Bezier): void {
    if (durationMs <= 0) {
      this.anim = null;
      this.center = target;
      this.clamp();
      return;
    }
    this.anim = {
      from: this.center,
      to: target,
      start: nowMs,
      duration: durationMs,
      ease: cubicBezier(easing),
    };
  }

  get animating(): boolean {
    return this.anim !== null;
  }

  /** Updates the moving target of the current animation (the agent kept walking). */
  retarget(target: Point): void {
    if (this.anim) this.anim.to = target;
  }

  stopAnimation(): void {
    this.anim = null;
  }

  follow(agentId: string | null): void {
    this.following = agentId;
  }

  fitAll(): void {
    this.userZoomed = true;
    this.anim = null;
    this.zoom = this.fitZoom();
    this.center = {
      x: (this.bounds.minX + this.bounds.maxX) / 2,
      y: (this.bounds.minY + this.bounds.maxY) / 2,
    };
    this.clamp();
  }

  /** Minimal shift so a physical box sits inside the free area (with a margin). */
  ensureVisibleBox(box: Rect): void {
    const r = this.freeRect();
    const m = ENSURE_VISIBLE_MARGIN_CSS * this.dpr;
    const axis = (start: number, size: number, freeStart: number, freeSize: number) => {
      const lo = freeStart + m;
      const hi = freeStart + freeSize - m;
      if (size > hi - lo) return lo - start;
      if (start < lo) return lo - start;
      if (start + size > hi) return hi - (start + size);
      return 0;
    };
    const dx = axis(box.x, box.width, r.x, r.width);
    const dy = axis(box.y, box.height, r.y, r.height);
    if (dx !== 0 || dy !== 0) {
      this.anim = null;
      this.shift(dx, dy);
    }
  }

  /**
   * Per frame: advances the eased move, or keeps the followed target centered. `followTarget` is the art point of
   * the followed agent (null = it is gone: follow stops).
   */
  tick(nowMs: number, followTarget: Point | null): void {
    if (this.anim) {
      const t = Math.min(1, (nowMs - this.anim.start) / this.anim.duration);
      const k = this.anim.ease(t);
      this.center = {
        x: this.anim.from.x + (this.anim.to.x - this.anim.from.x) * k,
        y: this.anim.from.y + (this.anim.to.y - this.anim.from.y) * k,
      };
      if (t >= 1) this.anim = null;
      this.clamp();
      return;
    }
    if (this.following !== null) {
      if (followTarget === null) this.following = null;
      else {
        this.center = followTarget;
        this.clamp();
      }
    }
  }

  state(): CameraState {
    const w = screenToIso(this.center.x, this.center.y);
    return {
      zoom: this.zoom,
      center: { x: w.x, y: w.y },
      following: this.following,
      userZoomed: this.userZoomed,
    };
  }
}

/** CSS-free equality of two camera states (to emit `camera` only on change). */
export function sameCameraState(a: CameraState | null, b: CameraState): boolean {
  return (
    a !== null &&
    a.zoom === b.zoom &&
    a.following === b.following &&
    a.userZoomed === b.userZoomed &&
    Math.abs(a.center.x - b.center.x) < 1e-9 &&
    Math.abs(a.center.y - b.center.y) < 1e-9
  );
}
