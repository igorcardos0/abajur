// Pure rules of the replay timeline (docs/design/ux/replay.md sections 3-5): marker kinds, grouping below 6 px, the zoom
// window of the track, tick labels, stepping between markers and the keyboard actions. No React, no DOM.
import type { MessageKey } from '@/lib/i18n';
import type { MarkerKind, TimelineMarker } from '@/lib/scene/types';

export const MARKER_KINDS: readonly MarkerKind[] = [
  'spawn',
  'delivered',
  'error',
  'permission',
  'user-action',
  'wave',
];

export const MARKER_LABEL: Record<MarkerKind, MessageKey> = {
  spawn: 'replay.markers.spawn',
  delivered: 'replay.markers.delivered',
  error: 'replay.markers.error',
  permission: 'replay.markers.permission',
  'user-action': 'replay.markers.user-action',
  wave: 'replay.markers.wave',
};

/** Markers closer than this on the track (CSS px) are grouped under a number. */
export const GROUP_GAP_PX = 6;

/** The part of the run shown on the track (ms from the first event). */
export interface TrackView {
  readonly startMs: number;
  readonly endMs: number;
}

export interface MarkerGroup {
  readonly id: string;
  readonly atMs: number;
  /** Position of the last marker of the group. */
  readonly endMs: number;
  /** Position inside the visible window, 0..1. */
  readonly ratio: number;
  readonly head: TimelineMarker;
  readonly items: readonly TimelineMarker[];
}

export function fullView(durationMs: number): TrackView {
  return { startMs: 0, endMs: Math.max(1, durationMs) };
}

/** Markers of the enabled kinds inside the window, grouped when closer than `GROUP_GAP_PX`. */
export function groupMarkers(
  markers: readonly TimelineMarker[],
  enabled: ReadonlySet<MarkerKind>,
  view: TrackView,
  widthPx: number,
): MarkerGroup[] {
  const span = Math.max(1, view.endMs - view.startMs);
  const width = Math.max(1, widthPx);
  const visible = markers
    .filter((m) => enabled.has(m.kind) && m.atMs >= view.startMs && m.atMs <= view.endMs)
    .sort((a, b) => a.atMs - b.atMs);
  const groups: { first: number; head: TimelineMarker; items: TimelineMarker[] }[] = [];
  for (const marker of visible) {
    const px = ((marker.atMs - view.startMs) / span) * width;
    const last = groups[groups.length - 1];
    if (last && px - last.first < GROUP_GAP_PX) last.items.push(marker);
    else groups.push({ first: px, head: marker, items: [marker] });
  }
  return groups.map((group) => ({
    id: group.items.map((m) => m.id).join('+'),
    atMs: group.head.atMs,
    endMs: group.items.reduce((max, m) => Math.max(max, m.atMs), group.head.atMs),
    ratio: group.first / width,
    head: group.head,
    items: group.items,
  }));
}

/** Zooms the window around an anchor (ratio 0..1 inside it). `factor` < 1 zooms in. Never leaves [0, duration]. */
export function zoomView(
  view: TrackView,
  durationMs: number,
  factor: number,
  anchorRatio: number,
): TrackView {
  const span = view.endMs - view.startMs;
  const minSpan = Math.min(durationMs, Math.max(5_000, durationMs / 200));
  const nextSpan = Math.min(durationMs, Math.max(minSpan, span * factor));
  const anchorMs = view.startMs + span * anchorRatio;
  let start = anchorMs - nextSpan * anchorRatio;
  start = Math.max(0, Math.min(durationMs - nextSpan, start));
  return { startMs: start, endMs: start + nextSpan };
}

/** A window around [fromMs, toMs] with some padding (zooming into a group of markers). Never smaller than the minimum span. */
export function viewAround(durationMs: number, fromMs: number, toMs: number): TrackView {
  const minSpan = Math.min(durationMs, Math.max(5_000, durationMs / 200));
  const pad = Math.max(1_000, (toMs - fromMs) * 0.5);
  const span = Math.min(durationMs, Math.max(minSpan, toMs - fromMs + 2 * pad));
  const middle = (fromMs + toMs) / 2;
  const start = Math.max(0, Math.min(durationMs - span, middle - span / 2));
  return { startMs: start, endMs: start + span };
}

/** Keeps the playhead inside the window while playing: pages the window when it leaves it. */
export function followPlayhead(view: TrackView, positionMs: number, durationMs: number): TrackView {
  if (positionMs >= view.startMs && positionMs <= view.endMs) return view;
  const span = view.endMs - view.startMs;
  const start = Math.max(0, Math.min(durationMs - span, positionMs - span * 0.1));
  return { startMs: start, endMs: start + span };
}

