import { layoutData } from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import type { SceneAgent } from '../api.ts';
import type { SimEvent, Simulation } from '../internal/contracts.ts';
import { createPathFinder, pathSteps } from './astar.ts';
import { gridFromLayout } from './grid.ts';
import {
  actor,
  newSim,
  run,
  runUntil,
  STEP_MS,
  stateOf,
  team,
  visitor,
  type TimedEvent,
} from './test-utils.ts';

const L = layoutData;
const finder = createPathFinder(gridFromLayout(L));

function ofType<T extends SimEvent['type']>(
  events: readonly TimedEvent[],
  type: T,
): (TimedEvent & { ev: Extract<SimEvent, { type: T }> })[] {
  return events.filter(
    (e): e is TimedEvent & { ev: Extract<SimEvent, { type: T }> } => e.ev.type === type,
  );
}

function seatCenter(name: string): { x: number; y: number } {
  const s = L.seats[name];
  if (!s) throw new Error(name);
  return { x: s.x + 0.5, y: s.y + 0.5 };
}

function pointCenter(p: { x: number; y: number }): { x: number; y: number } {
  return { x: p.x + 0.5, y: p.y + 0.5 };
}

/** Steps one frame at a time calling `each(t)` after every step. */
function loop(
  sim: Simulation,
  ms: number,
  each: (t: number, evs: readonly SimEvent[]) => void,
  from = 0,
): number {
  let t = from;
  const end = from + ms;
  while (t < end - 1e-9) {
    t += STEP_MS;
    each(t, sim.step(STEP_MS));
  }
  return t;
}

