import type { NormalizedEvent } from '../../../packages/contracts/src/index.ts';
import { emit } from './emit.ts';
import { createTruth, type World } from './engine.ts';
import { projectPaths, transcriptPath, uuidV4 } from './formats.ts';
import type { LeadTask, Scenario, SubTask, Wave } from './model.ts';
import { createRng, fnv1a } from './prng.ts';
import { runTechlead } from './programs.ts';
import { truthSummary, type FixtureSummary } from './summary.ts';

export interface Generated {
  readonly jsonl: string;
  readonly expected: FixtureSummary;
  readonly events: NormalizedEvent[];
}

function renumber(id: string, offset: number): string {
  return id.replace(/^O(\d+)-/, (_, n: string) => `O${String(Number(n) + offset)}-`);
}

/** `--scale N`: the wave list repeated N times (task ids renumbered), for large runs (RNF-05). */
export function scaleWaves(waves: readonly Wave[], scale: number): Wave[] {
  const out: Wave[] = [];
  for (let r = 0; r < scale; r += 1) {
    const offset = r * waves.length;
    for (const w of waves) {
      const sub = (s: SubTask): SubTask => ({ ...s, taskId: renumber(s.taskId, offset) });
      const task = (t: LeadTask): LeadTask => ({
        ...t,
        taskId: renumber(t.taskId, offset),
        groups: t.groups.map((g) => g.map(sub)),
      });
      out.push({
        ...w,
        id: `O${String(Number(w.id.slice(1)) + offset)}`,
        tasks: w.tasks.map(task),
      });
    }
  }
  return out;
}

/** Applies the scenario defaults to the subs that do not set them. */
function withDefaults(waves: readonly Wave[], scenario: Scenario): Wave[] {
  const sub = (s: SubTask): SubTask =>
    s.cycles === undefined ? { ...s, cycles: scenario.subCycles } : s;
  return waves.map((w) => ({
    ...w,
    tasks: w.tasks.map((t) => ({ ...t, groups: t.groups.map((g) => g.map(sub)) })),
  }));
}

export function generate(scenario: Scenario, seed: number, scale = 1): Generated {
  if (!Number.isInteger(scale) || scale < 1) throw new RangeError('scale must be an integer >= 1');
  const rng = createRng(fnv1a(`${scenario.name}:${String(seed)}`));
  const project = projectPaths(scenario.project);
  const sessionId = uuidV4(rng.fork('session'));
  const world: World = {
    rng: rng.fork('world'),
    project,
    sessionId,
    transcriptPath: transcriptPath(project, sessionId),
    gitBranch: scenario.gitBranch,
    records: [],
    seq: 0,
    truth: createTruth(),
    failedCommands: new Set(),
  };
  const startMs = Date.parse(scenario.start);
  runTechlead(world, scenario, startMs, withDefaults(scaleWaves(scenario.waves, scale), scenario));
  const { events, jsonl } = emit(world, scenario.redactVersion, rng.fork('event-ids'));
  const first = events[0];
  const last = events[events.length - 1];
  const expected = truthSummary(world.truth, {
    fixture: scale === 1 ? scenario.name : `${scenario.name}-x${String(scale)}`,
    seed,
    scale,
    sessions: [sessionId],
    events: events.length,
    firstTs: first ? Date.parse(first.ts) : startMs,
    lastTs: last ? Date.parse(last.ts) : startMs,
  });
  return { jsonl, expected, events };
}
