// Cost of `step + frame` with 33 agents (moved out of src/sim/sim.test.ts, QA-110). A measurement, not a test: run it with
// `pnpm --filter @escritorio/office-engine bench` (prints the mean per frame of each scenario; exit code 0 unless it throws). The reference figure was < 2 ms per frame in every scenario; the official
// number of the product is the fps of RNF-04 (`perf:fps`), measured on the real window.
import { layoutData } from '@escritorio/brand-assets/pixel';
import type { SceneAgent } from '../../src/api.ts';
import type { Simulation } from '../../src/internal/contracts.ts';
import { createSimulation } from '../../src/sim/index.ts';
import { newSim, STEP_MS, stateOf, TEAM_NAMES, team } from '../../src/sim/test-utils.ts';

const everyone = (extra: Partial<SceneAgent>): SceneAgent[] =>
  TEAM_NAMES.map((n, i) =>
    team(n, { ...extra, balloon: { kind: 'speech', text: `Editando arquivo ${String(i)}.ts` } }),
  );

function warmed(sim: Simulation): Simulation {
  for (let i = 0; i < 120; i++) {
    sim.step(STEP_MS);
    sim.frame({ zoom: 2 });
  }
  return sim;
}

function typingSim(): Simulation {
  const sim = newSim();
  sim.update(stateOf(everyone({ activity: 'type', status: 'working' })), { instant: true });
  return warmed(sim);
}

function walkingSim(): Simulation {
  const sim = createSimulation({ layout: layoutData, random: () => 0.5, reducedMotion: false });
  sim.update(stateOf(everyone({ activity: 'think' })));
  return warmed(sim);
}

function deliveriesSim(): Simulation {
  const sim = newSim();
  const lead = (n: string) =>
    n.startsWith('lead-') ? 'techlead' : `lead-${n.split('-')[0] ?? ''}`;
  sim.update(stateOf(everyone({ activity: 'type' })), { instant: true });
  sim.update(
    stateOf(
      TEAM_NAMES.map((n) =>
        team(n, {
          activity: 'sit',
          delivery: n === 'techlead' ? null : { id: `d-${n}`, toId: lead(n) },
        }),
      ),
    ),
  );
  return warmed(sim);
}

function meanFrameMs(sim: Simulation, frames: number): number {
  const t0 = performance.now();
  for (let i = 0; i < frames; i++) {
    sim.step(STEP_MS);
    sim.frame({ zoom: 2 });
  }
  return (performance.now() - t0) / frames;
}

const results = {
  typing: meanFrameMs(typingSim(), 1200),
  walking: meanFrameMs(walkingSim(), 300),
  deliveries: meanFrameMs(deliveriesSim(), 300),
};
for (const [scenario, ms] of Object.entries(results)) {
  console.warn(`[sim cost] ${scenario}: ${ms.toFixed(4)} ms per step+frame (33 agents)`);
}
