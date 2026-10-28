import { layoutData, NEEDS_YOU_PULSE, type StatusId } from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import type { SceneAgent } from '../api.ts';
import {
  BALLOON_MAX_MS,
  BALLOON_MIN_MS,
  balloonFrame,
  BalloonResolver,
  type BalloonSlot,
  BalloonTrack,
  badgeVisible,
  haloAlpha,
  KIT_PULSE,
  PULSE_MIN,
  PULSE_PERIOD_MS,
  TIER,
  truncateText,
  zzzFrame,
} from './display.ts';
import { actor, newSim, run, STEP_MS, stateOf, team, visitor } from './test-utils.ts';

const L = layoutData;

function slot(track: BalloonTrack, extra: Partial<BalloonSlot> = {}): BalloonSlot {
  return {
    track,
    zone: 'frontend',
    selected: false,
    hovered: false,
    status: 'working',
    delivering: false,
    order: 0,
    visible: false,
    priority: 0,
    ...extra,
  };
}

function shownTrack(
  text: string,
  since: number,
  kind: 'speech' | 'thought' | 'status' = 'speech',
): BalloonTrack {
  const t = new BalloonTrack();
  t.set(kind === 'status' ? { kind, status: 'paused' } : { kind, text }, since);
  return t;
}

describe('balloon track (one per agent, minimum duration)', () => {
  it('uses the token durations', () => {
    expect(BALLOON_MIN_MS).toBe(1000);
    expect(BALLOON_MAX_MS).toBe(6000);
  });

  it('waits for the minimum duration before switching to a new key', () => {
    const t = new BalloonTrack();
    t.set({ kind: 'speech', text: 'A' }, 0);
    t.set({ kind: 'speech', text: 'B' }, 200);
    t.tick(999);
    expect(t.text).toBe('A');
    t.tick(1000);
    expect(t.text).toBe('B');
    expect(t.since).toBe(1000);
  });

  it('skips the middle one of three in a row', () => {
    const t = new BalloonTrack();
    t.set({ kind: 'speech', text: 'A' }, 0);
    t.set({ kind: 'speech', text: 'B' }, 100);
    t.set({ kind: 'speech', text: 'C' }, 200);
    t.tick(1000);
    expect(t.text).toBe('C');
    t.tick(3000);
    expect(t.text).toBe('C');
  });

  it('updates the text when the key stays the same, and truncates beyond 28 characters', () => {
    const t = new BalloonTrack();
    t.set({ kind: 'speech', text: 'Editando a.ts', key: 'edit' }, 0);
    t.set({ kind: 'speech', text: 'Editando b.ts', key: 'edit' }, 100);
    expect(t.text).toBe('Editando b.ts');
    expect(t.since).toBe(0);
    t.set({ kind: 'speech', text: 'x'.repeat(40), key: 'long' }, 5000);
    expect(t.text).toBe(`${'x'.repeat(27)}…`);
    expect(Array.from(truncateText('é'.repeat(28)))).toHaveLength(28);
    expect(truncateText('😀'.repeat(30))).toBe(`${'😀'.repeat(27)}…`);
  });

  it('clears after the minimum duration when the balloon goes away; instant skips the wait', () => {
    const t = new BalloonTrack();
    t.set({ kind: 'speech', text: 'A' }, 0);
    t.set(null, 300);
    expect(t.shown).toBe(true);
    t.tick(1000);
    expect(t.shown).toBe(false);
    t.set({ kind: 'speech', text: 'A' }, 2000);
    t.set({ kind: 'speech', text: 'B' }, 2100, true);
    expect(t.text).toBe('B');
  });
});