export interface Tick {
  readonly ms: number;
  readonly ratio: number;
  /** Seconds are shown when the step is under one minute. */
  readonly withSeconds: boolean;
}

const LAST_STEP_MS = 24 * 3_600_000;
const STEPS_MS = [
  10_000,
  30_000,
  60_000,
  5 * 60_000,
  10 * 60_000,
  15 * 60_000,
  30 * 60_000,
  3_600_000,
  2 * 3_600_000,
  6 * 3_600_000,
  24 * 3_600_000,
];

/** Tick marks spaced at least `minGapPx` apart, at round offsets from the start of the run. */
export function ticks(view: TrackView, widthPx: number, minGapPx = 90): Tick[] {
  const span = Math.max(1, view.endMs - view.startMs);
  const perPx = span / Math.max(1, widthPx);
  const step = STEPS_MS.find((s) => s / perPx >= minGapPx) ?? LAST_STEP_MS;
  const out: Tick[] = [];
  for (let ms = Math.ceil(view.startMs / step) * step; ms <= view.endMs; ms += step) {
    out.push({ ms, ratio: (ms - view.startMs) / span, withSeconds: step < 60_000 });
  }
  return out;
}

/** The marker to jump to with `[` (last one before the playhead). `toleranceMs` avoids sticking to the current one. */
export function markerBefore(
  markers: readonly TimelineMarker[],
  enabled: ReadonlySet<MarkerKind>,
  positionMs: number,
  toleranceMs = 400,
): TimelineMarker | null {
  let found: TimelineMarker | null = null;
  for (const marker of markers) {
    if (!enabled.has(marker.kind) || marker.atMs >= positionMs - toleranceMs) continue;
    if (found === null || marker.atMs >= found.atMs) found = marker;
  }
  return found;
}

/** The marker to jump to with `]` (first one after the playhead). */
export function markerAfter(
  markers: readonly TimelineMarker[],
  enabled: ReadonlySet<MarkerKind>,
  positionMs: number,
  toleranceMs = 400,
): TimelineMarker | null {
  let found: TimelineMarker | null = null;
  for (const marker of markers) {
    if (!enabled.has(marker.kind) || marker.atMs <= positionMs + toleranceMs) continue;
    if (found === null || marker.atMs < found.atMs) found = marker;
  }
  return found;
}

export const SPEEDS = [0.5, 1, 2, 4, 8, 16] as const;

/** Next/previous speed in the list, clamped at both ends. */
export function stepSpeed(current: number, direction: 1 | -1): number {
  const index = SPEEDS.findIndex((s) => s >= current);
  const at = index === -1 ? SPEEDS.length - 1 : index;
  const next = Math.min(SPEEDS.length - 1, Math.max(0, at + direction));
  return SPEEDS[next] ?? 1;
}

export type ReplayAction =
  | { readonly type: 'toggle' }
  | { readonly type: 'seek-by'; readonly deltaMs: number }
  | { readonly type: 'seek-to'; readonly positionMs: number }
  | { readonly type: 'marker'; readonly direction: 1 | -1 }
  | { readonly type: 'speed'; readonly direction: 1 | -1 };

/**
 * The replay keys (README section 6; replay.md section 5). `Space` play/pause, `←`/`→` +-5 s (`Shift` 30 s), `PageUp`/
 * `PageDown` +-1 min, `[` `]` markers, `,` `.` speed, `Home`/`End`. Returns `null` for any other key.
 */
export function replayAction(key: string, shift: boolean, durationMs: number): ReplayAction | null {
  switch (key) {
    case ' ':
      return { type: 'toggle' };
    case 'ArrowLeft':
      return { type: 'seek-by', deltaMs: shift ? -30_000 : -5_000 };
    case 'ArrowRight':
      return { type: 'seek-by', deltaMs: shift ? 30_000 : 5_000 };
    case 'PageDown':
      return { type: 'seek-by', deltaMs: -60_000 };
    case 'PageUp':
      return { type: 'seek-by', deltaMs: 60_000 };
    case 'Home':
      return { type: 'seek-to', positionMs: 0 };
    case 'End':
      return { type: 'seek-to', positionMs: durationMs };
    case '[':
      return { type: 'marker', direction: -1 };
    case ']':
      return { type: 'marker', direction: 1 };
    case ',':
      return { type: 'speed', direction: -1 };
    case '.':
      return { type: 'speed', direction: 1 };
    default:
      return null;
  }
}

export function clampPosition(positionMs: number, durationMs: number): number {
  return Math.min(Math.max(0, positionMs), Math.max(0, durationMs));
}
