'use client';

import { useSyncExternalStore } from 'react';

// Width bands of the window (docs/design/ux/README.md section 3.1), computed on CSS px of the viewport: compact
// 1024-1279, standard 1280-1599, wide >= 1600. (Rem media queries do not follow the "interface size" preference,
// so the same px thresholds are used here as `breakpoint.standard` / `breakpoint.wide`.)
export type Band = 'compact' | 'standard' | 'wide';

export const STANDARD_MIN_PX = 1280;
export const WIDE_MIN_PX = 1600;

export function bandOf(width: number): Band {
  if (width >= WIDE_MIN_PX) return 'wide';
  if (width >= STANDARD_MIN_PX) return 'standard';
  return 'compact';
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('resize', listener);
  return () => {
    window.removeEventListener('resize', listener);
  };
}

function getSnapshot(): Band {
  return bandOf(window.innerWidth);
}

/** Static export prerenders at the standard band; the client corrects it right after hydration. */
function getServerSnapshot(): Band {
  return 'standard';
}

export function useBand(): Band {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