describe('arrival', () => {
  it('comes in through the door at 3 tiles/s, sits and emits status then arrived', () => {
    const sim = newSim();
    const fe = team('frontend-ui', {
      activity: 'type',
      status: 'working',
      balloon: { kind: 'speech', text: 'Editando page.tsx', status: 'working' },
    });
    sim.update(stateOf([fe]));
    const start = actor(sim, 'frontend-ui');
    expect(start).toMatchObject({
      x: L.door.outside[0] + 0.5,
      y: L.door.outside[1] + 0.5,
      anim: 'walk',
    });
    expect(start?.alpha).toBe(0);
    expect(start?.balloon?.text).toBe('Editando page.tsx'); // the balloon shows while walking
    expect(sim.frame({ zoom: 2 }).objectStates.door).toBe('open');

    const out: TimedEvent[] = [];
    const t = runUntil(sim, (evs) => evs.some((e) => e.type === 'arrived'), 30_000, out);
    expect(out[0]?.ev).toEqual({
      type: 'status',
      agentId: 'frontend-ui',
      from: null,
      to: 'working',
    });
    const seat = L.seats['frontend-ui'];
    if (!seat) throw new Error('seat');
    const toSeat = finder.find(L.door.x, L.door.y, seat.x, seat.y);
    const steps = 1 + (toSeat ? pathSteps(toSeat) : 0);
    expect(t).toBeGreaterThanOrEqual((steps / 3) * 1000 - STEP_MS);
    expect(t).toBeLessThanOrEqual((steps / 3) * 1000 + 2 * STEP_MS);
    expect(ofType(out, 'footstep').length).toBeGreaterThan(steps);

    const v = actor(sim, 'frontend-ui');
    expect(v).toMatchObject({
      ...seatCenter('frontend-ui'),
      dir: seat.dir,
      anim: 'type',
      posture: 'seated',
    });
    expect(v?.frame).toBe(0);
    expect(v?.alpha).toBe(1);
    expect(sim.frame({ zoom: 2 }).objectStates.door).toBe('closed');
  });

  it('types in bursts while seated with activity "type" (6–11 keys/s, pauses)', () => {
    const sim = newSim({ seed: 7 });
    sim.update(stateOf([team('frontend-ui', { activity: 'type', status: 'working' })]), {
      instant: true,
    });
    const out = run(sim, 10_000, { t: 0 });
    const keys = ofType(out, 'keypress');
    expect(keys.length).toBeGreaterThan(30);
    expect(keys.length).toBeLessThan(110);
    expect(keys[0]?.ev).toMatchObject(seatCenter('frontend-ui'));
    // There are pauses (≥ 250 ms) between bursts and keys are never faster than 11/s inside a burst.
    const gaps = keys.slice(1).map((k, i) => k.t - (keys[i]?.t ?? 0));
    expect(gaps.some((g) => g >= 250 - STEP_MS)).toBe(true);
    // Switching to another activity stops the keys.
    sim.update(stateOf([team('frontend-ui', { activity: 'think', status: 'thinking' })]));
    expect(ofType(run(sim, 3000, { t: 0 }), 'keypress')).toHaveLength(0);
  });

  it('teleports with reduced motion when the path is longer than 12 tiles', () => {
    const sim = newSim({ reducedMotion: true });
    sim.update(stateOf([team('techlead', { activity: 'sit', status: 'idle' })]));
    const evs = sim.step(STEP_MS);
    expect(evs.map((e) => e.type)).toEqual(['status', 'arrived']);
    expect(actor(sim, 'techlead')).toMatchObject({ ...seatCenter('techlead'), posture: 'seated' });

    // Short walk (door → visitor seat ≤ 12 tiles): walks with the 2-frame cycle.
    sim.update(stateOf([team('techlead', { activity: 'sit', status: 'idle' }), visitor('v1')]));
    sim.step(STEP_MS);
    const v = actor(sim, 'v1');
    expect(v?.anim).toBe('walk');
    const frames = new Set<number>();
    loop(sim, 1500, () => {
      const a = actor(sim, 'v1');
      if (a?.anim === 'walk') frames.add(a.frame);
    });
    expect([...frames].every((f) => f < 2)).toBe(true);
  });

  it('applies the activity only when seated; ignores status events in instant updates', () => {
    const sim = newSim();
    sim.update(stateOf([team('lead-qa', { activity: 'think', status: 'thinking' })]), {
      instant: true,
    });
    expect(sim.step(STEP_MS)).toEqual([]);
    sim.update(stateOf([team('lead-qa', { activity: 'type', status: 'working' })]));
    expect(sim.step(STEP_MS).filter((e) => e.type !== 'keypress')).toEqual([
      { type: 'status', agentId: 'lead-qa', from: 'thinking', to: 'working' },
    ]);
    expect(actor(sim, 'lead-qa')).toMatchObject({ anim: 'type', posture: 'seated' });
    sim.update(stateOf([team('lead-qa', { activity: 'idle', status: 'stopped' })]), {
      instant: true,
    });
    expect(sim.step(STEP_MS)).toEqual([]);
    // idle is standing (C13), wave is seated at a seat.
    expect(actor(sim, 'lead-qa')).toMatchObject({
      anim: 'idle',
      posture: 'standing',
      ...seatCenter('lead-qa'),
    });
    sim.update(stateOf([team('lead-qa', { activity: 'wave', status: 'needs-you' })]));
    expect(sim.step(STEP_MS)).toEqual([
      { type: 'status', agentId: 'lead-qa', from: 'stopped', to: 'needs-you' },
    ]);
    expect(actor(sim, 'lead-qa')).toMatchObject({ anim: 'wave', posture: 'seated' });
  });
});

