'use client';

import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { formatClock, formatClockSeconds, formatElapsed } from '@/lib/format';
import { tp } from '@/lib/format/pending-texts';
import { t } from '@/lib/i18n';
import type { MarkerKind, SceneClock, TimelineMarker } from '@/lib/scene/types';

import { MarkerGlyph } from './marker-glyph';
import {
  fullView,
  followPlayhead,
  groupMarkers,
  replayAction,
  ticks,
  viewAround,
  zoomView,
  type MarkerGroup,
  type TrackView,
} from './marker-model';
import type { ReplayAction } from './marker-model';

// Timeline of the replay (docs/design/ux/replay.md sections 3-5, acessibilidade.md section 9; component `Timeline`).
//  - The track is a `slider` (seconds, `aria-valuetext` with the time of day and elapsed/total): click or drag to seek
//    (the scene updates at most every 100 ms while dragging, exact on release); arrows +-5 s (Shift 30 s), PageUp/Down
//    1 min, Home/End, Space, `[` `]` markers, `,` `.` speed.
//  - Markers sit above the track, never over the played part (progress fill is the bottom edge). Each type has its own
//    shape and colour; markers closer than 6 px become a numbered group, and a click on a group zooms into it.
//  - `Ctrl`+wheel (or the zoom buttons) zooms the track; the window follows the playhead while playing.
//  - Markers are not tab stops (there can be hundreds): the keyboard reaches them with `[`/`]` and the "Marcadores" list.
//  - The part not loaded yet (`clock.loadedMs`) is hatched.
export interface TimelineProps {
  readonly clock: SceneClock;
  readonly enabledKinds: ReadonlySet<MarkerKind>;
  readonly onJump: (marker: TimelineMarker) => void;
  readonly onAction: (action: ReplayAction) => void;
  readonly className?: string;
}

const SEEK_THROTTLE_MS = 100;
const FALLBACK_WIDTH = 800;

function markerTitle(marker: TimelineMarker, startedAtMs: number): string {
  return `${formatClock(startedAtMs + marker.atMs)} · ${marker.label}`;
}

