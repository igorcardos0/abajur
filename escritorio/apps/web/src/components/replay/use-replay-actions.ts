'use client';

import { useCallback } from 'react';

import type { MarkerKind, SceneClock, TimelineMarker } from '@/lib/scene/types';

import {
  clampPosition,
  markerAfter,
  markerBefore,
  stepSpeed,
  type ReplayAction,
} from './marker-model';

/** One place that turns replay actions (keys, buttons) into clock calls; markers go through `onJump` (seek + select + announce). */
export function useReplayActions(
  clock: SceneClock,
  enabled: ReadonlySet<MarkerKind>,
  onJump: (marker: TimelineMarker) => void,
): (action: ReplayAction) => void {
  const { playing, positionMs, durationMs, speed, markers, play, pause, seek, setSpeed } = clock;
  return useCallback(
    (action) => {
      switch (action.type) {
        case 'toggle':
          if (playing) pause();
          else play();
          break;
        case 'seek-by':
          seek(clampPosition(positionMs + action.deltaMs, durationMs));
          break;
        case 'seek-to':
          seek(clampPosition(action.positionMs, durationMs));
          break;
        case 'marker': {
          const target =
            action.direction > 0
              ? markerAfter(markers, enabled, positionMs)
              : markerBefore(markers, enabled, positionMs);
          if (target) onJump(target);
          break;
        }
        case 'speed':
          setSpeed(stepSpeed(speed, action.direction));
          break;
      }
    },
    [playing, positionMs, durationMs, speed, markers, enabled, play, pause, seek, setSpeed, onJump],
  );
}