describe('delivery', () => {
  const lead = team('lead-frontend', { activity: 'think' });
  const sub = team('frontend-ui', {
    parentId: 'lead-frontend',
    activity: 'type',
    status: 'working',
  });

  it('carries to the lead point, hands over once, the receiver reads 1.5 s and it returns', () => {
    const sim = newSim();
    sim.update(stateOf([lead, sub]), { instant: true });
    const withDelivery = stateOf([
      lead,
      {
        ...sub,
        activity: 'sit',
        status: 'delivered',
        delivery: { id: 'd1', toId: 'lead-frontend' },
      },
    ]);
    sim.update(withDelivery);
    sim.step(STEP_MS);
    expect(actor(sim, 'frontend-ui')?.anim).toBe('carry');

    const out: TimedEvent[] = [];
    let deliveredAt = -1;
    const leadAnims: { t: number; anim: string }[] = [];
    let sawHandover = false;
    loop(sim, 20_000, (t, evs) => {
      for (const ev of evs) out.push({ t, ev });
      if (Math.round(t / STEP_MS) % 30 === 0) sim.update(withDelivery); // repeated update: still one delivery
      if (deliveredAt < 0 && evs.some((e) => e.type === 'delivered')) deliveredAt = t;
      const l = actor(sim, 'lead-frontend');
      if (l) leadAnims.push({ t, anim: l.anim });
      if (actor(sim, 'frontend-ui')?.anim === 'handover') sawHandover = true;
    });
    const delivered = ofType(out, 'delivered');
    expect(delivered).toHaveLength(1);
    const point = L.deliver['lead-frontend'];
    if (!point) throw new Error('point');
    expect(delivered[0]?.ev).toEqual({
      type: 'delivered',
      agentId: 'frontend-ui',
      toId: 'lead-frontend',
      deliveryId: 'd1',
      ...pointCenter(point),
    });
    expect(sawHandover).toBe(true);
    const reading = leadAnims.filter((s) => s.anim === 'read');
    expect(reading.length).toBeGreaterThan(0);
    const readFrom = reading[0]?.t ?? 0;
    const readTo = reading[reading.length - 1]?.t ?? 0;
    expect(readFrom - deliveredAt).toBeLessThanOrEqual(STEP_MS + 1e-6);
    expect(readTo - readFrom).toBeGreaterThanOrEqual(1500 - 2 * STEP_MS);
    expect(readTo - readFrom).toBeLessThanOrEqual(1500 + STEP_MS);
    // Back at the seat with the activity of the state; no arrived (it never left).
    expect(actor(sim, 'frontend-ui')).toMatchObject({ ...seatCenter('frontend-ui'), anim: 'sit' });
    expect(actor(sim, 'lead-frontend')?.anim).toBe('think');
    expect(ofType(out, 'arrived')).toHaveLength(0);
  });

  it('a lead delivers to the TechLead; a missing receiver also goes to the TechLead point', () => {
    const sim = newSim();
    const tl = team('techlead', { activity: 'sit' });
    const ld = team('lead-mobile', { activity: 'sit', delivery: { id: 'x1', toId: 'techlead' } });
    const orphan = team('mobile-app', { activity: 'sit', delivery: { id: 'x2', toId: 'nobody' } });
    sim.update(stateOf([tl, team('lead-mobile'), team('mobile-app')]), { instant: true });
    sim.update(stateOf([tl, ld, orphan]));
    const out = run(sim, 40_000, { t: 0 });
    const delivered = ofType(out, 'delivered');
    expect(delivered.map((d) => d.ev.deliveryId).sort()).toEqual(['x1', 'x2']);
    const tlPoint = L.deliver.techlead;
    if (!tlPoint) throw new Error('techlead point');
    for (const d of delivered) expect({ x: d.ev.x, y: d.ev.y }).toEqual(pointCenter(tlPoint));
  });

  it('queues the second delivery to the same point on the nearest free tile', () => {
    const sim = newSim();
    // The far one is first in the array (claims the point); the near one queues and waits.
    const a = team('frontend-cro-analytics', { parentId: 'lead-frontend', activity: 'type' });
    const b = team('frontend-ui', { parentId: 'lead-frontend', activity: 'type' });
    sim.update(stateOf([lead, a, b]), { instant: true });
    sim.update(
      stateOf([
        lead,
        { ...a, delivery: { id: 'q1', toId: 'lead-frontend' } },
        { ...b, delivery: { id: 'q2', toId: 'lead-frontend' } },
      ]),
    );
    const point = L.deliver['lead-frontend'];
    if (!point) throw new Error('point');
    const out: TimedEvent[] = [];
    const seen: { second: { x: number; y: number; anim: string } | null } = { second: null };
    loop(sim, 30_000, (t, evs) => {
      for (const ev of evs) out.push({ t, ev });
      if (evs.some((e) => e.type === 'delivered') && seen.second === null) {
        const s = actor(sim, 'frontend-ui');
        if (s) seen.second = { x: s.x, y: s.y, anim: s.anim };
      }
    });
    const delivered = ofType(out, 'delivered');
    expect(delivered.map((d) => d.ev.agentId)).toEqual(['frontend-cro-analytics', 'frontend-ui']);
    const s = seen.second;
    expect(s).not.toBeNull();
    if (!s) return;
    expect(s.x === point.x + 0.5 && s.y === point.y + 0.5).toBe(false);
    // Waiting (idle, standing) on a tile next to the point.
    expect(s.anim).toBe('idle');
    expect(Math.abs(s.x - (point.x + 0.5)) + Math.abs(s.y - (point.y + 0.5))).toBeLessThanOrEqual(
      2,
    );
    // The second hands over after the first one's handover (1 s) ended.
    const [d1, d2] = delivered;
    expect((d2?.t ?? 0) - (d1?.t ?? 0)).toBeGreaterThanOrEqual(750);
    expect(delivered[1]?.ev).toMatchObject(pointCenter(point));
    expect(actor(sim, 'frontend-cro-analytics')).toMatchObject(
      seatCenter('frontend-cro-analytics'),
    );
    expect(actor(sim, 'frontend-ui')).toMatchObject(seatCenter('frontend-ui'));
  });
});

