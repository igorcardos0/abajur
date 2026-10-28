'use client';

import { buildingData, composeBuilding } from '@escritorio/brand-assets/pixel';
import { useMemo } from 'react';
import { cn } from 'cn';

import { imageToPaths } from '@/components/agent/portrait-paths';
import { t } from '@/lib/i18n';

import { FACADE_COLUMNS, windowState, type FacadeWindowState } from './building-model';
import type { SessionItem } from '@/components/shell/use-overview';

// BuildingFacade (docs/design/ux/componentes.md section 4; predio.md sections 2 and 5): the pixel-art facade of the kit
// (`composeBuilding`), one window per session. Drawn as an inline SVG at a whole-pixel scale (crisp edges).
//  - slots: `floors * 6` entries, top floor first; `null` = a window with no session ("off").
//  - Windows are not keyboard targets (the cards are); clicking one calls `onWindowClick`, double click `onWindowOpen`;
//    hovering shows a tooltip (SVG <title>) built from app text only: "loja · Ativa · precisa de você".
//  - `needs-you` windows get a pulsing halo (a steady one with reduced motion: the pulse duration token is 0).
//  - role="img" with the summary as its name.
export interface BuildingFacadeProps {
  readonly slots: readonly (SessionItem | null)[];
  readonly floors: number;
  readonly overflow: number;
  readonly ariaLabel: string;
  /** Tooltip text of a window (project and status; never agent content). */
  readonly describe: (session: SessionItem) => string;
  readonly onWindowClick: (session: SessionItem) => void;
  readonly onWindowOpen: (session: SessionItem) => void;
  /** Dim every window (loading skeleton): all drawn as `off`. */
  readonly skeleton?: boolean;
  readonly className?: string;
}

const SCALE = 2;
const WINDOW_W = buildingData.window.states.off.rows[0]?.length ?? 14;
const WINDOW_H = buildingData.window.states.off.rows.length;

function BuildingFacade({
  slots,
  floors,
  overflow,
  ariaLabel,
  describe,
  onWindowClick,
  onWindowOpen,
  skeleton = false,
  className,
}: BuildingFacadeProps) {
  const states = useMemo<FacadeWindowState[]>(
    () => slots.map((slot) => (skeleton || !slot ? 'off' : windowState(slot))),
    [slots, skeleton],
  );
  const { paths, width, height } = useMemo(() => {
    const image = composeBuilding({ windows: states, columns: FACADE_COLUMNS, floors });
    return { paths: imageToPaths(image), width: image.width, height: image.height };
  }, [states, floors]);

  const top = buildingData.sign.height + buildingData.roof.height;

  return (
    <div className={cn('relative mx-auto w-fit', className)}>
      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox={`0 0 ${String(width)} ${String(height)}`}
        width={width * SCALE}
        height={height * SCALE}
        shapeRendering="crispEdges"
        focusable="false"
        className="max-w-full"
      >
        {paths.map((path) => (
          <path key={path.fill} fill={path.fill} d={path.d} />
        ))}
        {slots.map((slot, index) => {
          if (!slot) return null;
          const floor = Math.floor(index / FACADE_COLUMNS);
          const column = index % FACADE_COLUMNS;
          const x = column * buildingData.module.width + buildingData.window.x;
          const y = top + floor * buildingData.module.height + buildingData.window.y;
          const needsYou = states[index] === 'needs-you';
          return (
            <g key={slot.sessionId} data-window={states[index]} aria-hidden="true">
              {needsYou ? (
                <rect
                  x={x - 1}
                  y={y - 1}
                  width={WINDOW_W + 2}
                  height={WINDOW_H + 2}
                  className="animate-needs-you-pulse fill-none stroke-status-needs-you-base"
                  strokeWidth={1}
                />
              ) : null}
              <rect
                x={x}
                y={y}
                width={WINDOW_W}
                height={WINDOW_H}
                className="cursor-pointer fill-transparent"
                onClick={() => {
                  onWindowClick(slot);
                }}
                onDoubleClick={() => {
                  onWindowOpen(slot);
                }}
              >
                <title>{describe(slot)}</title>
              </rect>
            </g>
          );
        })}
      </svg>
      {overflow > 0 ? (
        <span className="absolute right-2 bottom-2 rounded-chip bg-chip-neutral-bg px-1.5 text-caption text-chip-neutral-text">
          {t('predio.facade.more-floors', { n: overflow })}
        </span>
      ) : null}
    </div>
  );
}

export { BuildingFacade };
