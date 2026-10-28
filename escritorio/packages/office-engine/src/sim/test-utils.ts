// Helpers shared by the simulation tests (not exported by the package).

import { layoutData, recipeData, type AreaId } from '@escritorio/brand-assets/pixel';

import type { SceneAgent, SceneState } from '../api.ts';
import type { Random, SimEvent, Simulation } from '../internal/contracts.ts';
import { createSimulation } from './index.ts';

export const STEP_MS = 1000 / 60;

/** Small seeded RNG (mulberry32). */
export function seeded(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function newSim(opts: { seed?: number; reducedMotion?: boolean } = {}): Simulation {
  return createSimulation({
    layout: layoutData,
    random: seeded(opts.seed ?? 1),
    reducedMotion: opts.reducedMotion ?? false,
  });
}

/** Team agent by catalog name (role and area from the kit's recipes). */
export function team(name: string, extra: Partial<SceneAgent> = {}): SceneAgent {
  const r = recipeData.agents[name];
  if (!r) throw new Error(`unknown team agent ${name}`);
  return {
    id: name,
    name,
    role: r.role,
    area: r.area,
    presence: 'present',
    activity: 'think',
    status: 'thinking',
    ...extra,
  };
}

export function visitor(id: string, extra: Partial<SceneAgent> = {}): SceneAgent {
  return {
    id,
    name: 'general-purpose',
    role: 'visitor',
    area: null,
    presence: 'present',
    activity: 'think',
    status: 'thinking',
    ...extra,
  };
}

export const TEAM_NAMES: readonly string[] = Object.keys(layoutData.seats);

export function leadOf(area: AreaId): string {
  const lead = Object.entries(recipeData.agents).find(
    ([, r]) => r.role === 'lead' && r.area === area,
  );
  if (!lead) throw new Error(`no lead for ${area}`);
  return lead[0];
}

export interface TimedEvent {
  readonly t: number;
  readonly ev: SimEvent;
}

/** Steps `ms` in fixed steps, collecting the events with the time at the end of their step. */
export function run(
  sim: Simulation,
  ms: number,
  clock: { t: number },
  out: TimedEvent[] = [],
): TimedEvent[] {
  const steps = Math.round(ms / STEP_MS);
  for (let i = 0; i < steps; i++) {
    clock.t += STEP_MS;
    for (const ev of sim.step(STEP_MS)) out.push({ t: clock.t, ev });
  }
  return out;
}

/** Steps until `pred` holds (or `maxMs`); returns the elapsed time. */
export function runUntil(
  sim: Simulation,
  pred: (events: readonly SimEvent[]) => boolean,
  maxMs = 30_000,
  out: TimedEvent[] = [],
): number {
  let t = 0;
  while (t < maxMs) {
    t += STEP_MS;
    const evs = sim.step(STEP_MS);
    for (const ev of evs) out.push({ t, ev });
    if (pred(evs)) return t;
  }
  throw new Error('condition not reached');
}

export function actor(sim: Simulation, id: string, zoom = 2) {
  return sim.frame({ zoom }).actors.find((a) => a.id === id);
}

export function stateOf(
  agents: readonly SceneAgent[],
  extra: Partial<SceneState> = {},
): SceneState {
  return { agents, ...extra };
}
