import { layoutData } from '@escritorio/brand-assets/pixel';
import { describe, expect, it } from 'vitest';

import type { SceneAgent, SceneState } from '../api.ts';
import type { Simulation } from '../internal/contracts.ts';
import { createSimulation } from './index.ts';
import { newSim, STEP_MS, stateOf, TEAM_NAMES, team, visitor } from './test-utils.ts';

const SIMULATION_METHODS: readonly (keyof Simulation)[] = [
  'update',
  'step',
  'frame',
  'setReducedMotion',
  'setAnimationsPaused',
  'select',
  'getSelection',
  'hover',
  'getHover',
  'focusOrder',
  'nextInOrder',
  'nearestToward',
  'positionOf',
];

/** A scripted session: arrivals, typing, a delivery, a celebration, a second instance, exits. */
function script(seed: number): string[] {
  const sim = newSim({ seed });
  const lead = team('lead-backend', { activity: 'think' });
  const api = team('backend-api', {
    parentId: 'lead-backend',
    activity: 'type',
    status: 'working',
  });
  const cache = team('backend-dados-cache', {
    parentId: 'lead-backend',
    activity: 'type',
    status: 'working',
  });
  const tl = team('techlead', { activity: 'sit', status: 'idle' });
  const states: [number, SceneState][] = [
    [0, stateOf([tl])],
    [500, stateOf([tl, lead])],
    [2500, stateOf([tl, lead, api, cache, visitor('gp', { activity: 'type' })])],
    [
      9000,
      stateOf([
        tl,
        lead,
        {
          ...api,
          activity: 'sit',
          status: 'delivered',
          delivery: { id: 'd1', toId: 'lead-backend' },
        },
        cache,
        { ...team('backend-api'), id: 'api-2', instance: 2, activity: 'type' },
        visitor('gp', { activity: 'type' }),
      ]),
    ],
    [
      14_000,
      stateOf([tl, lead, api, cache], { cues: [{ id: 'c1', kind: 'celebrate', cycles: 1 }] }),
    ],
    [18_000, stateOf([tl, lead], { ended: true })],
  ];
  const log: string[] = [];
  let t = 0;
  let next = 0;
  for (let i = 0; i < 1800; i++) {
    const s = states[next];
    if (s && t >= s[0]) {
      sim.update(s[1]);
      next++;
    }
    t += STEP_MS;
    for (const ev of sim.step(STEP_MS)) log.push(`${t.toFixed(3)} ${JSON.stringify(ev)}`);
    if (i % 10 === 0) log.push(JSON.stringify(sim.frame({ zoom: 2 })));
  }
  return log;
}

describe('createSimulation', () => {
  it('implements every method of the Simulation contract', () => {
    const sim = newSim();
    for (const m of SIMULATION_METHODS) expect(typeof sim[m], m).toBe('function');
    expect(sim.frame({ zoom: 2 })).toMatchObject({
      time: 0,
      actors: [],
      board: [],
      visitorsOverflow: 0,
    });
    expect(sim.step(0)).toEqual([]);
    expect(sim.step(Number.NaN)).toEqual([]);
  });

  it('is pure: no wall clock, no Math.random, no DOM/PixiJS/WebAudio/node imports', () => {
    const sources = import.meta.glob<string>(['./*.ts', '!./*.test.ts', '!./test-utils.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(8);
    for (const [file, src] of Object.entries(sources)) {
      const code = src.replace(/\/\/.*$/gm, '');
      expect(code, file).not.toMatch(
        /Date\.now|performance\.now|Math\.random|requestAnimationFrame/,
      );
      expect(code, file).not.toMatch(/from ['"](pixi\.js|node:[^'"]+)['"]/);
      expect(code, file).not.toMatch(/\b(document|window|AudioContext)\./);
    }
  });

  it('is deterministic: same seed → same frames and events; another seed → other keystrokes', () => {
    const a = script(42);
    const b = script(42);
    expect(a).toEqual(b);
    expect(a.some((l) => l.includes('"delivered"'))).toBe(true);
    expect(a.some((l) => l.includes('"left"'))).toBe(true);
    const keys = (log: string[]) => log.filter((l) => l.includes('"keypress"'));
    const c = script(43);
    expect(keys(a).length).toBeGreaterThan(20);
    expect(keys(c)).not.toEqual(keys(a));
    // Only the keystrokes depend on the seed: the other events are the same.
    const others = (log: string[]) =>
      log.filter((l) => !l.startsWith('{') && !l.includes('"keypress"'));
    expect(others(c)).toEqual(others(a));
  });
});

describe('cost (33 agents)', () => {
  function bench(sim: Simulation, frames: number): number {
    for (let i = 0; i < 120; i++) {
      sim.step(STEP_MS);
      sim.frame({ zoom: 2 });
    }
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) {
      sim.step(STEP_MS);
      sim.frame({ zoom: 2 });
    }
    return (performance.now() - t0) / frames;
  }

  const everyone = (extra: Partial<SceneAgent>): SceneAgent[] =>
    TEAM_NAMES.map((n, i) =>
      team(n, { ...extra, balloon: { kind: 'speech', text: `Editando arquivo ${String(i)}.ts` } }),
    );

  it('step + frame stay well under budget with everybody typing or walking', () => {
    const typing = newSim();
    typing.update(stateOf(everyone({ activity: 'type', status: 'working' })), { instant: true });
    const typingMs = bench(typing, 1200);

    const walking = createSimulation({
      layout: layoutData,
      random: () => 0.5,
      reducedMotion: false,
    });
    walking.update(stateOf(everyone({ activity: 'think' })));
    const walkingMs = bench(walking, 300); // the long walk from the door takes > 5 s for most

    const deliveries = newSim();
    const lead = (n: string) =>
      n.startsWith('lead-') ? 'techlead' : `lead-${n.split('-')[0] ?? ''}`;
    deliveries.update(stateOf(everyone({ activity: 'type' })), { instant: true });
    deliveries.update(
      stateOf(
        TEAM_NAMES.map((n) =>
          team(n, {
            activity: 'sit',
            delivery: n === 'techlead' ? null : { id: `d-${n}`, toId: lead(n) },
          }),
        ),
      ),
    );
    const deliveriesMs = bench(deliveries, 300);

    console.warn(
      `[sim bench] mean step+frame per frame: typing ${typingMs.toFixed(4)} ms, walking ${walkingMs.toFixed(4)} ms, deliveries ${deliveriesMs.toFixed(4)} ms`,
    );
    expect(typingMs).toBeLessThan(2);
    expect(walkingMs).toBeLessThan(2);
    expect(deliveriesMs).toBeLessThan(2);
  });
});
