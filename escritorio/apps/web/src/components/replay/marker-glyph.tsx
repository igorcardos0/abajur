import type { ReactNode } from 'react';
import { cn } from 'cn';

import type { MarkerKind } from '@/lib/scene/types';

// The six marker shapes of the replay (docs/design/ux/replay.md section 4): shape AND colour tell the type apart, never
// colour alone. Decorative: the label is on the button or the legend row that holds the glyph.
const SHAPE: Record<MarkerKind, ReactNode> = {
  spawn: <path d="M6 1 11 11H1z" />,
  delivered: <rect x="1.5" y="1.5" width="9" height="9" />,
  error: <path d="M6 0.5 11.5 6 6 11.5 0.5 6z" />,
  permission: <circle cx="6" cy="6" r="5" />,
  'user-action': <path d="m6 0.5 1.6 3.6 3.9.4-2.9 2.6.8 3.8L6 9 2.6 11l.8-3.8L.5 4.5l3.9-.4z" />,
  wave: <rect x="5" y="0" width="2" height="12" />,
};

const COLOR: Record<MarkerKind, string> = {
  spawn: 'text-timeline-marker-spawn',
  delivered: 'text-timeline-marker-delivered',
  error: 'text-timeline-marker-error',
  permission: 'text-timeline-marker-permission',
  'user-action': 'text-timeline-marker-user-action',
  wave: 'text-timeline-marker-wave',
};

export function MarkerGlyph({
  kind,
  className,
}: {
  readonly kind: MarkerKind;
  readonly className?: string;
}) {
  return (
    <svg
      viewBox="0 0 12 12"
      aria-hidden="true"
      focusable="false"
      data-marker={kind}
      className={cn('size-timeline-marker-size fill-current', COLOR[kind], className)}
    >
      {SHAPE[kind]}
    </svg>
  );
}
