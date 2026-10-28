// Layout of the placeholder scene: a 2:1 isometric grid with one island per area and one marker per present agent. Pure
// (no DOM): the drawing, the hit test and the keyboard order all read the same `PlacedAgent[]`. It is a stand-in for the
// real engine (packages/office-engine), not a simulation: no pathfinding, no animation of movement.
import { AGENT_AREAS, type AgentArea } from '@escritorio/contracts';

import type { AgentView } from '@/lib/scene/types';

/** Logical size of one tile (2:1). */
export const TILE_W = 32;
export const TILE_H = 16;

const ISLAND = 5;
const COLS = 3;
/** Rows of islands: 3 for the areas (9 of them) + 1 for the visitors. */
const ISLAND_ROWS = 4;

/** Seats inside an island (col, row), in the order the catalog fills them. */
const SEATS: readonly (readonly [number, number])[] = [
  [1, 1],
  [3, 1],
  [1, 3],
  [3, 3],
  [2, 2],
  [0, 2],
  [4, 2],
  [2, 0],
];

export interface PlacedAgent {
  readonly key: string;
  readonly label: string;
  readonly area: AgentArea | null;
  readonly status: AgentView['status'];
  readonly needsYou: boolean;
  /** World position of the marker (logical px, origin at the top corner of the grid). */
  readonly x: number;
  readonly y: number;
}

export interface Layout {
  readonly agents: readonly PlacedAgent[];
  /** Size of the whole grid in logical px. */
  readonly width: number;
  readonly height: number;
  /** Offset that moves the grid's left corner to x = 0. */
  readonly originX: number;
}

function project(col: number, row: number): { x: number; y: number } {
  return { x: ((col - row) * TILE_W) / 2, y: ((col + row) * TILE_H) / 2 };
}

/** Where an island starts, in tile coordinates. */
export function islandOrigin(index: number): { col: number; row: number } {
  return { col: (index % COLS) * ISLAND, row: Math.floor(index / COLS) * ISLAND };
}

export const GRID_COLS = COLS * ISLAND;
export const GRID_ROWS = ISLAND_ROWS * ISLAND;

export function layoutAgents(agents: readonly AgentView[]): Layout {
  const used = new Map<number, number>();
  const placed: PlacedAgent[] = [];
  let visitorSlot = 0;
  for (const agent of agents) {
    if (!agent.present) continue;
    let col: number;
    let row: number;
    const areaIndex = agent.area === null ? -1 : AGENT_AREAS.indexOf(agent.area);
    if (areaIndex >= 0 && (agent.instance ?? 1) === 1) {
      const slot = used.get(areaIndex) ?? 0;
      used.set(areaIndex, slot + 1);
      const seat = SEATS[slot % SEATS.length] ?? SEATS[0] ?? [1, 1];
      const origin = islandOrigin(areaIndex);
      col = origin.col + seat[0];
      row = origin.row + seat[1];
    } else {
      // Visitors and second instances: the bottom strip.
      const origin = islandOrigin(COLS * (ISLAND_ROWS - 1));
      col = origin.col + (visitorSlot % GRID_COLS);
      row = origin.row + Math.floor(visitorSlot / GRID_COLS) * 2 + 1;
      visitorSlot += 1;
    }
    const { x, y } = project(col, row);
    placed.push({
      key: agent.key,
      label:
        agent.instance !== undefined && agent.instance > 1
          ? `${agent.label} ·${String(agent.instance)}`
          : agent.label,
      area: agent.area,
      status: agent.status,
      needsYou: agent.needsYou !== null,
      x,
      y,
    });
  }
  const originX = (GRID_ROWS * TILE_W) / 2;
  return {
    agents: placed,
    width: ((GRID_COLS + GRID_ROWS) * TILE_W) / 2,
    height: ((GRID_COLS + GRID_ROWS) * TILE_H) / 2 + TILE_H,
    originX,
  };
}

export interface View {
  /** Integer zoom (physical px per logical px). */
  readonly zoom: number;
  /** Where the grid's top corner lands on the canvas (physical px). */
  readonly offsetX: number;
  readonly offsetY: number;
}

/** Largest integer zoom (1-4) at which the whole grid fits, and the offset that centers it. */
export function fitView(layout: Layout, physicalWidth: number, physicalHeight: number): View {
  const fit = Math.floor(Math.min(physicalWidth / layout.width, physicalHeight / layout.height));
  const zoom = Math.min(4, Math.max(1, Number.isFinite(fit) ? fit : 1));
  return {
    zoom,
    offsetX: Math.round((physicalWidth - layout.width * zoom) / 2 + layout.originX * zoom),
    offsetY: Math.round((physicalHeight - layout.height * zoom) / 2),
  };
}

/** Screen position (physical px) of a placed agent. */
export function screenPosition(agent: PlacedAgent, view: View): { x: number; y: number } {
  return {
    x: Math.round(view.offsetX + agent.x * view.zoom),
    y: Math.round(view.offsetY + agent.y * view.zoom),
  };
}

/** Radius of a marker (physical px) and of its click target. */
export function markerRadius(view: View): number {
  return 7 * view.zoom;
}

/** The agent under a point (physical px), the nearest one when markers overlap. */
export function hitTest(layout: Layout, view: View, x: number, y: number): string | null {
  let best: { key: string; distance: number } | null = null;
  const reach = markerRadius(view) * 1.4;
  for (const agent of layout.agents) {
    const at = screenPosition(agent, view);
    const distance = Math.hypot(at.x - x, at.y - y);
    if (distance <= reach && (best === null || distance < best.distance))
      best = { key: agent.key, distance };
  }
  return best?.key ?? null;
}

/** Next (`+1`) or previous (`-1`) agent in the order of the list, wrapping around; `from = null` starts at an end. */
export function stepKey(layout: Layout, from: string | null, step: 1 | -1): string | null {
  const keys = layout.agents.map((a) => a.key);
  if (keys.length === 0) return null;
  const at = from === null ? -1 : keys.indexOf(from);
  if (at < 0) return (step === 1 ? keys[0] : keys[keys.length - 1]) ?? null;
  return keys[(at + step + keys.length) % keys.length] ?? null;
}
