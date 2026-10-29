// Animation player over the kit's frameInfo (fps, loop, frame count, sound events, posture, reduced motion) and
// direction helpers (pixel-art.md §1.1, §5.5–5.6).

import {
  frameInfo,
  type AnimEvent,
  type AnimId,
  type Dir,
  type Posture,
} from '@escritorio/brand-assets/pixel';

export interface TrackInfo {
  readonly anim: AnimId;
  /** Posture actually used (the requested one when the animation has it, else its default). */
  readonly posture: Posture;
  readonly reduced: boolean;
  readonly fps: number;
  /** Frames per direction (1 when a decorative animation is frozen by reduced motion). */
  readonly count: number;
  readonly loop: boolean;
  readonly essential: boolean;
  /** Sound events indexed by frame. */
  readonly eventsByFrame: readonly (readonly AnimEvent[])[];
}

/** anim → posture → [normal, reduced]. Nested maps: a lookup allocates nothing (it runs for every agent every step). */
const trackCache = new Map<AnimId, Map<Posture, [TrackInfo | undefined, TrackInfo | undefined]>>();

/** Timing of an animation for a posture and motion setting (cached; same for every direction). */
export function trackInfo(anim: AnimId, posture: Posture, reduced: boolean): TrackInfo {
  let byPosture = trackCache.get(anim);
  if (!byPosture) {
    byPosture = new Map();
    trackCache.set(anim, byPosture);
  }
  let pair = byPosture.get(posture);
  if (!pair) {
    pair = [undefined, undefined];
    byPosture.set(posture, pair);
  }
  const slot = reduced ? 1 : 0;
  const hit = pair[slot];
  if (hit) return hit;
  const info = frameInfo(anim, 'SE', 0, { posture, reducedMotion: reduced });
  const eventsByFrame: AnimEvent[][] = Array.from({ length: info.frameCount }, () => []);
  for (const ev of info.events) eventsByFrame[ev.frame]?.push(ev);
  const track: TrackInfo = {
    anim,
    posture: info.posture,
    reduced,
    fps: info.fps,
    count: info.frameCount,
    loop: info.loop,
    essential: info.essential,
    eventsByFrame,
  };
  pair[slot] = track;
  return track;
}

/** Does the animation exist in this posture (think/error/paused/wave have both)? */
export function hasPosture(anim: AnimId, posture: Posture): boolean {
  return trackInfo(anim, posture, false).posture === posture;
}

/** Duration of one full cycle of the normal (not reduced) track, in ms. */
export function cycleMs(anim: AnimId, posture: Posture): number {
  const t = trackInfo(anim, posture, false);
  return (t.count / t.fps) * 1000;
}

/** Direction of a path segment: +x = SE, +y = SW, −y = NE, −x = NW. Zero segment keeps `fallback`. */
export function dirOf(dx: number, dy: number, fallback: Dir): Dir {
  if (Math.abs(dx) >= Math.abs(dy)) {
    if (dx > 0) return 'SE';
    if (dx < 0) return 'NW';
    return fallback;
  }
  return dy > 0 ? 'SW' : 'NE';
}

/**
 * Plays one animation at a time on simulated time. A new animation (or posture) restarts at frame 0; frame-0 events
 * fire on the first advance. Changing only the reduced-motion setting keeps the elapsed time without re-firing
 * events.
 */
export class AnimPlayer {
  track: TrackInfo;
  /** Frame index inside the track (what the renderer draws). */
  frame = 0;
  /** Non-looping animation reached its end (handover). */
  done = false;
  private elapsed = 0;
  private emitted = -1;

  constructor(anim: AnimId, posture: Posture, reduced: boolean) {
    this.track = trackInfo(anim, posture, reduced);
  }

  get anim(): AnimId {
    return this.track.anim;
  }

  get posture(): Posture {
    return this.track.posture;
  }

  /** Elapsed time in the current animation (ms). */
  get time(): number {
    return this.elapsed;
  }

  /** Switches animation. Restarts when the animation or posture changes, or when `restart` is true. */
  play(anim: AnimId, posture: Posture, reduced: boolean, restart = false): void {
    const next = trackInfo(anim, posture, reduced);
    if (next === this.track && !restart) return;
    const same = next.anim === this.track.anim && next.posture === this.track.posture;
    this.track = next;
    if (same && !restart) {
      // Only the reduced-motion version changed: keep the time, do not re-fire passed events.
      this.emitted = this.rawFrame();
      this.resolve();
      return;
    }
    this.elapsed = 0;
    this.emitted = -1;
    this.frame = 0;
    this.done = false;
  }

  /** Advances by `dtMs` and appends the sound events of every frame entered to `out`. */
  advance(dtMs: number, out: AnimEvent[]): void {
    if (dtMs > 0) this.elapsed += dtMs;
    const raw = this.rawFrame();
    const t = this.track;
    const last = t.loop ? raw : Math.min(raw, t.count - 1);
    // A huge step (tab in the background) fires at most one cycle of events.
    if (last - this.emitted > t.count) this.emitted = last - t.count;
    for (let r = this.emitted + 1; r <= last; r++) {
      const evs = t.eventsByFrame[r % t.count];
      if (evs) for (const ev of evs) out.push(ev);
    }
    if (last > this.emitted) this.emitted = last;
    this.resolve();
  }

  private rawFrame(): number {
    return Math.floor((this.elapsed * this.track.fps) / 1000 + 1e-9);
  }

  private resolve(): void {
    const t = this.track;
    const raw = this.rawFrame();
    if (t.loop) {
      this.frame = raw % t.count;
      this.done = false;
    } else {
      this.frame = Math.min(raw, t.count - 1);
      this.done = raw >= t.count;
    }
  }
}
