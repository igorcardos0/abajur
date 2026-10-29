// Choreography of the agents (ux/escritorio.md §5, API.md §2): arrival through the door, activity at the place,
// deliveries with a queue at the delivery point, staggered exits, celebrations and instant updates.
//
// Every agent is a small state machine:
//   stand ──decide──▶ walk(goal) ──arrive──▶ place | queue | handover | (door: leaves)
//   handover ──done──▶ stand ──decide──▶ walk(place | deliver | queue | door)
// `decide` picks the goal from the agent's wishes, in this order: the current/next delivery (only after it has
// arrived once), the exit (presence gone, its stagger slot reached, no delivery left), its place.
//
// Time: `time` is the scene clock (balloons); `animTime` freezes while the animations are paused (movement,
// animation frames, choreography timers, keystrokes, pulses).
//
// Asleep (API 1.2.0, `SceneAgent.asleep`): spawns at its place (no door, no `arrived`), plays `sleep` at a seated place
// (`idle` at a standing one), never celebrates, and walks (deliveries, the way back) like anybody else. A seated
// sleeper with nothing pending skips `decide` on every step (the cheap path of the 31 sleepers of a typical scene).

import type {
  AnimEvent,
  AnimId,
  Dir,
  LayoutFile,
  Role,
  StatusId,
} from '@escritorio/brand-assets/pixel';

import type { SceneAgent, SceneDelivery, SceneState, UpdateOptions } from '../api.ts';
import type { Random, SimEvent } from '../internal/contracts.ts';
import { AnimPlayer, cycleMs, dirOf, hasPosture } from './anim.ts';
import { createPathFinder, pathSteps, type Path, type PathFinder } from './astar.ts';
import { BalloonTrack } from './display.ts';
import { gridFromLayout, type Grid } from './grid.ts';
import { KeyBursts } from './keys.ts';
import { Places, VISITORS_ZONE, type Place } from './places.ts';

/** Walking speed (tiles per second). */
export const WALK_SPEED = 3;
/** The receiver reads the delivered report for this long. */
export const READ_MS = 1500;
/** Interval between agents leaving in the same update. */
export const EXIT_STAGGER_MS = 300;
/** With reduced motion, longer walks teleport. */
export const TELEPORT_STEPS = 12;
/** The door is open while somebody's feet are this close (tiles) to the door tile center. */
export const DOOR_RADIUS = 1;
/** Board: 3 lines × 12 characters (pixel-art.md §7). */
export const BOARD_LINES = 3;
export const BOARD_CHARS = 12;

/** Exit order of a batch: subs, leads, visitors, TechLead last. */
const EXIT_RANK: Readonly<Record<Role, number>> = { sub: 0, lead: 1, visitor: 2, techlead: 3 };
const REMOVED_ORDER = 1_000_000;
const EMPTY_PATH: Path = [];
const NO_EVENTS: readonly SimEvent[] = Object.freeze([]);

export type Phase = 'stand' | 'walk' | 'place' | 'queue' | 'handover' | 'overflow';
export type Goal = 'place' | 'deliver' | 'queue' | 'door';

interface DeliverPoint {
  readonly x: number;
  readonly y: number;
  readonly dir: Dir;
}

interface Job {
  readonly id: string;
  readonly toId: string;
  readonly point: DeliverPoint;
  readonly pointKey: string;
  readonly seq: number;
  claimed: boolean;
  delivered: boolean;
  queueX: number;
  queueY: number;
  queueKey: string | null;
}

export class Actor {
  readonly id: string;
  scene: SceneAgent;
  /** Index in the latest `state.agents` (REMOVED_ORDER + last index once removed from the array). */
  order: number;
  inArray = true;
  desiredPresent = true;
  /** Animation time from which it may start leaving (null = not leaving). */
  exitAt: number | null = null;
  place: Place | null = null;
  lastPlace: Place | null = null;
  phase: Phase = 'stand';
  goal: Goal = 'place';
  /** Feet position in tiles (tile center = i + 0.5). */
  x = 0;
  y = 0;
  dir: Dir;
  /** Last path node reached (tile coordinates; may be the outside tile). */
  prevX = 0;
  prevY = 0;
  path: Path = EMPTY_PATH;
  /** Index (in nodes) of the node being walked to. */
  pathIdx = 0;
  arrivedOnce = false;
  deliveries: SceneDelivery[] = [];
  job: Job | null = null;
  readUntil = -1;
  celebrateUntil = -1;
  restartAnim = false;
  lastStatus: StatusId | null = null;
  needsYouSince = 0;
  removed = false;
  readonly player: AnimPlayer;
  readonly keys = new KeyBursts();
  readonly balloon = new BalloonTrack();