describe('balloon resolver', () => {
  it('hides text balloons after max-ms, except selected, hover, needs-you and error; status never expires', () => {
    const r = new BalloonResolver();
    const now = BALLOON_MAX_MS + 10;
    const slots = [
      slot(shownTrack('a', 0), { order: 0 }),
      slot(shownTrack('b', 0), { order: 1, selected: true }),
      slot(shownTrack('c', 0), { order: 2, hovered: true }),
      slot(shownTrack('d', 0), { order: 3, status: 'needs-you' }),
      slot(shownTrack('e', 0), { order: 4, status: 'error' }),
      slot(shownTrack('', 0, 'status'), { order: 5, status: 'paused' }),
      slot(shownTrack('g', 100), { order: 6 }),
    ];
    r.resolve(slots, now);
    expect(slots.map((s) => s.visible)).toEqual([false, true, true, true, true, true, true]);
  });

  it('shows at most 6 text balloons by priority (needs-you > error > selected > hover > delivery > recent)', () => {
    const r = new BalloonResolver();
    const statuses: StatusId[] = [
      'working',
      'working',
      'working',
      'working',
      'delivered',
      'error',
      'needs-you',
    ];
    const slots = statuses.map((status, i) =>
      slot(shownTrack(`t${String(i)}`, i * 10), { status, order: i }),
    );
    slots.push(slot(shownTrack('sel', 0), { selected: true, order: 7 }));
    slots.push(slot(shownTrack('hov', 0), { hovered: true, order: 8 }));
    slots.push(slot(shownTrack('', 0, 'status'), { order: 9 }));
    r.resolve(slots, 500);
    const visible = slots
      .filter((s) => s.visible && s.track.kind !== 'status')
      .map((s) => s.track.text);
    expect(visible).toHaveLength(6);
    expect(visible).toEqual(expect.arrayContaining(['t6', 't5', 'sel', 'hov', 't4', 't3']));
    expect(slots[9]?.visible).toBe(true); // status balloons do not count
    const prio = (text: string) => slots.find((s) => s.track.text === text)?.priority ?? 0;
    expect(prio('t6')).toBeGreaterThan(prio('t5'));
    expect(prio('t5')).toBeGreaterThan(prio('sel'));
    expect(prio('sel')).toBeGreaterThan(prio('hov'));
    expect(prio('hov')).toBeGreaterThan(prio('t4'));
    expect(prio('t4')).toBeGreaterThan(prio('t3'));
    expect(prio('t3')).toBeGreaterThan(prio('t2')); // more recent first
    expect(Math.floor(prio('t6'))).toBe(TIER.needsYou);
  });

  it('shows a thought only when selected, hovered, or alone in its island', () => {
    const r = new BalloonResolver();
    const speech = slot(shownTrack('fala', 0), { zone: 'qa', order: 0 });
    const thought = slot(shownTrack('Pensando…', 0, 'thought'), { zone: 'qa', order: 1 });
    const other = slot(shownTrack('Pensando…', 0, 'thought'), { zone: 'mobile', order: 2 });
    const other2 = slot(shownTrack('Pensando…', 0, 'thought'), { zone: 'mobile', order: 3 });
    r.resolve([speech, thought, other, other2], 100);
    expect([speech.visible, thought.visible, other.visible, other2.visible]).toEqual([
      true,
      false,
      true,
      false,
    ]);
    thought.selected = true;
    other2.hovered = true;
    r.resolve([speech, thought, other, other2], 100);
    expect([speech.visible, thought.visible, other.visible, other2.visible]).toEqual([
      true,
      true,
      false,
      true,
    ]);
  });

  it('animates the decorations (thinking dots 3 at 3 fps, needs-you 2 at 1.25 fps), frozen with reduced motion', () => {
    expect([0, 340, 680, 1000].map((t) => balloonFrame('thought', undefined, t, false))).toEqual([
      0, 1, 2, 0,
    ]);
    expect(balloonFrame('thought', undefined, 680, true)).toBe(0);
    expect([0, 800, 1600].map((t) => balloonFrame('status', 'needs-you', t, false))).toEqual([
      0, 1, 0,
    ]);
    expect(balloonFrame('speech', 'needs-you', 800, true)).toBe(0);
    expect(balloonFrame('speech', 'working', 800, false)).toBe(0);
  });
});

