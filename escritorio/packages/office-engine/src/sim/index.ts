// Pure simulation of the office (task O1-FE-01a.1): places, A*, choreography, animation state machine and display
// rules. Implements `Simulation` of ../internal/contracts.ts. No DOM, PixiJS, WebAudio, Date.now or Math.random:
// time only moves with `step(dt)` and every random choice comes from the injected `random`.

import { objectDef, type LayoutFile } from '@escritorio/brand-assets/pixel';

import type {
  ActorView,
  CreateSimulation,
  HoverSource,
  Project,
  SimBalloon,
  SimFrame,
  SimFrameOptions,
  Simulation,
} from '../internal/contracts.ts';
import { type Actor, Choreography } from './choreography.ts';
import {
  badgeVisible,
  balloonFrame,
  BalloonResolver,
  type BalloonSlot,
  haloAlpha,
  ringOf,
  zzzFrame,
} from './display.ts';
import { nearestToward, nextInOrder, type FocusPoint } from './focus.ts';
import {
  deskLampZones,
  TECHLEAD_ZONE,
  VISITORS_ZONE,
  type LampZone,
  type Place,
} from './places.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Reusable per-actor output objects (the frame may reuse objects between calls). */
interface ActorOut {
  view: Mutable<ActorView>;
  balloon: Mutable<SimBalloon>;
  slot: BalloonSlot;
}

interface CrtInfo {
  readonly fps: number;
  readonly frames: number;
}

function crtCodeTiming(): CrtInfo {
  try {
    const def = objectDef('crt');
    for (const face of Object.values(def.faces)) {
      const code = face.states.code;
      if (!code) continue;
      const main = Object.values(code.parts)[0];
      return { fps: code.fps ?? 4, frames: main?.frames.length ?? 4 };
    }
  } catch {
    // Custom kits without a CRT: fall back to the documented timing.
  }
  return { fps: 4, frames: 4 };
}

function floorLampIds(layout: LayoutFile): string[] {
  return layout.objects.filter((o) => o.object === 'floor-lamp').map((o) => o.id);
}