  constructor(scene: SceneAgent, order: number, reduced: boolean) {
    this.id = scene.id;
    this.scene = scene;
    this.order = order;
    this.dir = 'SE';
    this.player = new AnimPlayer('idle', 'standing', reduced);
  }

  get instance(): number {
    return this.scene.instance ?? 1;
  }

  /** Drawn in the scene (inside the office or crossing the door). */
  get drawn(): boolean {
    return !this.removed && this.phase !== 'overflow';
  }

  /** API 1.2.0: asleep (not interactive, `sleep` at a seated place, no balloon/halo, CRT off). */
  get asleep(): boolean {
    return this.scene.asleep === true;
  }

  /** Zone of its place (island area, "techlead", "visitors"). */
  get zone(): string {
    return (this.place ?? this.lastPlace)?.zone ?? VISITORS_ZONE;
  }
}

export interface ChoreographyOptions {
  readonly layout: LayoutFile;
  readonly random: Random;
  readonly reducedMotion: boolean;
}

const tileKey = (x: number, y: number): string => `${String(x)},${String(y)}`;

/** Re-reads the flag after calls that may remove the actor (defeats stale narrowing). */
const isRemoved = (a: Actor): boolean => a.removed;

function truncateBoard(lines: readonly string[]): string[] {
  return lines.slice(0, BOARD_LINES).map((l) => {
    const chars = Array.from(l);
    return chars.length > BOARD_CHARS ? `${chars.slice(0, BOARD_CHARS - 1).join('')}…` : l;
  });
}

export class Choreography {
  readonly layout: LayoutFile;
  readonly grid: Grid;
  readonly finder: PathFinder;
  readonly places: Places;
  readonly actors = new Map<string, Actor>();
  /** Scene clock (ms since creation). */
  time = 0;
  /** Animation clock (frozen while paused). */
  animTime = 0;
  paused = false;
  reduced: boolean;
  ended = false;
  board: readonly string[] = [];
  /** Bumped whenever the drawn set or the focus order may have changed. */
  orderVersion = 0;

  private readonly random: Random;
  private events: SimEvent[] = [];
  private readonly seenDeliveries = new Set<string>();
  private readonly seenCues = new Set<string>();
  private readonly claims = new Map<string, string>();
  private readonly queueTiles = new Map<string, string>();
  private readonly blockedQueue = new Set<string>();
  private readonly seenScratch = new Set<string>();
  private readonly animEvents: AnimEvent[] = [];
  private readonly outsideX: number;
  private readonly outsideY: number;
  private readonly celebrateCycleMs = cycleMs('celebrate', 'standing');
  private jobSeq = 0;

  constructor(opts: ChoreographyOptions) {
    this.layout = opts.layout;
    this.random = opts.random;
    this.reduced = opts.reducedMotion;
    this.grid = gridFromLayout(opts.layout);
    this.finder = createPathFinder(this.grid);
    this.places = new Places(opts.layout);
    [this.outsideX, this.outsideY] = opts.layout.door.outside;
    // Tiles where nobody queues: delivery points, the door, waiting points.
    for (const d of Object.values(opts.layout.deliver)) this.blockedQueue.add(tileKey(d.x, d.y));
    for (const w of opts.layout.visitors.wait) this.blockedQueue.add(tileKey(w.x, w.y));
    this.blockedQueue.add(tileKey(opts.layout.door.x, opts.layout.door.y));
  }

  // -------------------------------------------------------------------------------------------------------
  // Public operations

