import { isoToScreen } from '@escritorio/brand-assets/pixel';
import { cubicBezier as easing } from '@escritorio/design-tokens';
import { describe, expect, it } from 'vitest';

import {
  Camera,
  CAMERA_MARGIN_ART,
  defaultZoomFor,
  fitZoomFor,
  officeBounds,
  sameCameraState,
} from './camera.ts';

const bounds = officeBounds({ width: 28, height: 27 });

function camera(w = 1920, h = 1080, dpr = 1, zoom: number | 'auto' = 'auto'): Camera {
  const c = new Camera({ bounds, zoom });
  c.setViewport(w, h, dpr);
  return c;
}

describe('camera zoom (escritorio.md §4.2)', () => {
  it('auto zoom is clamp(round(physical height / 540), 1, 4)', () => {
    expect(defaultZoomFor(1080)).toBe(2);
    expect(defaultZoomFor(1440)).toBe(3);
    expect(defaultZoomFor(2160)).toBe(4);
    expect(defaultZoomFor(720)).toBe(1);
    expect(defaultZoomFor(300)).toBe(1);
    expect(defaultZoomFor(5000)).toBe(4);
  });

  it('office bounds are 880 × 512 art px for the default layout', () => {
    expect(bounds.maxX - bounds.minX).toBe(880);
    expect(bounds.maxY - bounds.minY).toBe(512);
  });

  it('fit zoom is the largest integer zoom that fits (min 1)', () => {
    expect(fitZoomFor(bounds, 1920, 1080)).toBe(2);
    expect(fitZoomFor(bounds, 1760, 1024)).toBe(2);
    expect(fitZoomFor(bounds, 1759, 1024)).toBe(1);
    expect(fitZoomFor(bounds, 3840, 2160)).toBe(4);
    expect(fitZoomFor(bounds, 100, 100)).toBe(1);
  });

  it('auto zoom is limited to what fits in the free area', () => {
    const c = camera(1920, 1080);
    expect(c.zoom).toBe(2);
    c.setInsets({ top: 48 }); // 1032 ≥ 1024: still fits at 2×
    expect(c.zoom).toBe(2);
    c.setInsets({ top: 48, right: 400 }); // 1520 < 1760: 1×
    expect(c.zoom).toBe(1);
  });

  it('works in physical pixels with a device pixel ratio (125 %)', () => {
    const c = camera(1536, 864, 1.25);
    expect(c.physicalWidth).toBe(1920);
    expect(c.physicalHeight).toBe(1080);
    expect(c.zoom).toBe(2);
  });

  it('setZoom keeps the art point under the anchor and marks userZoomed', () => {
    const c = camera();
    const anchor = { x: 400, y: 300 };
    const before = c.cssToArt(anchor.x, anchor.y);
    c.setZoom(3, anchor);
    expect(c.zoom).toBe(3);
    expect(c.userZoomed).toBe(true);
    const after = c.cssToArt(anchor.x, anchor.y);
    // The origin is rounded to whole physical pixels: at most 1 physical px of drift.
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1 / 3);
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1 / 3);
    c.zoomBy(1);
    expect(c.zoom).toBe(4);
    c.zoomBy(1);
    expect(c.zoom).toBe(4);
    c.zoomBy(-1);
    c.zoomBy(-1);
    c.zoomBy(-1);
    c.zoomBy(-1);
    expect(c.zoom).toBe(1);
  });

  it('resetZoom goes back to the automatic zoom', () => {
    const c = camera();
    c.setZoom(4);
    c.resetZoom();
    expect(c.zoom).toBe(2);
    expect(c.userZoomed).toBe(false);
  });

  it('resize keeps the center and only recomputes the zoom while not user-zoomed', () => {
    const c = camera();
    c.panBy(100, 40);
    const center = c.center;
    c.setViewport(2560, 1440, 1); // 3× by height, but the office (880 × 512) only fits at 2×
    expect(c.zoom).toBe(2);
    c.setViewport(2640, 1536, 1);
    expect(c.zoom).toBe(3);
    expect(c.center).toEqual(center);
    c.setZoom(1);
    c.setViewport(3840, 2160, 1);
    expect(c.zoom).toBe(1);
  });
});