export const createSimulation: CreateSimulation = (opts) => {
  const choreo = new Choreography(opts);
  const { layout } = opts;
  const resolver = new BalloonResolver();
  const crtTiming = crtCodeTiming();
  const seatsWithCrt: Place[] = [...choreo.places.seats.values()].filter((p) => p.crt !== null);
  const lamps: readonly LampZone[] = deskLampZones(layout, choreo.places);
  const floorLamps = floorLampIds(layout);

  let selection: string | null = null;
  let hovered: string | null = null;
  let hoverSource: HoverSource = 'api';

  const outs = new Map<string, ActorOut>();
  const actorsOut: ActorView[] = [];
  const slots: BalloonSlot[] = [];
  /** Outputs of the drawn actors of this frame, parallel to `frameActors` (reused: no allocation per frame). */
  const frameOuts: ActorOut[] = [];
  const frameActors: Actor[] = [];
  const objectStates: Record<string, string> = {};
  const zonesPresent = new Set<string>();
  const frameOut: Mutable<SimFrame> = {
    time: 0,
    actors: actorsOut,
    objectStates,
    objectFrame: 0,
    board: [],
    visitorsOverflow: 0,
    ended: false,
  };

  // Focus order cache (drawn actors in the order of state.agents). `asleep` only changes in `update`, which bumps
  // the version, so the awake order is cached with it.
  let orderVersion = -1;
  /** Every drawn actor, in the order of state.agents. */
  let ordered: readonly Actor[] = [];
  /** Their ids (where a step from an asleep selection starts). */
  let allOrder: readonly string[] = [];
  /** The awake ones: the keyboard focus order (API 1.2.0). */
  let order: readonly string[] = [];
  const asleepIds = new Set<string>();
  const isAsleepId = (id: string): boolean => asleepIds.has(id);

  function refreshOrder(): void {
    if (orderVersion === choreo.orderVersion) return;
    orderVersion = choreo.orderVersion;
    ordered = [...choreo.actors.values()].filter((a) => a.drawn).sort((p, q) => p.order - q.order);
    allOrder = ordered.map((a) => a.id);
    asleepIds.clear();
    for (const a of ordered) if (a.asleep) asleepIds.add(a.id);
    order = allOrder.filter((id) => !asleepIds.has(id));
    if (selection !== null && !isDrawn(selection)) selection = null;
    if (hovered !== null && !isDrawn(hovered)) hovered = null;
    for (const id of outs.keys()) if (!choreo.actors.has(id)) outs.delete(id);
  }

  function isDrawn(id: string): boolean {
    return choreo.actors.get(id)?.drawn === true;
  }

  function outOf(a: Actor): ActorOut {
    let o = outs.get(a.id);
    if (!o) {
      const balloon: Mutable<SimBalloon> = {
        kind: 'speech',
        text: undefined,
        status: undefined,
        priority: 0,
        frame: 0,
        pinned: false,
      };
      o = {
        balloon,
        view: {
          id: a.id,
          name: a.scene.name,
          role: a.scene.role,
          area: a.scene.area,
          instance: a.instance,
          x: a.x,
          y: a.y,
          dir: a.dir,
          anim: a.player.anim,
          frame: 0,
          posture: a.player.posture,
          reducedMotion: choreo.reduced,
          badge: false,
          balloon: null,
          ring: 'none',
          halo: 0,
          zzz: null,
          alpha: 1,
          asleep: false,
        },
        slot: {
          track: a.balloon,
          zone: a.zone,
          selected: false,
          hovered: false,
          status: a.scene.status,
          delivering: false,
          order: a.order,
          visible: false,
          priority: 0,
        },
      };
      outs.set(a.id, o);
    }
    return o;
  }

  function fillObjectStates(): void {
    const reduced = choreo.reduced;
    zonesPresent.clear();
    for (const a of choreo.actors.values()) {
      if (a.removed || !a.desiredPresent) continue;
      zonesPresent.add(a.phase === 'overflow' ? VISITORS_ZONE : a.zone);
    }
    for (const seat of seatsWithCrt) {
      const crt = seat.crt;
      if (crt === null) continue;
      const ownerId = choreo.places.ownerOf(seat);
      const a = ownerId === null ? undefined : choreo.actors.get(ownerId);
      let state = 'off';
      // A sleeper's CRT is off (API 1.2.0), seated or away on a delivery.
      if (a?.arrivedOnce && a.desiredPresent && a.place === seat && !a.asleep) {
        if (a.scene.status === 'error') state = 'error';
        else if (a.scene.activity === 'sleep') state = 'off';
        else if (a.phase === 'place' && a.player.anim === 'type') state = 'code';
        else state = 'on';
      }
      objectStates[crt] = state;
    }
    for (const lamp of lamps) {
      let on: boolean;
      if (lamp.zone === TECHLEAD_ZONE || lamp.zone === VISITORS_ZONE)
        on = zonesPresent.has(lamp.zone);
      else on = zonesPresent.has(lamp.zone) && !choreo.ended;
      objectStates[lamp.id] = on ? 'on' : 'off';
    }
    for (const id of floorLamps) objectStates[id] = 'on';
    objectStates.door = choreo.doorOpen() ? 'open' : 'closed';
    frameOut.objectFrame =
      reduced || choreo.paused
        ? 0
        : Math.floor((choreo.animTime * crtTiming.fps) / 1000) % Math.max(1, crtTiming.frames);
  }

  const sim: Simulation = {
    update(state, updateOpts) {
      choreo.update(state, updateOpts);
      refreshOrder();
    },

    step(dtMs) {
      const events = choreo.step(dtMs);
      refreshOrder();
      return events;
    },

    frame(frameOpts: SimFrameOptions) {
      refreshOrder();
      const zoom = frameOpts.zoom;
      const showNames = frameOpts.showNames ?? true;
      const reduced = choreo.reduced;
      const now = choreo.time;
      const t = choreo.animTime;
      actorsOut.length = 0;
      slots.length = 0;
      frameOuts.length = 0;
      frameActors.length = 0;
      for (const a of ordered) {
        if (!a.drawn) continue;
        const o = outOf(a);
        const s = o.slot;
        s.zone = a.zone;
        s.selected = a.id === selection;
        s.hovered = a.id === hovered;
        s.status = a.scene.status;
        s.delivering = a.player.anim === 'carry' || a.player.anim === 'handover';
        s.order = a.order;
        frameOuts.push(o);
        frameActors.push(a);
        // Sleepers never show a balloon (API 1.2.0) and take no place in the max-visible budget.
        if (a.asleep) s.visible = false;
        else slots.push(s);
      }
      resolver.resolve(slots, now);
      for (let i = 0; i < frameActors.length; i++) {
        const a = frameActors[i];
        const o = frameOuts[i];
        if (!a || !o) continue;
        const v = o.view;
        const s = o.slot;
        const status = a.scene.status;
        const asleep = a.asleep;
        v.name = a.scene.name;
        v.role = a.scene.role;
        v.area = a.scene.area;
        v.instance = a.instance;
        v.x = a.x;
        v.y = a.y;
        v.dir = a.dir;
        v.anim = a.player.anim;
        v.frame = a.player.frame;
        v.posture = a.player.posture;
        v.reducedMotion = reduced;
        v.asleep = asleep;
        v.badge = badgeVisible(zoom, s.selected, s.hovered, status, showNames);
        // A sleeper under the pointer gets no hover ring (not interactive); a list-row hover still rings it.
        v.ring = ringOf(s.selected, s.hovered && !(asleep && hoverSource === 'pointer'));
        v.halo = asleep ? 0 : haloAlpha(status, t - a.needsYouSince, reduced);
        v.zzz = zzzFrame(a.phase === 'place' && a.player.anim === 'sleep', t, reduced);
        v.alpha = choreo.alphaOf(a);
        if (s.visible && !asleep) {
          const b = o.balloon;
          const track = a.balloon;
          b.kind = track.kind;
          b.text = track.text;
          b.status = track.status;
          b.priority = s.priority;
          b.frame = balloonFrame(track.kind, track.status, t, reduced);
          b.pinned = s.selected;
          v.balloon = b;
        } else {
          v.balloon = null;
        }
        actorsOut.push(v);
      }
      fillObjectStates();
      frameOut.time = now;
      frameOut.board = choreo.board;
      frameOut.visitorsOverflow = choreo.overflowCount();
      frameOut.ended = choreo.ended;
      return frameOut;
    },

    setReducedMotion(reduced) {
      choreo.setReducedMotion(reduced);
    },

    setAnimationsPaused(paused) {
      choreo.paused = paused;
    },

    select(agentId) {
      refreshOrder();
      selection = agentId !== null && isDrawn(agentId) ? agentId : null;
    },

    getSelection() {
      refreshOrder();
      return selection;
    },

    hover(agentId, source: HoverSource = 'api') {
      refreshOrder();
      hovered = agentId !== null && isDrawn(agentId) ? agentId : null;
      hoverSource = source;
    },

    getHover() {
      refreshOrder();
      return hovered;
    },

    focusOrder() {
      refreshOrder();
      return order;
    },

    nextInOrder(step) {
      refreshOrder();
      return nextInOrder(allOrder, selection, step, isAsleepId);
    },

    nearestToward(direction, project: Project) {
      refreshOrder();
      const origin = selection ?? order[0] ?? null;
      if (origin === null) return null;
      // Awake agents only; the origin stays in even when it is an asleep selection (set through the list).
      const points: FocusPoint[] = [];
      for (const a of ordered)
        if (!a.asleep || a.id === origin) points.push({ id: a.id, x: a.x, y: a.y });
      return nearestToward(points, origin, direction, project);
    },

    positionOf(agentId) {
      const a = choreo.actors.get(agentId);
      if (!a?.drawn) return null;
      return { x: a.x, y: a.y };
    },
  };
  return sim;
};