describe('badge, halo and Zzz', () => {
  it('badges everybody at zoom ≥ 2, at 1× only selected, hovered and needs-you', () => {
    expect(badgeVisible(2, false, false, 'working')).toBe(true);
    expect(badgeVisible(1, false, false, 'working')).toBe(false);
    expect(badgeVisible(1, true, false, 'working')).toBe(true);
    expect(badgeVisible(1, false, true, 'working')).toBe(true);
    expect(badgeVisible(1, false, false, 'needs-you')).toBe(true);
  });

  it('pulses the needs-you halo 1 → 0.6 → 1 in 1.6 s, fixed at 1 with reduced motion', () => {
    expect(PULSE_PERIOD_MS).toBe(KIT_PULSE.periodMs);
    expect([1, PULSE_MIN]).toEqual([...NEEDS_YOU_PULSE.alpha]);
    expect(haloAlpha('needs-you', 0, false)).toBeCloseTo(1, 9);
    expect(haloAlpha('needs-you', 800, false)).toBeCloseTo(0.6, 9);
    expect(haloAlpha('needs-you', 1600, false)).toBeCloseTo(1, 9);
    expect(haloAlpha('needs-you', 400, false)).toBeCloseTo(0.8, 9);
    expect(haloAlpha('needs-you', 800, true)).toBe(1);
    expect(haloAlpha('working', 0, false)).toBe(0);
  });

  it('shows "Zzz" (2 frames at 2 fps) while sleeping', () => {
    expect(zzzFrame(false, 0, false)).toBeNull();
    expect([0, 500, 1000].map((t) => zzzFrame(true, t, false))).toEqual([0, 1, 0]);
    expect(zzzFrame(true, 500, true)).toBe(0);
  });
});

describe('display through the simulation', () => {
  it('rings, badges and pinned balloon of the selected / hovered agents', () => {
    const sim = newSim();
    const a = team('lead-backend', { balloon: { kind: 'speech', text: 'Olá' } });
    const b = team('backend-api', { status: 'needs-you', activity: 'wave' });
    sim.update(stateOf([a, b, team('backend-dados-cache')]), { instant: true });
    sim.select('lead-backend');
    sim.hover('backend-dados-cache');
    const f = sim.frame({ zoom: 1 });
    const byId = new Map(f.actors.map((v) => [v.id, v]));
    expect(byId.get('lead-backend')).toMatchObject({ ring: 'selected', badge: true });
    expect(byId.get('lead-backend')?.balloon).toMatchObject({ text: 'Olá', pinned: true });
    expect(byId.get('backend-dados-cache')).toMatchObject({ ring: 'hover', badge: true });
    expect(byId.get('backend-api')).toMatchObject({ ring: 'none', badge: true, halo: 1 });
    sim.select(null);
    sim.hover(null);
    const g = sim.frame({ zoom: 1 });
    expect(g.actors.find((v) => v.id === 'lead-backend')?.badge).toBe(false);
    expect(sim.frame({ zoom: 3 }).actors.every((v) => v.badge)).toBe(true);
    // Selecting an id that is not drawn clears the selection.
    sim.select('lead-backend');
    sim.select('nobody');
    expect(sim.getSelection()).toBeNull();
  });

  it('hides a speech balloon after 6 s and brings it back on hover', () => {
    const sim = newSim();
    sim.update(
      stateOf([
        team('qa-e2e-visual-a11y', { balloon: { kind: 'speech', text: 'Rodando testes' } }),
      ]),
      {
        instant: true,
      },
    );
    expect(actor(sim, 'qa-e2e-visual-a11y')?.balloon?.text).toBe('Rodando testes');
    run(sim, 6100, { t: 0 });
    expect(actor(sim, 'qa-e2e-visual-a11y')?.balloon).toBeNull();
    sim.hover('qa-e2e-visual-a11y');
    expect(actor(sim, 'qa-e2e-visual-a11y')?.balloon?.text).toBe('Rodando testes');
  });

  it('shows "Zzz" for sleeping agents and the halo frame/alpha', () => {
    const sim = newSim();
    sim.update(stateOf([team('lead-mobile', { activity: 'sleep', status: 'idle' })]), {
      instant: true,
    });
    expect(actor(sim, 'lead-mobile')?.zzz).toBe(0);
    run(sim, 500, { t: 0 });
    expect(actor(sim, 'lead-mobile')?.zzz).toBe(1);
    sim.setReducedMotion(true);
    expect(actor(sim, 'lead-mobile')?.zzz).toBe(0);
    expect(actor(sim, 'lead-mobile')?.frame).toBe(0);
  });
});