  update(state: SceneState, opts?: UpdateOptions): void {
    const instant = opts?.instant === true;
    this.ended = state.ended === true;
    this.board = state.board ? truncateBoard(state.board.lines) : [];
    const seen = this.seenScratch;
    seen.clear();
    const newlyGone: Actor[] = [];

    for (let i = 0; i < state.agents.length; i++) {
      const sa = state.agents[i];
      if (!sa || seen.has(sa.id)) continue;
      seen.add(sa.id);
      let a = this.actors.get(sa.id);
      if (!a) {
        if (sa.presence === 'gone') continue;
        a = this.spawn(sa, i, instant);
      } else {
        a.scene = sa;
        a.order = i;
        a.inArray = true;
        if (sa.presence === 'present' && !a.desiredPresent) {
          a.desiredPresent = true;
          a.exitAt = null;
        } else if (sa.presence === 'gone' && a.desiredPresent) {
          newlyGone.push(a);
        }
      }
      if (a.lastStatus !== sa.status) {
        if (!instant)
          this.emit({ type: 'status', agentId: a.id, from: a.lastStatus, to: sa.status });
        if (sa.status === 'needs-you') a.needsYouSince = this.animTime;
        a.lastStatus = sa.status;
      }
      const d = sa.delivery;
      if (d && !this.seenDeliveries.has(d.id)) {
        this.seenDeliveries.add(d.id);
        if (!instant && a.phase !== 'overflow') a.deliveries.push(d);
      }
      a.balloon.set(sa.balloon, this.time, instant);
    }

    for (const a of this.actors.values()) {
      if (seen.has(a.id)) continue;
      if (a.inArray) {
        a.inArray = false;
        a.order = REMOVED_ORDER + a.order;
      }
      if (a.desiredPresent) newlyGone.push(a);
    }

    newlyGone.sort(
      (p, q) => EXIT_RANK[p.scene.role] - EXIT_RANK[q.scene.role] || p.order - q.order,
    );
    for (let k = 0; k < newlyGone.length; k++) {
      const a = newlyGone[k];
      if (!a) continue;
      a.desiredPresent = false;
      a.exitAt = this.animTime + k * EXIT_STAGGER_MS;
    }

    if (instant) {
      this.snapAll();
    } else {
      for (const a of this.actors.values()) {
        this.decide(a);
        this.refreshAnim(a);
      }
    }

    for (const cue of state.cues ?? []) {
      if (this.seenCues.has(cue.id)) continue;
      this.seenCues.add(cue.id);
      if (instant) continue;
      for (const a of this.actors.values()) {
        // Sleepers do not join celebrations (API 1.2.0).
        if (!a.desiredPresent || a.phase !== 'place' || a.removed || a.asleep) continue;
        a.celebrateUntil = this.animTime + cue.cycles * this.celebrateCycleMs;
        a.restartAnim = true;
        this.refreshAnim(a);
      }
    }
    this.orderVersion++;
  }

  step(dtMs: number): readonly SimEvent[] {
    const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
    this.time += dt;
    const adt = this.paused ? 0 : dt;
    this.animTime += adt;
    for (const a of this.actors.values()) {
      if (a.removed) continue;
      a.balloon.tick(this.time);
      if (a.phase === 'overflow') {
        this.decide(a);
        continue;
      }
      if (adt > 0 && a.phase === 'walk') this.move(a, adt);
      if (isRemoved(a)) continue;
      if (a.phase === 'place' || a.phase === 'queue' || a.phase === 'stand') {
        // A seated sleeper with no delivery and no exit pending has nothing to decide: skip it (cheap sleepers).
        if (!(a.phase === 'place' && a.asleep && this.idleAtPlace(a))) this.decide(a);
      }
      if (isRemoved(a)) continue;
      this.refreshAnim(a);
      if (adt <= 0) continue;
      const evs = this.animEvents;
      evs.length = 0;
      a.player.advance(adt, evs);
      for (const ev of evs) this.onAnimEvent(a, ev);
      if (a.phase === 'handover' && a.player.done) {
        this.finishHandover(a);
        if (isRemoved(a)) continue;
      }
      if (a.phase === 'place' && a.player.anim === 'type' && a.player.posture === 'seated') {
        const keys = a.keys.advance(adt, this.random);
        for (let k = 0; k < keys; k++)
          this.emit({ type: 'keypress', agentId: a.id, x: a.x, y: a.y });
      } else {
        a.keys.reset();
      }
    }
    if (this.events.length === 0) return NO_EVENTS;
    const out = this.events;
    this.events = [];
    return out;
  }

  setReducedMotion(reduced: boolean): void {
    if (reduced === this.reduced) return;
    this.reduced = reduced;
    for (const a of this.actors.values()) this.refreshAnim(a);
  }

  /** Is somebody within DOOR_RADIUS of the door tile center? */
  doorOpen(): boolean {
    const cx = this.layout.door.x + 0.5;
    const cy = this.layout.door.y + 0.5;
    for (const a of this.actors.values()) {
      if (!a.drawn) continue;
      if (Math.hypot(a.x - cx, a.y - cy) <= DOOR_RADIUS + 1e-9) return true;
    }
    return false;
  }

