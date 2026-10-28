import { frameInfo, type AnimEvent } from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import { AnimPlayer, cycleMs, dirOf, hasPosture, trackInfo } from './anim.ts';

function collect(
  player: AnimPlayer,
  totalMs: number,
  stepMs: number,
): { t: number; ev: AnimEvent }[] {
  const out: { t: number; ev: AnimEvent }[] = [];
  const buf: AnimEvent[] = [];
  for (let t = 0; t < totalMs - 1e-9; t += stepMs) {
    buf.length = 0;
    player.advance(stepMs, buf);
    for (const ev of buf) out.push({ t: t + stepMs, ev });
  }
  return out;
}

describe('animation tracks', () => {
  it('reads fps, frame count and loop from the kit', () => {
    expect(trackInfo('walk', 'standing', false)).toMatchObject({ fps: 8, count: 4, loop: true });
    expect(trackInfo('type', 'seated', false)).toMatchObject({ fps: 8, count: 4, loop: true });
    expect(trackInfo('handover', 'standing', false)).toMatchObject({
      fps: 4,
      count: 4,
      loop: false,
    });
    expect(trackInfo('celebrate', 'standing', false)).toMatchObject({
      fps: 6,
      count: 4,
      loop: true,
    });
    expect(cycleMs('celebrate', 'standing')).toBeCloseTo((4 / 6) * 1000, 6);
  });

  it('resolves postures (both for think/error/paused/wave, default otherwise)', () => {
    for (const anim of ['think', 'error', 'paused', 'wave'] as const) {
      expect(hasPosture(anim, 'seated')).toBe(true);
      expect(hasPosture(anim, 'standing')).toBe(true);
    }
    expect(hasPosture('idle', 'seated')).toBe(false);
    expect(trackInfo('idle', 'seated', false).posture).toBe('standing');
    expect(trackInfo('type', 'standing', false).posture).toBe('seated');
    expect(new AnimPlayer('think', 'standing', false).posture).toBe('standing');
  });

  it('uses the 2-frame version of walk/carry at 4 fps with reduced motion and freezes decorative ones', () => {
    expect(trackInfo('walk', 'standing', true)).toMatchObject({ fps: 4, count: 2 });
    expect(trackInfo('carry', 'standing', true)).toMatchObject({ fps: 4, count: 2 });
    expect(trackInfo('celebrate', 'standing', true).count).toBe(1);
    expect(trackInfo('type', 'seated', true).eventsByFrame.flat()).toEqual([]);
    const p = new AnimPlayer('sit', 'seated', true);
    collect(p, 3000, 100);
    expect(p.frame).toBe(0);
    expect(trackInfo('handover', 'standing', true).count).toBe(4); // essential: plays normally
  });

  it('maps segment directions: +x SE, +y SW, −y NE, −x NW', () => {
    expect(dirOf(1, 0, 'NE')).toBe('SE');
    expect(dirOf(0, 1, 'NE')).toBe('SW');
    expect(dirOf(0, -1, 'SE')).toBe('NE');
    expect(dirOf(-1, 0, 'SE')).toBe('NW');
    expect(dirOf(0, 0, 'NW')).toBe('NW');
  });
});

describe('AnimPlayer', () => {
  it('advances at the track fps, loops, and matches frameInfo', () => {
    const p = new AnimPlayer('walk', 'standing', false);
    const buf: AnimEvent[] = [];
    for (let t = 0; t < 1000; t += 25) {
      p.advance(25, buf);
      const expected = frameInfo('walk', 'SE', Math.floor(((t + 25) * 8) / 1000)).frame;
      expect(p.frame).toBe(expected);
    }
  });

  it('fires footsteps on the contact frames, alternating feet', () => {
    const events = collect(new AnimPlayer('walk', 'standing', false), 1000, 1000 / 60);
    const feet = events.map((e) => e.ev.foot);
    expect(feet).toEqual(['right', 'left', 'right', 'left', 'right']);
    // frame 0 on the first advance, frame 2 at 250 ms, frame 4 at 500 ms…
    expect(events[1]?.t).toBeGreaterThanOrEqual(250 - 1e-6);
    expect(events[1]?.t).toBeLessThan(250 + 1000 / 60);
    const reduced = collect(new AnimPlayer('walk', 'standing', true), 1000, 1000 / 60);
    expect(reduced.map((e) => e.ev.foot)).toEqual(['right', 'left', 'right', 'left', 'right']);
  });

  it('plays handover once (no loop) with the deliver event on frame 1', () => {
    const p = new AnimPlayer('handover', 'standing', false);
    const events = collect(p, 2000, 50);
    expect(events.map((e) => e.ev.event)).toEqual(['deliver']);
    expect(events[0]?.t).toBe(250);
    expect(p.done).toBe(true);
    expect(p.frame).toBe(3);
  });

  it('restarts at frame 0 on a new animation and keeps time on a reduced-motion switch', () => {
    const p = new AnimPlayer('think', 'seated', false);
    collect(p, 1200, 100);
    expect(p.frame).toBe(2);
    p.play('think', 'seated', false);
    expect(p.frame).toBe(2);
    p.play('type', 'seated', false);
    expect(p.frame).toBe(0);
    expect(p.time).toBe(0);
    const w = new AnimPlayer('walk', 'standing', false);
    collect(w, 400, 100);
    const buf: AnimEvent[] = [];
    w.play('walk', 'standing', true);
    w.advance(0, buf);
    expect(buf).toEqual([]); // no burst of events on the switch
    expect(w.track.count).toBe(2);
  });

  it('caps events on a huge step to one cycle', () => {
    const p = new AnimPlayer('walk', 'standing', false);
    const buf: AnimEvent[] = [];
    p.advance(3_600_000, buf);
    expect(buf.length).toBeLessThanOrEqual(2);
  });
});