export function Timeline({ clock, enabledKinds, onJump, onAction, className }: TimelineProps) {
  const { durationMs, positionMs, startedAtMs, markers, loadedMs } = clock;
  const [view, setView] = useState<TrackView>(() => fullView(durationMs));
  const [width, setWidth] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const lastSeek = useRef(0);

  // Reset the window when the run changes length (loading more events) and it was showing everything.
  const lastDuration = useRef(durationMs);
  useEffect(() => {
    if (lastDuration.current === durationMs) return;
    setView((current) =>
      current.startMs === 0 && current.endMs >= lastDuration.current
        ? fullView(durationMs)
        : current,
    );
    lastDuration.current = durationMs;
  }, [durationMs]);

  useEffect(() => {
    const element = trackRef.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  // The window follows the playhead while playing (derived state, adjusted while rendering).
  const followed = clock.playing ? followPlayhead(view, positionMs, durationMs) : view;
  if (followed !== view) setView(followed);

  const effectiveWidth = width > 0 ? width : FALLBACK_WIDTH;
  const span = Math.max(1, view.endMs - view.startMs);
  const groups = useMemo(
    () => groupMarkers(markers, enabledKinds, view, effectiveWidth),
    [markers, enabledKinds, view, effectiveWidth],
  );
  const tickMarks = useMemo(() => ticks(view, effectiveWidth), [view, effectiveWidth]);
  const ratioOf = (ms: number) => Math.min(1, Math.max(0, (ms - view.startMs) / span));
  const playRatio = ratioOf(positionMs);
  const hatchFrom = loadedMs !== undefined && loadedMs < durationMs ? ratioOf(loadedMs) : null;

  const positionAt = useCallback(
    (clientX: number): number | null => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return null;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      return view.startMs + ratio * span;
    },
    [view.startMs, span],
  );

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const at = positionAt(event.clientX);
    if (at === null) return;
    dragging.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    lastSeek.current = Date.now();
    clock.seek(at);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const now = Date.now();
    if (now - lastSeek.current < SEEK_THROTTLE_MS) return;
    const at = positionAt(event.clientX);
    if (at === null) return;
    lastSeek.current = now;
    clock.seek(at);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    const at = positionAt(event.clientX);
    if (at !== null) clock.seek(at);
  };

  // Ctrl+wheel zooms around the cursor. Native listener: React's wheel handler is passive and cannot prevent the page zoom.
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  useEffect(() => {
    const element = trackRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const anchor =
        rect.width > 0 ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 0.5;
      setView(zoomView(viewRef.current, durationMs, event.deltaY < 0 ? 0.7 : 1 / 0.7, anchor));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
    };
  }, [durationMs]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const action = replayAction(event.key, event.shiftKey, durationMs);
    if (!action) return;
    event.preventDefault();
    onAction(action);
  };

  const zoomBy = (factor: number) => {
    setView((current) => zoomView(current, durationMs, factor, 0.5));
  };
  const zoomToGroup = (group: MarkerGroup) => {
    setView(viewAround(durationMs, group.atMs, group.endMs));
  };

  const valueText = `${formatClockSeconds(startedAtMs + positionMs)} · ${t('replay.time', {
    decorrido: formatElapsed(positionMs),
    total: formatElapsed(durationMs),
  })}`;

  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <div className="flex items-end gap-2">
        <div className="relative h-timeline-height min-w-0 flex-1">
          <div
            ref={trackRef}
            role="slider"
            tabIndex={0}
            aria-label={tp('replay.timeline.label')}
            aria-valuemin={0}
            aria-valuemax={Math.round(durationMs / 1000)}
            aria-valuenow={Math.round(positionMs / 1000)}
            aria-valuetext={valueText}
            onKeyDown={onKeyDown}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            className="absolute inset-0 cursor-pointer touch-none overflow-hidden rounded-control border border-timeline-track-border bg-timeline-track-bg"
          >
            {hatchFrom !== null ? (
              <div
                aria-hidden="true"
                data-loading-rest=""
                className="absolute inset-y-0 right-0 bg-[repeating-linear-gradient(135deg,var(--esc-color-chart-unavailable-hatch)_0_2px,transparent_2px_6px)] opacity-60"
                style={{ left: `${String(hatchFrom * 100)}%` }}
              />
            ) : null}
            <div
              aria-hidden="true"
              data-progress=""
              className="absolute bottom-0 left-0 h-0.5 bg-timeline-progress-fill"
              style={{ width: `${String(playRatio * 100)}%` }}
            />
            <div
              aria-hidden="true"
              data-playhead=""
              className="absolute inset-y-0 w-(--esc-timeline-playhead-width) -translate-x-1/2 bg-timeline-playhead"
              style={{ left: `${String(playRatio * 100)}%` }}
            />
          </div>
          <div
            data-markers=""
            className="pointer-events-none absolute inset-x-0 top-1 bottom-2 overflow-hidden"
          >
            {groups.map((group) => {
              const first = group.head;
              const single = group.items.length === 1;
              const title = single
                ? markerTitle(first, startedAtMs)
                : tp('replay.marker.group-label', {
                    n: group.items.length,
                    hora: formatClock(startedAtMs + group.atMs),
                  });
              return (
                <button
                  key={group.id}
                  type="button"
                  tabIndex={-1}
                  title={title}
                  aria-label={title}
                  data-marker-group={single ? undefined : group.items.length}
                  onClick={() => {
                    if (single) onJump(first);
                    else zoomToGroup(group);
                  }}
                  className="pointer-events-auto absolute top-0 flex h-timeline-marker-size min-w-timeline-marker-size -translate-x-1/2 items-center justify-center rounded-chip"
                  style={{ left: `${String(group.ratio * 100)}%` }}
                >
                  {single ? (
                    <MarkerGlyph kind={first.kind} />
                  ) : (
                    <span className="rounded-chip bg-chip-neutral-bg px-1 text-caption leading-none text-chip-neutral-text">
                      {group.items.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex shrink-0 items-center">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={tp('replay.timeline.zoom-in')}
            title={tp('replay.timeline.zoom-in')}
            onClick={() => {
              zoomBy(0.5);
            }}
          >
            <ZoomIn aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={tp('replay.timeline.zoom-out')}
            title={tp('replay.timeline.zoom-out')}
            onClick={() => {
              zoomBy(2);
            }}
          >
            <ZoomOut aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={tp('replay.timeline.zoom-reset')}
            title={tp('replay.timeline.zoom-reset')}
            onClick={() => {
              setView(fullView(durationMs));
            }}
          >
            <Maximize2 aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div aria-hidden="true" className="relative h-4 text-caption text-timeline-tick-label">
        {tickMarks.map((tick) => (
          <span
            key={tick.ms}
            className="absolute -translate-x-1/2 whitespace-nowrap"
            style={{ left: `${String(tick.ratio * 100)}%` }}
          >
            {tick.withSeconds
              ? formatClockSeconds(startedAtMs + tick.ms)
              : formatClock(startedAtMs + tick.ms)}
          </span>
        ))}
      </div>
    </div>
  );
}