  /** 0–1 fade while crossing between the outside tile and the door. */
  alphaOf(a: Actor): number {
    const ox = this.outsideX + 0.5;
    const oy = this.outsideY + 0.5;
    const span = Math.hypot(this.layout.door.x + 0.5 - ox, this.layout.door.y + 0.5 - oy) || 1;
    return Math.min(1, Math.hypot(a.x - ox, a.y - oy) / span);
  }

  /** Visitors present beyond the seats and waiting points. */
  overflowCount(): number {
    let n = 0;
    for (const a of this.actors.values()) if (!a.removed && a.phase === 'overflow') n++;
    return n;
  }

  // -------------------------------------------------------------------------------------------------------
  // Arrival, decisions, movement

  private emit(ev: SimEvent): void {
    this.events.push(ev);
  }

  private spawn(sa: SceneAgent, order: number, instant: boolean): Actor {
    const a = new Actor(sa, order, this.reduced);
    this.actors.set(a.id, a);
    const place = this.places.allocate({
      id: a.id,
      name: sa.name,
      role: sa.role,
      instance: a.instance,
    });
    if (!place) {
      a.phase = 'overflow';
      a.arrivedOnce = true;
      return a;
    }
    a.place = place;
    a.lastPlace = place;
    // An asleep agent is already at its desk: no walk through the door, no `arrived` (API 1.2.0).
    if (instant || sa.asleep === true) {
      this.positionAt(a, place.x, place.y);
      a.phase = 'place';
      a.dir = place.dir;
      a.arrivedOnce = true;
    } else {
      this.positionAt(a, this.outsideX, this.outsideY);
      a.dir = this.layout.door.dir;
      a.phase = 'stand';
    }
    return a;
  }

  /** Nothing pending: no job, no queued delivery, not leaving. `decide` would return without doing anything. */
  private idleAtPlace(a: Actor): boolean {
    return a.job === null && a.deliveries.length === 0 && a.desiredPresent;
  }

  private positionAt(a: Actor, tx: number, ty: number): void {
    a.x = tx + 0.5;
    a.y = ty + 0.5;
    a.prevX = tx;
    a.prevY = ty;
    a.path = EMPTY_PATH;
    a.pathIdx = 0;
  }

  private exitReady(a: Actor): boolean {
    return (
      !a.desiredPresent &&
      a.exitAt !== null &&
      this.animTime >= a.exitAt &&
      a.deliveries.length === 0
    );
  }

  private decide(a: Actor): void {
    if (a.removed) return;
    if (a.phase === 'overflow') {
      if (this.exitReady(a)) this.remove(a, false);
      return;
    }
    if (a.phase === 'handover') return;
    if (!a.job && a.arrivedOnce) this.startJobs(a);
    const job = a.job;
    if (job) {
      if (job.claimed) {
        if (!(a.phase === 'walk' && a.goal === 'deliver'))
          this.walkTo(a, job.point.x, job.point.y, 'deliver');
      } else if (!(a.phase === 'queue' || (a.phase === 'walk' && a.goal === 'queue'))) {
        this.walkTo(a, job.queueX, job.queueY, 'queue');
      }
      return;
    }
    if (this.exitReady(a)) {
      if (a.phase === 'walk' && a.goal === 'door') return;
      if (a.place) {
        this.places.release(a.place, a.id);
        a.place = null;
      }
      this.walkTo(a, this.outsideX, this.outsideY, 'door');
      return;
    }
    if (a.phase === 'place' || (a.phase === 'walk' && a.goal === 'place')) return;
    if (!a.place) {
      const last = a.lastPlace;
      const place =
        last && this.places.take(last, a.id)
          ? last
          : this.places.allocate({
              id: a.id,
              name: a.scene.name,
              role: a.scene.role,
              instance: a.instance,
            });
      if (!place) {
        // No place left on the way back: it joins the "+N" counter.
        a.phase = 'overflow';
        a.path = EMPTY_PATH;
        this.orderVersion++;
        return;
      }
      a.place = place;
      a.lastPlace = place;
    }
    this.walkTo(a, a.place.x, a.place.y, 'place');
  }