describe('exit', () => {
  it('leaves in order subs → leads → visitors → TechLead with 300 ms between them', () => {
    const sim = newSim();
    const agents: SceneAgent[] = [
      team('techlead', { activity: 'sit' }),
      visitor('v1', { activity: 'sit' }),
      team('lead-infra', { activity: 'sit' }),
      team('infra-iac-cloud', { activity: 'sit' }),
    ];
    sim.update(stateOf(agents), { instant: true });
    const initial = new Map(
      agents.map((a) => {
        const v = actor(sim, a.id);
        return [a.id, { x: v?.x ?? 0, y: v?.y ?? 0 }];
      }),
    );
    sim.update(stateOf(agents.map((a) => ({ ...a, presence: 'gone' as const }))));
    const moved = new Map<string, number>();
    const out: TimedEvent[] = [];
    loop(sim, 30_000, (t, evs) => {
      for (const ev of evs) out.push({ t, ev });
      for (const a of agents) {
        if (moved.has(a.id)) continue;
        const v = actor(sim, a.id);
        const i = initial.get(a.id);
        if (v?.x !== i?.x || v?.y !== i?.y) moved.set(a.id, t - STEP_MS);
      }
    });
    const order = [...moved.entries()].sort((p, q) => p[1] - q[1]);
    expect(order.map(([id]) => id)).toEqual(['infra-iac-cloud', 'lead-infra', 'v1', 'techlead']);
    for (let k = 1; k < order.length; k++) {
      const gap = (order[k]?.[1] ?? 0) - (order[k - 1]?.[1] ?? 0);
      expect(gap).toBeGreaterThanOrEqual(300 - STEP_MS - 1e-6);
      expect(gap).toBeLessThanOrEqual(300 + STEP_MS + 1e-6);
    }
    expect(
      ofType(out, 'left')
        .map((e) => e.ev.agentId)
        .sort(),
    ).toEqual(['infra-iac-cloud', 'lead-infra', 'techlead', 'v1'].sort());
    expect(sim.frame({ zoom: 2 }).actors).toHaveLength(0);
    expect(sim.focusOrder()).toEqual([]);
  });

  it('treats agents removed from the array as gone and finishes the delivery first', () => {
    const sim = newSim();
    const lead = team('lead-dados', { activity: 'sit' });
    const sub = team('dados-pipelines', { activity: 'type' });
    sim.update(stateOf([lead, sub]), { instant: true });
    sim.update(
      stateOf([lead, { ...sub, presence: 'gone', delivery: { id: 'g1', toId: 'lead-dados' } }]),
    );
    const out = run(sim, 30_000, { t: 0 });
    const types = out.filter((e) => e.ev.agentId === 'dados-pipelines').map((e) => e.ev.type);
    expect(types.filter((x) => x === 'delivered' || x === 'left')).toEqual(['delivered', 'left']);
    sim.update(stateOf([]));
    const out2 = run(sim, 30_000, { t: 0 });
    expect(ofType(out2, 'left').map((e) => e.ev.agentId)).toEqual(['lead-dados']);
  });

  it('turns around when it becomes present again during the exit', () => {
    const sim = newSim();
    const fe = team('design-ux-ui', { activity: 'type' });
    sim.update(stateOf([fe]), { instant: true });
    sim.update(stateOf([{ ...fe, presence: 'gone' }]));
    run(sim, 700, { t: 0 });
    const mid = actor(sim, 'design-ux-ui');
    expect(mid).toBeDefined();
    expect(mid?.x !== seatCenter('design-ux-ui').x || mid.y !== seatCenter('design-ux-ui').y).toBe(
      true,
    );
    sim.update(stateOf([fe]));
    const out = run(sim, 15_000, { t: 0 });
    expect(ofType(out, 'left')).toHaveLength(0);
    expect(ofType(out, 'arrived')).toHaveLength(0);
    expect(actor(sim, 'design-ux-ui')).toMatchObject({
      ...seatCenter('design-ux-ui'),
      anim: 'type',
    });
  });

  it('turns back to the door when gone while still coming in (never arrives)', () => {
    const sim = newSim();
    const fe = team('mobile-dados-offline', { activity: 'type' });
    sim.update(stateOf([fe]));
    run(sim, 1500, { t: 0 });
    sim.update(stateOf([{ ...fe, presence: 'gone' }]));
    const out = run(sim, 15_000, { t: 0 });
    expect(out.map((e) => e.ev.type).filter((x) => x === 'arrived' || x === 'left')).toEqual([
      'left',
    ]);
  });
});

