// Places of the office (team seats, visitor seats, waiting points) and their allocation (API.md §2.2, ux §8).
//
// - Team agent with instance 1 → its own seat (`layout.seats[name]`; the TechLead role falls back to
//   `seats.techlead`). If that seat is taken (another live instance with instance 1), it is treated as a visitor.
// - Visitor or instance ≥ 2 → first free visitor seat (array order), else first free waiting point, else null
//   (counted in `visitorsOverflow`, not drawn).
// - Releasing a place does not move anybody (the waiting ones stay where they are: simple and predictable).

import { recipeData, type Dir, type LayoutFile, type Role } from '@escritorio/brand-assets/pixel';

export type PlaceKind = 'seat' | 'visitor-seat' | 'wait';

/** Zone of the visitors' area (islands use their area id; the TechLead room is "techlead"). */
export const VISITORS_ZONE = 'visitors';
export const TECHLEAD_ZONE = 'techlead';

export interface Place {
  readonly key: string;
  readonly kind: PlaceKind;
  readonly x: number;
  readonly y: number;
  readonly dir: Dir;
  /** Seated animations here (seats); waiting points are standing places. */
  readonly seated: boolean;
  /** CRT object id of the desk (team seats only). */
  readonly crt: string | null;
  /** Desk object id (team seats only). */
  readonly desk: string | null;
  /** Island area id, "techlead" or "visitors": groups balloons (thought rule) and lamps. */
  readonly zone: string;
}

export interface PlaceRequest {
  readonly id: string;
  readonly name: string;
  readonly role: Role;
  readonly instance: number;
}

function islandZone(layout: LayoutFile, x: number, y: number): string | null {
  for (const [area, island] of Object.entries(layout.islands)) {
    if (x >= island.x && x < island.x + 4 && y >= island.y && y < island.y + 4) return area;
  }
  return null;
}

export class Places {
  readonly seats = new Map<string, Place>();
  readonly visitorSeats: readonly Place[];
  readonly waits: readonly Place[];
  private readonly owners = new Map<string, string>();

  constructor(layout: LayoutFile) {
    for (const [name, s] of Object.entries(layout.seats)) {
      const zone =
        name === TECHLEAD_ZONE
          ? TECHLEAD_ZONE
          : (islandZone(layout, s.x, s.y) ?? recipeData.agents[name]?.area ?? TECHLEAD_ZONE);
      this.seats.set(name, {
        key: `seat:${name}`,
        kind: 'seat',
        x: s.x,
        y: s.y,
        dir: s.dir,
        seated: true,
        crt: s.crt,
        desk: s.desk,
        zone,
      });
    }
    this.visitorSeats = layout.visitors.seats.map((s, i) => ({
      key: `visitor-seat:${String(i)}`,
      kind: 'visitor-seat' as const,
      x: s.x,
      y: s.y,
      dir: s.dir,
      seated: true,
      crt: null,
      desk: null,
      zone: VISITORS_ZONE,
    }));
    this.waits = layout.visitors.wait.map((s, i) => ({
      key: `wait:${String(i)}`,
      kind: 'wait' as const,
      x: s.x,
      y: s.y,
      dir: s.dir,
      seated: false,
      crt: null,
      desk: null,
      zone: VISITORS_ZONE,
    }));
  }

  /** Every place (team seats, then visitor seats, then waiting points). */
  all(): Place[] {
    return [...this.seats.values(), ...this.visitorSeats, ...this.waits];
  }

  /** The team seat an agent owns by name (instance 1), if the layout has one. */
  ownSeatOf(req: PlaceRequest): Place | null {
    if (req.role === 'visitor' || req.instance !== 1) return null;
    return (
      this.seats.get(req.name) ??
      (req.role === 'techlead' ? (this.seats.get(TECHLEAD_ZONE) ?? null) : null)
    );
  }

  ownerOf(place: Place): string | null {
    return this.owners.get(place.key) ?? null;
  }

  isFree(place: Place): boolean {
    return !this.owners.has(place.key);
  }

  /** Takes a specific place if it is free (or already owned by `id`). */
  take(place: Place, id: string): boolean {
    const owner = this.owners.get(place.key);
    if (owner !== undefined && owner !== id) return false;
    this.owners.set(place.key, id);
    return true;
  }

  /** Allocates a place by the rules above; null = no place left (overflow). */
  allocate(req: PlaceRequest): Place | null {
    const own = this.ownSeatOf(req);
    if (own && this.take(own, req.id)) return own;
    for (const p of this.visitorSeats) if (this.take(p, req.id)) return p;
    for (const p of this.waits) if (this.take(p, req.id)) return p;
    return null;
  }

  release(place: Place, id: string): void {
    if (this.owners.get(place.key) === id) this.owners.delete(place.key);
  }

  clear(): void {
    this.owners.clear();
  }
}

export interface LampZone {
  readonly id: string;
  readonly zone: string;
}

/**
 * Zone of every desk lamp: the zone of the seat whose desk carries it, else the zone of the nearest place
 * (Manhattan; ties by place order). The visitors' side-table lamp falls in "visitors".
 */
export function deskLampZones(layout: LayoutFile, places: Places): LampZone[] {
  const all = places.all();
  const out: LampZone[] = [];
  for (const o of layout.objects) {
    if (o.object !== 'desk-lamp') continue;
    let zone: string | null = null;
    if (o.parent !== undefined) {
      for (const p of places.seats.values()) if (p.desk === o.parent) zone = p.zone;
    }
    if (zone === null) {
      let best = Infinity;
      for (const p of all) {
        const d = Math.abs(p.x - o.x) + Math.abs(p.y - o.y);
        if (d < best) {
          best = d;
          zone = p.zone;
        }
      }
    }
    out.push({ id: o.id, zone: zone ?? TECHLEAD_ZONE });
  }
  return out;
}
