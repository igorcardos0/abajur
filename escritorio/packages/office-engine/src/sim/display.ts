// Display rules of the scene UI (ux/escritorio.md §6, §7; API.md §6): balloons (one per agent, minimum and
// maximum duration, max visible, thought rule, priority), badges, rings, the needs-you halo and "Zzz".
// Screen collisions and edge clipping of balloons are the renderer's job.

import {
  balloonData,
  LIMITS,
  NEEDS_YOU_PULSE,
  sceneUiData,
  statusIconData,
  type StatusId,
} from '@escritorio/brand-assets/pixel';
import { durationMs, numberValue, reducedMotion as reducedTokens } from '@escritorio/design-tokens';

import type { BalloonKind, SceneBalloon } from '../api.ts';

export const BALLOON_MIN_MS = durationMs['speech-balloon.min-ms'];
export const BALLOON_MAX_MS = durationMs['speech-balloon.max-ms'];
export const BALLOON_MAX_VISIBLE = numberValue['speech-balloon.max-visible'];
export const BALLOON_MAX_CHARS = Math.min(
  numberValue['speech-balloon.max-chars'],
  LIMITS.balloonMaxChars,
);
export const PULSE_PERIOD_MS: number = durationMs['motion.duration.pulse'];
/** Same values as the kit's NEEDS_YOU_PULSE (checked in the tests). */
export const KIT_PULSE = NEEDS_YOU_PULSE;
export const PULSE_MIN = numberValue['motion.pulse.opacity-min'];
export const PULSE_MIN_REDUCED = reducedTokens.numberValue['motion.pulse.opacity-min'];

const DOTS_FPS = balloonData.thinkingDots.fps;
const DOTS_FRAMES = balloonData.thinkingDots.frames.length;
const NEEDS_YOU_ICON = statusIconData.icons['needs-you'];
const NEEDS_YOU_FPS = NEEDS_YOU_ICON.fps ?? 1.25;
const NEEDS_YOU_FRAMES = NEEDS_YOU_ICON.frames.length;
const ZZZ_FPS = sceneUiData.zzz.fps;
const ZZZ_FRAMES = sceneUiData.zzz.frames.length;

/** Priority tiers (higher = more important): needs-you > error > selected > hover > delivery > most recent. */
export const TIER = {
  recent: 1,
  delivery: 2,
  hover: 3,
  selected: 4,
  error: 5,
  needsYou: 6,
} as const;