describe('instant update', () => {
  it('puts new agents at their places, removes gone ones and skips deliveries and cues, without events', () => {
    const sim = newSim();
    const a = team('qa-unit-integracao', { activity: 'type' });
    const b = team('lead-qa', { activity: 'think' });
    sim.update(stateOf([a, b]), { instant: true });
    expect(actor(sim, 'qa-unit-integracao')).toMatchObject(seatCenter('qa-unit-integracao'));
    expect(actor(sim, 'lead-qa')).toMatchObject(seatCenter('lead-qa'));
    const withExtras = stateOf([{ ...a, delivery: { id: 'i1', toId: 'lead-qa' } }, b], {
      cues: [{ id: 'c1', kind: 'celebrate', cycles: 1 }],
    });
    sim.update(withExtras, { instant: true });
    sim.update(withExtras);
    const out = run(sim, 5000, { t: 0 });
    expect(out.filter((e) => e.ev.type !== 'keypress')).toEqual([]);
    expect(actor(sim, 'qa-unit-integracao')?.anim).toBe('type');
    expect(actor(sim, 'lead-qa')?.anim).toBe('think');
    sim.update(stateOf([a]), { instant: true });
    expect(actor(sim, 'lead-qa')).toBeUndefined();
    expect(sim.step(STEP_MS).filter((e) => e.type !== 'keypress')).toEqual([]);
  });

  it('snaps agents that were walking', () => {
    const sim = newSim();
    sim.update(stateOf([team('seguranca-codigo')]));
    run(sim, 1000, { t: 0 });
    sim.update(stateOf([team('seguranca-codigo')]), { instant: true });
    expect(actor(sim, 'seguranca-codigo')).toMatchObject({
      ...seatCenter('seguranca-codigo'),
      anim: 'think',
    });
    expect(ofType(run(sim, 3000, { t: 0 }), 'arrived')).toHaveLength(0);
  });
});

describe('visitors and second instances', () => {
  it('fills visitor seats, then waiting points (standing), then the overflow counter', () => {
    const sim = newSim();
    const vs = Array.from({ length: 13 }, (_, i) => visitor(`v${String(i)}`, { activity: 'type' }));
    sim.update(stateOf(vs), { instant: true });
    const f = sim.frame({ zoom: 2 });
    for (let i = 0; i < 6; i++) {
      const s = L.visitors.seats[i];
      if (!s) throw new Error('seat');
      expect(actor(sim, `v${String(i)}`)).toMatchObject({
        x: s.x + 0.5,
        y: s.y + 0.5,
        dir: s.dir,
        anim: 'type',
      });
    }
    for (let i = 0; i < 6; i++) {
      const w = L.visitors.wait[i];
      if (!w) throw new Error('wait');
      // type has no standing version: standing visitors are idle.
      expect(actor(sim, `v${String(i + 6)}`)).toMatchObject({
        x: w.x + 0.5,
        y: w.y + 0.5,
        posture: 'standing',
        anim: 'idle',
      });
    }
    expect(f.visitorsOverflow).toBe(1);
    expect(actor(sim, 'v12')).toBeUndefined();
    expect(sim.focusOrder()).toHaveLength(12);
    // A seat frees: nobody moves by themselves, the next arrival takes it.
    const rest = vs.slice(1);
    sim.update(stateOf(rest), { instant: true });
    expect(sim.frame({ zoom: 2 }).visitorsOverflow).toBe(1);
    expect(actor(sim, 'v6')).toMatchObject({ x: (L.visitors.wait[0]?.x ?? 0) + 0.5 });
    sim.update(stateOf([...rest, visitor('v13')]), { instant: true });
    expect(actor(sim, 'v13')).toMatchObject({ x: (L.visitors.seats[0]?.x ?? 0) + 0.5 });
    // Standing visitors keep the standing version of think.
    sim.update(
      stateOf([...rest.map((v) => ({ ...v, activity: 'think' as const })), visitor('v13')]),
    );
    expect(actor(sim, 'v6')).toMatchObject({ anim: 'think', posture: 'standing' });
  });

  it('seats a second instance of a team agent in the visitors area', () => {
    const sim = newSim();
    sim.update(
      stateOf([team('frontend-ui'), { ...team('frontend-ui'), id: 'fe-2', instance: 2 }]),
      { instant: true },
    );
    const s = L.visitors.seats[0];
    if (!s) throw new Error('seat');
    expect(actor(sim, 'frontend-ui')).toMatchObject(seatCenter('frontend-ui'));
    expect(actor(sim, 'fe-2')).toMatchObject({
      x: s.x + 0.5,
      y: s.y + 0.5,
      instance: 2,
      name: 'frontend-ui',
    });
  });

  it('walks a new visitor to the visitors area', () => {
    const sim = newSim();
    sim.update(stateOf([visitor('gp')]));
    const out: TimedEvent[] = [];
    runUntil(sim, (evs) => evs.some((e) => e.type === 'arrived'), 20_000, out);
    const s = L.visitors.seats[0];
    expect(actor(sim, 'gp')).toMatchObject({
      x: (s?.x ?? 0) + 0.5,
      y: (s?.y ?? 0) + 0.5,
      posture: 'seated',
    });
  });
});