  private startJobs(a: Actor): void {
    while (!a.job && a.deliveries.length > 0) {
      const d = a.deliveries.shift();
      if (!d) break;
      const point = this.deliverPointFor(d.toId);
      if (!point) {
        // No delivery point at all in this layout: hand over in place.
        this.emit({
          type: 'delivered',
          agentId: a.id,
          toId: d.toId,
          deliveryId: d.id,
          x: a.x,
          y: a.y,
        });
        this.startRead(d.toId);
        continue;
      }
      const job: Job = {
        id: d.id,
        toId: d.toId,
        point,
        pointKey: tileKey(point.x, point.y),
        seq: this.jobSeq++,
        claimed: false,
        delivered: false,
        queueX: point.x,
        queueY: point.y,
        queueKey: null,
      };
      if (!this.claims.has(job.pointKey)) {
        this.claims.set(job.pointKey, a.id);
        job.claimed = true;
      } else {
        const [qx, qy] = this.queueTileFor(point);
        job.queueX = qx;
        job.queueY = qy;
        job.queueKey = tileKey(qx, qy);
        this.queueTiles.set(job.queueKey, a.id);
      }
      a.job = job;
    }
  }

  /** Delivery point of the receiver: its lead name / "techlead"; absent receiver or no point → TechLead's. */
  private deliverPointFor(toId: string): DeliverPoint | null {
    const deliver = this.layout.deliver;
    const r = this.actors.get(toId);
    if (r && !r.removed && r.desiredPresent) {
      const key = r.scene.role === 'techlead' ? 'techlead' : r.scene.name;
      const p = deliver[key];
      if (p) return p;
    }
    return deliver.techlead ?? null;
  }