describe('camera moves', () => {
  it('origin is always an integer physical pixel', () => {
    const c = camera(1001, 777, 1.25);
    c.panBy(3.3, 7.7);
    const o = c.origin();
    expect(Number.isInteger(o.x)).toBe(true);
    expect(Number.isInteger(o.y)).toBe(true);
  });

  it('panBy moves the content by CSS px and turns follow off', () => {
    const c = camera(1920, 1080, 2);
    c.follow('a');
    const o0 = c.origin();
    c.panBy(10, -5);
    const o1 = c.origin();
    expect(o1.x - o0.x).toBe(20);
    expect(o1.y - o0.y).toBe(-10);
    expect(c.following).toBeNull();
  });

  it('the center never leaves the office + 64 art px', () => {
    const c = camera();
    c.panBy(-1e6, -1e6);
    expect(c.center.x).toBe(bounds.maxX + CAMERA_MARGIN_ART);
    expect(c.center.y).toBe(bounds.maxY + CAMERA_MARGIN_ART);
    c.panBy(1e7, 1e7);
    expect(c.center.x).toBe(bounds.minX - CAMERA_MARGIN_ART);
    expect(c.center.y).toBe(bounds.minY - CAMERA_MARGIN_ART);
  });

  it('fitAll centers the office at the largest zoom that fits', () => {
    const c = camera(3840, 2160);
    c.setZoom(1);
    c.panBy(300, 300);
    c.fitAll();
    expect(c.zoom).toBe(4);
    expect(c.center).toEqual({
      x: (bounds.minX + bounds.maxX) / 2,
      y: (bounds.minY + bounds.maxY) / 2,
    });
  });

  it('ensureVisible shifts the minimum to bring a box into the free area', () => {
    const c = camera();
    c.setInsets({ right: 400 });
    const r = c.freeRect();
    const box = { x: r.x + r.width + 50, y: 500, width: 48, height: 80 };
    const o0 = c.origin();
    c.ensureVisibleBox(box);
    const o1 = c.origin();
    // Right edge of the box ends 16 px inside the free area.
    expect(box.x + (o1.x - o0.x) + box.width).toBe(r.x + r.width - 16);
    expect(o1.y).toBe(o0.y);
    // Already visible: no move.
    c.ensureVisibleBox({ x: 600, y: 400, width: 10, height: 10 });
    expect(c.origin()).toEqual(o1);
  });

  it('centerOn eases with motion.easing.move and cuts with duration 0', () => {
    const c = camera();
    const target = isoToScreen(20.5, 20.5);
    const from = c.center;
    c.centerOnArt(target, 1000, 240, easing['motion.easing.move']);
    c.tick(1000, null);
    expect(c.center).toEqual(from);
    c.tick(1120, null);
    const mid = c.center;
    expect(mid.x).toBeGreaterThan(Math.min(from.x, target.x));
    expect(mid.x).toBeLessThan(Math.max(from.x, target.x));
    c.tick(1240, null);
    expect(c.center).toEqual(target);
    expect(c.animating).toBe(false);
    c.centerOnArt({ x: 0, y: 0 }, 2000, 0, easing['motion.easing.move']);
    expect(c.center).toEqual({ x: 0, y: 0 });
  });

  it('follow keeps the target centered until it disappears', () => {
    const c = camera();
    c.follow('agent');
    c.tick(0, { x: 10, y: 20 });
    expect(c.center).toEqual({ x: 10, y: 20 });
    expect(c.state().following).toBe('agent');
    c.tick(16, null);
    expect(c.following).toBeNull();
  });

  it('state reports the center in world tiles and compares by value', () => {
    const c = camera();
    const p = isoToScreen(5, 7);
    c.centerOnArt(p, 0, 0, easing['motion.easing.move']);
    const s = c.state();
    expect(s.center.x).toBeCloseTo(5, 9);
    expect(s.center.y).toBeCloseTo(7, 9);
    expect(sameCameraState(s, c.state())).toBe(true);
    expect(sameCameraState(null, s)).toBe(false);
  });

  it('worldToCss rounds the art position before the zoom (pixel-art.md §1.1)', () => {
    const c = camera(1920, 1080, 1);
    const a = c.worldToCss(3.49, 3.49);
    const o = c.origin();
    const s = isoToScreen(3.49, 3.49);
    expect(a.x).toBe(o.x + Math.round(s.x) * 2);
    expect(a.y).toBe(o.y + Math.round(s.y) * 2);
  });
});