describe('object states', () => {
  const crtOf = (name: string): string => L.seats[name]?.crt ?? '';

  it('drives CRTs from the seat occupant: off, on, code, error, sleep → off', () => {
    const sim = newSim();
    const states = (agents: SceneAgent[], instant = true) => {
      sim.update(stateOf(agents), { instant });
      return sim.frame({ zoom: 2 }).objectStates;
    };
    expect(states([])[crtOf('frontend-ui')]).toBe('off');
    expect(states([team('frontend-ui', { activity: 'think' })])[crtOf('frontend-ui')]).toBe('on');
    expect(states([team('frontend-ui', { activity: 'type' })])[crtOf('frontend-ui')]).toBe('code');
    expect(
      states([team('frontend-ui', { activity: 'type', status: 'error' })])[crtOf('frontend-ui')],
    ).toBe('error');
    expect(states([team('frontend-ui', { activity: 'sleep' })])[crtOf('frontend-ui')]).toBe('off');
    expect(states([team('frontend-ui')])[crtOf('lead-frontend')]).toBe('off');
    // Still walking in: the CRT stays off until it sits.
    expect(
      states([team('frontend-ui'), team('lead-frontend')], false)[crtOf('lead-frontend')],
    ).toBe('off');
  });

  it('switches island lamps by presence and the ended flag; the TechLead room and visitors follow presence', () => {
    const sim = newSim();
    const lampsOf = (prefix: string, os: Readonly<Record<string, string>>) =>
      Object.entries(os)
        .filter(([id]) => id.startsWith(prefix))
        .map(([, s]) => s);
    sim.update(stateOf([]), { instant: true });
    let os = sim.frame({ zoom: 2 }).objectStates;
    expect(lampsOf('desk-lamp-', os).every((s) => s === 'off')).toBe(true);
    expect(os['lamp-techlead']).toBe('off');
    expect(os['lamp-visitors']).toBe('off');
    expect(os['floor-lamp-techlead']).toBe('on');
    expect(os.door).toBe('closed');

    sim.update(stateOf([team('dados-modelagem'), team('techlead'), visitor('v')]), {
      instant: true,
    });
    os = sim.frame({ zoom: 2 }).objectStates;
    expect(lampsOf('desk-lamp-dados-', os)).toEqual(['on', 'on']);
    expect(lampsOf('desk-lamp-qa-', os)).toEqual(['off', 'off']);
    expect(os['lamp-techlead']).toBe('on');
    expect(os['lamp-visitors']).toBe('on');

    sim.update(
      stateOf([team('dados-modelagem'), team('techlead'), visitor('v')], { ended: true }),
      {
        instant: true,
      },
    );
    const f = sim.frame({ zoom: 2 });
    expect(f.ended).toBe(true);
    expect(lampsOf('desk-lamp-dados-', f.objectStates)).toEqual(['off', 'off']);
    expect(f.objectStates['lamp-techlead']).toBe('on');
    expect(f.objectStates['floor-lamp-techlead']).toBe('on');
  });

  it('animates the CRT "code" frame at 4 fps, 0 with reduced motion or paused', () => {
    const sim = newSim();
    sim.update(stateOf([team('frontend-ui', { activity: 'type' })]), { instant: true });
    run(sim, 260, { t: 0 });
    expect(sim.frame({ zoom: 2 }).objectFrame).toBe(1);
    run(sim, 500, { t: 0 });
    expect(sim.frame({ zoom: 2 }).objectFrame).toBe(3);
    sim.setAnimationsPaused(true);
    expect(sim.frame({ zoom: 2 }).objectFrame).toBe(0);
    sim.setAnimationsPaused(false);
    sim.setReducedMotion(true);
    expect(sim.frame({ zoom: 2 }).objectFrame).toBe(0);
  });

  it('truncates the board (≤ 3 lines × 12) and counts the visitors overflow', () => {
    const sim = newSim();
    sim.update(stateOf([], { board: { lines: ['Onda 2/4', 'O1-FE-01a.1 sim', 'x', 'drop'] } }));
    const f = sim.frame({ zoom: 2 });
    expect(f.board).toEqual(['Onda 2/4', 'O1-FE-01a.1…', 'x']);
    expect(f.visitorsOverflow).toBe(0);
    expect(f.time).toBe(0);
    sim.step(STEP_MS);
    expect(sim.frame({ zoom: 2 }).time).toBeCloseTo(STEP_MS, 9);
  });
});