  /** Nearest free passable tile to a delivery point (BFS, fixed neighbor order). */
  private queueTileFor(point: DeliverPoint): [number, number] {
    const g = this.grid;
    const visited = new Uint8Array(g.width * g.height);
    const queue: number[] = [point.x, point.y];
    visited[point.y * g.width + point.x] = 1;
    for (let head = 0; head < queue.length; head += 2) {
      const x = queue[head] ?? 0;
      const y = queue[head + 1] ?? 0;
      const key = tileKey(x, y);
      if (head > 0 && !this.blockedQueue.has(key) && !this.queueTiles.has(key)) return [x, y];
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (!g.passable(nx, ny)) continue;
        const ni = ny * g.width + nx;
        if (visited[ni] === 1) continue;
        visited[ni] = 1;
        queue.push(nx, ny);
      }
    }
    return [point.x, point.y];
  }

  private startRead(toId: string): void {
    const r = this.actors.get(toId);
    if (r && !r.removed && r.desiredPresent) r.readUntil = this.animTime + READ_MS;
  }

  private onAnimEvent(a: Actor, ev: AnimEvent): void {
    if (ev.event === 'footstep') {
      if (a.phase === 'walk')
        this.emit({ type: 'footstep', agentId: a.id, foot: ev.foot ?? 'right', x: a.x, y: a.y });
      return;
    }
    if (ev.event === 'deliver' && a.phase === 'handover') {
      const job = a.job;
      if (!job || job.delivered) return;
      job.delivered = true;
      this.emit({
        type: 'delivered',
        agentId: a.id,
        toId: job.toId,
        deliveryId: job.id,
        x: a.x,
        y: a.y,
      });
      this.startRead(job.toId);
    }
    // keypress frames are replaced by the burst generator; pageturn has no sound.
  }

  private finishHandover(a: Actor): void {
    const job = a.job;
    a.job = null;
    a.phase = 'stand';
    if (job) {
      if (!job.delivered) {
        this.emit({
          type: 'delivered',
          agentId: a.id,
          toId: job.toId,
          deliveryId: job.id,
          x: a.x,
          y: a.y,
        });
        this.startRead(job.toId);
      }
      this.releaseJob(a, job);
    }
    this.decide(a);
    this.refreshAnim(a);
  }

  /** Frees the delivery point / queue tile of a job and hands the point to the next in line (FIFO). */
  private releaseJob(a: Actor, job: Job): void {
    if (job.queueKey !== null && this.queueTiles.get(job.queueKey) === a.id)
      this.queueTiles.delete(job.queueKey);
    job.queueKey = null;
    if (!job.claimed || this.claims.get(job.pointKey) !== a.id) return;
    this.claims.delete(job.pointKey);
    let next: Actor | null = null;
    for (const o of this.actors.values()) {
      const oj = o.job;
      if (o.removed || !oj || oj.claimed || oj.pointKey !== job.pointKey) continue;
      if (!next?.job || oj.seq < next.job.seq) next = o;
    }
    const nj = next?.job;
    if (!next || !nj) return;
    this.claims.set(nj.pointKey, next.id);
    nj.claimed = true;
    if (nj.queueKey !== null && this.queueTiles.get(nj.queueKey) === next.id)
      this.queueTiles.delete(nj.queueKey);
    nj.queueKey = null;
    this.decide(next);
    this.refreshAnim(next);
  }

  private remove(a: Actor, emitLeft: boolean): void {
    if (a.removed) return;
    if (a.job) this.releaseJob(a, a.job);
    a.job = null;
    if (a.place) this.places.release(a.place, a.id);
    a.place = null;
    a.removed = true;
    this.actors.delete(a.id);
    this.orderVersion++;
    if (emitLeft) this.emit({ type: 'left', agentId: a.id });
  }

  /** Instant update: gone agents vanish, the others are put at their places without animating. */
  private snapAll(): void {
    for (const a of [...this.actors.values()]) {
      if (!a.desiredPresent) {
        a.deliveries = [];
        this.remove(a, false);
        continue;
      }
      if (a.job) this.releaseJob(a, a.job);
      a.job = null;
      a.deliveries = [];
      a.exitAt = null;
      a.readUntil = -1;
      a.celebrateUntil = -1;
      if (a.phase === 'overflow') continue;
      if (!a.place) {
        const last = a.lastPlace;
        const place =
          last && this.places.take(last, a.id)
            ? last
            : this.places.allocate({
                id: a.id,
                name: a.scene.name,
                role: a.scene.role,
                instance: a.instance,
              });
        if (!place) {
          a.phase = 'overflow';
          a.path = EMPTY_PATH;
          continue;
        }
        a.place = place;
        a.lastPlace = place;
      }
      this.positionAt(a, a.place.x, a.place.y);
      a.phase = 'place';
      a.goal = 'place';
      a.dir = a.place.dir;
      a.arrivedOnce = true;
      a.restartAnim = true;
      this.refreshAnim(a);
    }
  }

  /** Route from a node to a tile, crossing the door when either end is the outside tile. */
  private routeFromNode(nx: number, ny: number, tx: number, ty: number): Path | null {
    const ox = this.outsideX;
    const oy = this.outsideY;
    const door = this.layout.door;
    const fromOut = nx === ox && ny === oy;
    const toOut = tx === ox && ty === oy;
    if (fromOut && toOut) return [nx, ny];
    if (fromOut) {
      const r = this.finder.find(door.x, door.y, tx, ty);
      return r ? [ox, oy, ...r] : null;
    }
    if (toOut) {
      const r = this.finder.find(nx, ny, door.x, door.y);
      return r ? [...r, ox, oy] : null;
    }
    return this.finder.find(nx, ny, tx, ty);
  }

  /**
   * Route from the current position. Between two nodes, it compares going on (via the next node) with turning
   * around (via the last node) and takes the shorter (ties: going on).
   */
  private routeFrom(a: Actor, tx: number, ty: number): { path: Path; cost: number } | null {
    const px = a.prevX;
    const py = a.prevY;
    const dPrev = Math.abs(a.x - (px + 0.5)) + Math.abs(a.y - (py + 0.5));
    const viaPrev = this.routeFromNode(px, py, tx, ty);
    const costPrev = viaPrev ? dPrev + pathSteps(viaPrev) : Infinity;
    if (a.phase !== 'walk' || dPrev < 1e-6)
      return viaPrev ? { path: viaPrev, cost: costPrev } : null;
    const bx = a.path[2 * a.pathIdx];
    const by = a.path[2 * a.pathIdx + 1];
    if (bx === undefined || by === undefined)
      return viaPrev ? { path: viaPrev, cost: costPrev } : null;
    const viaNext = this.routeFromNode(bx, by, tx, ty);
    const costNext = viaNext
      ? Math.abs(a.x - (bx + 0.5)) + Math.abs(a.y - (by + 0.5)) + pathSteps(viaNext)
      : Infinity;
    if (viaNext && costNext <= costPrev) return { path: viaNext, cost: costNext };
    return viaPrev ? { path: viaPrev, cost: costPrev } : null;
  }

  private walkTo(a: Actor, tx: number, ty: number, goal: Goal): void {
    const route = this.routeFrom(a, tx, ty);
    if (a.phase === 'place') a.celebrateUntil = -1;
    a.goal = goal;
    if (!route || (this.reduced && route.cost > TELEPORT_STEPS)) {
      this.positionAt(a, tx, ty);
      this.arrive(a);
      return;
    }
    a.phase = 'walk';
    a.path = route.path;
    a.pathIdx = 0;
    this.faceNext(a);
    this.refreshAnim(a);
    if (route.cost < 1e-9) {
      this.positionAt(a, tx, ty);
      this.arrive(a);
    }
  }

  private faceNext(a: Actor): void {
    const p = a.path;
    for (let i = a.pathIdx; 2 * i + 1 < p.length; i++) {
      const dx = (p[2 * i] ?? 0) + 0.5 - a.x;
      const dy = (p[2 * i + 1] ?? 0) + 0.5 - a.y;
      if (Math.abs(dx) + Math.abs(dy) > 1e-9) {
        a.dir = dirOf(dx, dy, a.dir);
        return;
      }
    }
  }

  private move(a: Actor, dt: number): void {
    let budget = (WALK_SPEED * dt) / 1000;
    const p = a.path;
    const nodes = p.length / 2;
    while (budget > 0 && a.pathIdx < nodes) {
      const nx = p[2 * a.pathIdx] ?? 0;
      const ny = p[2 * a.pathIdx + 1] ?? 0;
      const dx = nx + 0.5 - a.x;
      const dy = ny + 0.5 - a.y;
      const d = Math.abs(dx) + Math.abs(dy);
      if (d <= budget + 1e-9) {
        a.x = nx + 0.5;
        a.y = ny + 0.5;
        a.prevX = nx;
        a.prevY = ny;
        a.pathIdx++;
        budget -= d;
        this.faceNext(a);
      } else {
        a.x += (dx / d) * budget;
        a.y += (dy / d) * budget;
        a.dir = dirOf(dx, dy, a.dir);
        budget = 0;
      }
    }
    if (a.pathIdx >= nodes) this.arrive(a);
  }

  private arrive(a: Actor): void {
    a.path = EMPTY_PATH;
    a.pathIdx = 0;
    switch (a.goal) {
      case 'door':
        this.remove(a, true);
        return;
      case 'place': {
        a.phase = 'place';
        if (a.place) a.dir = a.place.dir;
        if (!a.arrivedOnce) {
          a.arrivedOnce = true;
          this.emit({ type: 'arrived', agentId: a.id });
        }
        break;
      }
      case 'deliver': {
        a.phase = 'handover';
        if (a.job) a.dir = a.job.point.dir;
        a.player.play('handover', 'standing', this.reduced, true);
        return;
      }
      case 'queue': {
        a.phase = 'queue';
        const job = a.job;
        if (job) a.dir = dirOf(job.point.x - job.queueX, job.point.y - job.queueY, a.dir);
        break;
      }
    }
    this.decide(a);
    this.refreshAnim(a);
  }

  // -------------------------------------------------------------------------------------------------------
  // Animation choice

  /** Picks the animation for the current phase (restarts only when it changes, or on `restartAnim`). */
  refreshAnim(a: Actor): void {
    if (a.removed || a.phase === 'overflow') return;
    const restart = a.restartAnim;
    a.restartAnim = false;
    switch (a.phase) {
      case 'walk':
        a.player.play(
          a.goal === 'deliver' || a.goal === 'queue' ? 'carry' : 'walk',
          'standing',
          this.reduced,
          restart,
        );
        return;
      case 'handover':
        a.player.play('handover', 'standing', this.reduced, restart);
        return;
      case 'stand':
      case 'queue':
        a.player.play('idle', 'standing', this.reduced, restart);
        return;
      case 'place': {
        // Precedence at the place: own celebration (awake only) > reading a delivery received > asleep > activity.
        const seated = a.place?.seated ?? false;
        const asleep = a.asleep;
        let anim: AnimId;
        if (!asleep && this.animTime < a.celebrateUntil) anim = 'celebrate';
        else if (this.animTime < a.readUntil) anim = 'read';
        else if (asleep) anim = seated ? 'sleep' : 'idle';
        else anim = a.scene.activity;
        if (!seated && !hasPosture(anim, 'standing')) anim = 'idle';
        a.player.play(anim, seated ? 'seated' : 'standing', this.reduced, restart);
        return;
      }
    }
  }
}