describe('celebration', () => {
  it('celebrates for the given cycles (standing) and resumes; walkers keep walking', () => {
    const sim = newSim();
    const a = team('lead-design', { activity: 'type' });
    sim.update(stateOf([a]), { instant: true });
    sim.update(stateOf([a, team('design-marca-artes')]));
    run(sim, 200, { t: 0 });
    sim.update(
      stateOf([a, team('design-marca-artes')], {
        cues: [{ id: 'w1', kind: 'celebrate', cycles: 2 }],
      }),
    );
    expect(actor(sim, 'lead-design')).toMatchObject({
      anim: 'celebrate',
      posture: 'standing',
      frame: 0,
    });
    expect(actor(sim, 'design-marca-artes')?.anim).toBe('walk');
    const samples: { t: number; anim: string }[] = [];
    loop(sim, 2000, (t) => samples.push({ t, anim: actor(sim, 'lead-design')?.anim ?? '' }));
    const last = samples.filter((s) => s.anim === 'celebrate').pop()?.t ?? 0;
    const cycles2 = 2 * (4 / 6) * 1000;
    expect(last).toBeGreaterThanOrEqual(cycles2 - 2 * STEP_MS);
    expect(last).toBeLessThanOrEqual(cycles2 + STEP_MS);
    expect(actor(sim, 'lead-design')?.anim).toBe('type');
    // Same cue again: ignored.
    sim.update(
      stateOf([a, team('design-marca-artes')], {
        cues: [{ id: 'w1', kind: 'celebrate', cycles: 2 }],
      }),
    );
    expect(actor(sim, 'lead-design')?.anim).toBe('type');
  });
});

describe('pausing animations', () => {
  it('freezes movement, frames and keys; the state still applies', () => {
    const sim = newSim();
    sim.update(stateOf([team('qa-performance-carga', { activity: 'type' })]));
    run(sim, 500, { t: 0 });
    sim.setAnimationsPaused(true);
    const before = actor(sim, 'qa-performance-carga');
    const out = run(sim, 3000, { t: 0 });
    const after = actor(sim, 'qa-performance-carga');
    expect(after?.x).toBe(before?.x);
    expect(after?.y).toBe(before?.y);
    expect(after?.frame).toBe(before?.frame);
    expect(out.filter((e) => e.ev.type !== 'status')).toEqual([]);
    sim.update(
      stateOf([
        team('qa-performance-carga', { activity: 'type', balloon: { kind: 'speech', text: 'Oi' } }),
      ]),
    );
    expect(actor(sim, 'qa-performance-carga')?.balloon?.text).toBe('Oi');
    sim.setAnimationsPaused(false);
    runUntil(sim, (evs) => evs.some((e) => e.type === 'arrived'));
  });
});