/** "…" safety net: text longer than 28 characters (code points) keeps 27 and ends with an ellipsis. */
export function truncateText(text: string, max = BALLOON_MAX_CHARS): string {
  if (text.length <= max) return text;
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, max - 1).join('')}…`;
}

export function balloonKey(b: SceneBalloon): string {
  return b.key ?? `${b.kind}\u0000${b.text ?? ''}\u0000${b.status ?? ''}`;
}

/**
 * The balloon of one agent: a new key waits for the current one to complete the minimum duration; when several
 * arrive meanwhile only the latest stays pending (the middle ones are skipped). The same key with another text
 * only updates the text.
 */
export class BalloonTrack {
  key: string | null = null;
  kind: BalloonKind = 'speech';
  text: string | undefined = undefined;
  status: StatusId | undefined = undefined;
  /** Time (ms, scene clock) the current balloon appeared. */
  since = 0;
  private hasPending = false;
  private pending: SceneBalloon | null = null;
  private pendingKey: string | null = null;

  get shown(): boolean {
    return this.key !== null;
  }

  /** Applies the balloon of the latest state. `force` skips the minimum duration (instant updates). */
  set(b: SceneBalloon | null | undefined, now: number, force = false): void {
    const next = b ?? null;
    const key = next ? balloonKey(next) : null;
    if (key === this.key) {
      this.hasPending = false;
      this.pending = null;
      this.pendingKey = null;
      if (next) this.apply(next, null);
      return;
    }
    if (this.key === null || force || now - this.since >= BALLOON_MIN_MS) {
      this.show(next, key, now);
      return;
    }
    if (this.hasPending && key === this.pendingKey) {
      this.pending = next;
      return;
    }
    this.hasPending = true;
    this.pending = next;
    this.pendingKey = key;
  }

  /** Promotes the pending balloon once the current one completed the minimum duration. */
  tick(now: number): void {
    if (this.hasPending && now - this.since >= BALLOON_MIN_MS)
      this.show(this.pending, this.pendingKey, now);
  }

  clear(): void {
    this.key = null;
    this.text = undefined;
    this.status = undefined;
    this.hasPending = false;
    this.pending = null;
    this.pendingKey = null;
  }

  private show(b: SceneBalloon | null, key: string | null, now: number): void {
    this.hasPending = false;
    this.pending = null;
    this.pendingKey = null;
    if (!b || key === null) {
      this.clear();
      return;
    }
    this.apply(b, key);
    this.since = now;
  }

  private apply(b: SceneBalloon, key: string | null): void {
    if (key !== null) this.key = key;
    this.kind = b.kind;
    this.text = b.text === undefined ? undefined : truncateText(b.text);
    this.status = b.status;
  }
}

/** Per-agent input of the balloon resolver (reused between frames). */
export interface BalloonSlot {
  track: BalloonTrack;
  zone: string;
  selected: boolean;
  hovered: boolean;
  status: StatusId;
  delivering: boolean;
  order: number;
  /** Outputs. */
  visible: boolean;
  priority: number;
}

export function tierOf(s: BalloonSlot): number {
  if (s.status === 'needs-you') return TIER.needsYou;
  if (s.status === 'error') return TIER.error;
  if (s.selected) return TIER.selected;
  if (s.hovered) return TIER.hover;
  if (s.delivering || s.status === 'delivered') return TIER.delivery;
  return TIER.recent;
}

/** Text balloons stay past the maximum duration for the selected, hovered, needs-you and error agents. */
function keepsBalloon(s: BalloonSlot): boolean {
  return s.selected || s.hovered || s.status === 'needs-you' || s.status === 'error';
}

function byPriority(a: BalloonSlot, b: BalloonSlot): number {
  return b.priority - a.priority || a.order - b.order;
}

/**
 * Resolves which balloons are visible this frame (writes `visible` and `priority` of every slot).
 * - status balloons (icon only): always visible, not counted, never expire;
 * - text balloons (speech, thought): hidden after the maximum duration unless kept; at most `maxVisible`, by
 *   priority; a thought shows only on the selected/hovered agent or when no other text balloon is visible in its
 *   zone (island).
 */
export class BalloonResolver {
  private readonly text: BalloonSlot[] = [];
  private readonly zones = new Set<string>();
  private readonly maxVisible: number;

  constructor(maxVisible = BALLOON_MAX_VISIBLE) {
    this.maxVisible = maxVisible;
  }

  resolve(slots: readonly BalloonSlot[], now: number): void {
    const text = this.text;
    const zones = this.zones;
    text.length = 0;
    zones.clear();
    for (const s of slots) {
      s.visible = false;
      const t = s.track;
      if (!t.shown) continue;
      // Recency in [0, 1): newer balloons rank higher inside a tier.
      s.priority = tierOf(s) + Math.min(0.999999, Math.max(0, t.since) / (now + 1));
      if (t.kind === 'status') {
        s.visible = true;
        continue;
      }
      if (now - t.since >= BALLOON_MAX_MS && !keepsBalloon(s)) continue;
      text.push(s);
    }
    text.sort(byPriority);
    let count = 0;
    // Pass 1: speech balloons and the thoughts of the selected / hovered agents.
    for (const s of text) {
      if (count >= this.maxVisible) break;
      if (s.track.kind === 'thought' && !s.selected && !s.hovered) continue;
      s.visible = true;
      zones.add(s.zone);
      count++;
    }
    // Pass 2: other thoughts, one per zone without any visible text balloon.
    for (const s of text) {
      if (count >= this.maxVisible) break;
      if (s.visible || zones.has(s.zone)) continue;
      s.visible = true;
      zones.add(s.zone);
      count++;
    }
  }
}

/** Decoration frame of a balloon: needs-you icon (2 frames at 1.25 fps), thinking dots (3 at 3 fps). */
export function balloonFrame(
  kind: BalloonKind,
  status: StatusId | undefined,
  timeMs: number,
  reduced: boolean,
): number {
  if (status === 'needs-you') {
    if (reduced) return NEEDS_YOU_ICON.reducedFrame;
    return Math.floor((timeMs * NEEDS_YOU_FPS) / 1000) % NEEDS_YOU_FRAMES;
  }
  if (kind === 'thought' && !reduced) return Math.floor((timeMs * DOTS_FPS) / 1000) % DOTS_FRAMES;
  return 0;
}

/**
 * Badge: always at zoom ≥ 2; at 1× only for the selected, the hovered and who needs you. With the names hidden
 * (`showNames: false`, API 1.2.0), only the selected and the hovered one (pointer or `hover(id)`), at any zoom.
 */
export function badgeVisible(
  zoom: number,
  selected: boolean,
  hovered: boolean,
  status: StatusId,
  showNames = true,
): boolean {
  if (!showNames) return selected || hovered;
  return zoom >= 2 || selected || hovered || status === 'needs-you';
}

export function ringOf(selected: boolean, hovered: boolean): 'none' | 'hover' | 'selected' {
  if (selected) return 'selected';
  return hovered ? 'hover' : 'none';
}

/** needs-you halo alpha: 1 → 0.6 → 1 every 1.6 s (cosine), fixed with reduced motion; 0 = no halo. */
export function haloAlpha(status: StatusId, sinceMs: number, reduced: boolean): number {
  if (status !== 'needs-you') return 0;
  if (reduced) return PULSE_MIN_REDUCED;
  const phase =
    (((sinceMs % PULSE_PERIOD_MS) + PULSE_PERIOD_MS) % PULSE_PERIOD_MS) / PULSE_PERIOD_MS;
  return PULSE_MIN + (1 - PULSE_MIN) * (0.5 + 0.5 * Math.cos(2 * Math.PI * phase));
}

/** "Zzz" frame (frames and fps of the kit's `sceneUiData.zzz`; 0 with reduced motion) or null when not sleeping. */
export function zzzFrame(sleeping: boolean, timeMs: number, reduced: boolean): number | null {
  if (!sleeping) return null;
  if (reduced) return 0;
  return Math.floor((timeMs * ZZZ_FPS) / 1000) % ZZZ_FRAMES;
}
