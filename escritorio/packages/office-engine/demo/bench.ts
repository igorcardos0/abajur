// RNF-04 bench page: 33 animated agents at the window size (1920 × 1080 in the measurement window), zoom 2,
// night. Realistic mix: most typing, some reading/thinking, 6–8 always walking (deliveries to the lead or the
// TechLead, visitors coming and going), balloons and badges on. Warm-up 3 s, collection 20 s.
//
// Metrics (definitions in the package README):
//   frame interval  time between consecutive requestAnimationFrame callbacks (ms)
//   fps per frame   1000 / interval; fps p50 = 1000 / interval p50; fps p5 = 1000 / interval p95
//   CPU per frame   sim.step + audio + sim.frame + renderer.draw (PixiJS submit), measured inside the engine frame
// Exposes window.__bench = { done, result } and window.__escritorioPerf (exposePerfHook, tests/perf request P-8).
// Query: ?visitors=0..3 adds visitors on top of the 33 (stress variant; the tests/perf meter wants exactly 33).
// Query: ?warmup=3000&duration=20000&zoom=2&lighting=night

import { recipeFor, TEAM_AGENTS } from '@escritorio/brand-assets/pixel';

import type { Office, SceneAgent, SceneState } from '../src/api.ts';
import { createOfficeWith, officeInternals } from '../src/office.ts';
import { exposePerfHook } from '../src/perf-hook.ts';
import { mulberry32 } from '../src/runtime/rng.ts';
import { percentile, sortedCopy } from '../src/runtime/stats.ts';

export interface BenchResult {
  readonly schema: 1;
  readonly page: string;
  readonly viewport: {
    readonly css: [number, number];
    readonly physical: [number, number];
    readonly dpr: number;
  };
  readonly zoom: number;
  readonly agents: number;
  readonly warmupMs: number;
  readonly durationMs: number;
  readonly frames: number;
  readonly fps: { readonly p50: number; readonly p5: number; readonly mean: number };
  readonly intervalMs: {
    readonly p50: number;
    readonly p95: number;
    readonly p99: number;
    readonly max: number;
  };
  readonly cpuMs: {
    readonly p50: number;
    readonly p95: number;
    readonly p99: number;
    readonly max: number;
  };
  /** office.update() calls of the driver (outside the frame, between frames). */
  readonly updateMs: {
    readonly count: number;
    readonly p50: number;
    readonly p95: number;
    readonly max: number;
  };
  readonly walking: { readonly mean: number; readonly min: number; readonly max: number };
  readonly balloonsVisibleMean: number;
  readonly textures: { readonly start: number; readonly end: number };
  readonly composed: { readonly start: number; readonly end: number };
  readonly visibleSprites: number;
  readonly drawCalls: number | null;
  readonly atlasPages: number;
  readonly webglRenderer: string | null;
  readonly userAgent: string;
}

declare global {
  interface Window {
    __bench?: { done: boolean; result: BenchResult | null; error?: string };
  }
}

const q = new URLSearchParams(location.search);
const WARMUP_MS = Number(q.get('warmup') ?? 3000);
const DURATION_MS = Number(q.get('duration') ?? 20000);
const ZOOM = Number(q.get('zoom') ?? 2);
const LIGHTING =
  q.get('lighting') === 'day' ? 'day' : q.get('lighting') === 'auto' ? 'auto' : 'night';
const WALKERS_TARGET = 7;
// Extra visitors on top of the 33 of the team (default 0: the tests/perf meter requires exactly 33 agents).
const VISITORS = Math.max(0, Math.min(3, Number(q.get('visitors') ?? 0)));

const status = document.getElementById('status');
const say = (t: string) => {
  if (status) status.textContent = t;
};
window.__bench = { done: false, result: null };

const SPEECH = [
  'Editando page.tsx',
  'Rodando testes',
  'Lendo PLANO.md',
  'Revisando o PR',
  'Ajustando o CSS',
  'Escrevendo o README',
  'Corrigindo o lint',
  'Medindo o fps',
];

interface AgentState {
  agent: SceneAgent;
  deliveries: number;
}

function teamAgents(rand: () => number): AgentState[] {
  return TEAM_AGENTS.map((name, i) => {
    const r = recipeFor(name);
    const activity = i % 9 === 4 ? 'read' : i % 11 === 6 ? 'think' : 'type';
    const parentId =
      r.role === 'sub' && r.area !== null ? `lead-${r.area}` : r.role === 'lead' ? 'main' : null;
    const agent: SceneAgent = {
      id: name === 'techlead' ? 'main' : name,
      name,
      role: r.role,
      area: r.area,
      parentId,
      presence: 'present',
      activity,
      status: activity === 'think' ? 'thinking' : 'working',
      balloon:
        activity === 'think'
          ? { kind: 'thought', text: 'Pensando…' }
          : i % 3 === 0
            ? {
                kind: 'speech',
                text: SPEECH[Math.floor(rand() * SPEECH.length)] ?? 'Trabalhando',
                status: 'working',
              }
            : null,
    };
    return { agent, deliveries: 0 };
  });
}

async function main(): Promise<void> {
  const canvas = document.getElementById('office');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('canvas #office missing');
  const rand = mulberry32(4242);
  const cpu: number[] = [];
  let collecting = false;
  const office: Office = await createOfficeWith(
    canvas,
    {
      zoom: ZOOM,
      lighting: LIGHTING,
      sound: { enabled: false },
      interactive: false,
      reducedMotion: false,
      random: mulberry32(7),
    },
    {
      onFrame: (_start, ms) => {
        if (collecting) cpu.push(ms);
      },
    },
  );
  const internals = officeInternals(office);
  if (!internals) throw new Error('office internals unavailable');
  const team = teamAgents(rand);
  const visitors: SceneAgent[] = ['general-purpose', 'Explore', 'statusline-setup']
    .slice(0, VISITORS)
    .map((name) => ({
      id: `visitor-${name}`,
      name,
      role: 'visitor',
      area: null,
      presence: 'present',
      activity: 'sit',
      status: 'working',
    }));
  const scene = (): SceneState => ({
    agents: [...team.map((t) => t.agent), ...visitors],
    board: { lines: ['Onda 1/3', '• Motor', '• Banco'] },
  });
  office.update(scene(), { instant: true });
  // tests/perf hook (request P-8): live agent count, ready after the first frame with everybody drawn.
  exposePerfHook(office, {
    expectedAgents: TEAM_AGENTS.length + VISITORS,
    clock: { mode: 'free-running', source: 'requestAnimationFrame' },
  });

  // Choreography driver: keeps ~7 agents walking (deliveries; visitors in and out).
  let walkingNow = 0;
  let balloonSeq = 0;
  const updates: number[] = [];
  let tick = 0;
  const drive = () => {
    tick++;
    const frame = internals.sim.frame({ zoom: ZOOM });
    walkingNow = frame.actors.filter(
      (a) => a.anim === 'walk' || a.anim === 'carry' || a.anim === 'handover',
    ).length;
    let changed = false;
    for (let k = walkingNow; k < WALKERS_TARGET; k++) {
      const busy = new Set(
        frame.actors.filter((a) => a.anim === 'walk' || a.anim === 'carry').map((a) => a.id),
      );
      const idle = team.filter((t) => t.agent.role !== 'techlead' && !busy.has(t.agent.id));
      const pick = idle[Math.floor(rand() * idle.length)];
      if (pick) {
        pick.deliveries++;
        pick.agent = {
          ...pick.agent,
          delivery: {
            id: `${pick.agent.id}#${String(pick.deliveries)}`,
            toId: pick.agent.parentId ?? 'main',
          },
        };
        changed = true;
      }
      walkingNow++;
    }
    // New actions keep ~8–10 text balloons on screen (a balloon lives up to speech-balloon.max-ms without a new
    // action). Texts come from a small pool: new keys reuse the cached textures after the first frames.
    if (tick % 2 === 0) {
      const typing = team.filter(
        (t) => t.agent.activity === 'type' || t.agent.activity === 'think',
      );
      const t = typing[Math.floor(rand() * typing.length)];
      if (t) {
        balloonSeq++;
        t.agent = {
          ...t.agent,
          balloon:
            t.agent.activity === 'think'
              ? { kind: 'thought', text: 'Pensando…', key: `b${String(balloonSeq)}` }
              : {
                  kind: 'speech',
                  text: SPEECH[Math.floor(rand() * SPEECH.length)] ?? 'Ok',
                  status: 'working',
                  key: `b${String(balloonSeq)}`,
                },
        };
        changed = true;
      }
    }
    // A visitor leaves or comes back every ~6 s (door, walk).
    if (tick % 24 === 0) {
      const i = Math.floor(rand() * visitors.length);
      const v = visitors[i];
      if (v) {
        visitors[i] = { ...v, presence: v.presence === 'present' ? 'gone' : 'present' };
        changed = true;
      }
    }
    if (changed) {
      const u0 = performance.now();
      office.update(scene());
      if (collecting) updates.push(performance.now() - u0);
    }
  };
  const driver = setInterval(drive, 250);

  // Frame intervals from our own rAF callback (same vsync as the engine's ticker).
  const intervals: number[] = [];
  const walking: number[] = [];
  const balloons: number[] = [];
  let last: number | null = null;
  let t0 = 0;
  let texturesStart = 0;
  let composedStart = 0;
  let finished = false;
  const startAt = performance.now();
  const loop = (t: number) => {
    if (finished) return;
    requestAnimationFrame(loop);
    const elapsed = t - startAt;
    if (!collecting && elapsed >= WARMUP_MS) {
      collecting = true;
      t0 = t;
      last = null;
      texturesStart = office.getStats().textures;
      composedStart = internals.renderer.stats().composed;
    }
    if (!collecting) {
      say(`Aquecendo… ${(elapsed / 1000).toFixed(1)} s`);
      return;
    }
    if (last !== null) intervals.push(t - last);
    last = t;
    walking.push(walkingNow);
    balloons.push(internals.renderer.uiDebug().balloons.filter((b) => b.placed !== null).length);
    if (t - t0 >= DURATION_MS) {
      finished = true;
      collecting = false;
      clearInterval(driver);
      finish();
    } else if (intervals.length % 30 === 0) {
      const s = office.getStats();
      say(
        `Coletando… ${((t - t0) / 1000).toFixed(1)} s · ${String(s.fps)} fps · ${s.frameMs.p95.toFixed(2)} ms p95`,
      );
    }
  };
  requestAnimationFrame(loop);

  const finish = () => {
    const iv = sortedCopy(intervals);
    const cp = sortedCopy(cpu);
    const stats = office.getStats();
    const rs = internals.renderer.stats();
    const gl = internals.renderer.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const glName: unknown = dbg
      ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);
    const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
    const result: BenchResult = {
      schema: 1,
      page: 'demo/bench.html',
      viewport: {
        css: [window.innerWidth, window.innerHeight],
        physical: [canvas.width, canvas.height],
        dpr: window.devicePixelRatio,
      },
      zoom: office.camera.get().zoom,
      agents: stats.agents,
      warmupMs: WARMUP_MS,
      durationMs: DURATION_MS,
      frames: intervals.length,
      fps: {
        p50: 1000 / percentile(iv, 50),
        p5: 1000 / percentile(iv, 95),
        mean: 1000 / mean(intervals),
      },
      intervalMs: {
        p50: percentile(iv, 50),
        p95: percentile(iv, 95),
        p99: percentile(iv, 99),
        max: iv[iv.length - 1] ?? 0,
      },
      cpuMs: {
        p50: percentile(cp, 50),
        p95: percentile(cp, 95),
        p99: percentile(cp, 99),
        max: cp[cp.length - 1] ?? 0,
      },
      updateMs: {
        count: updates.length,
        p50: percentile(sortedCopy(updates), 50),
        p95: percentile(sortedCopy(updates), 95),
        max: Math.max(0, ...updates),
      },
      walking: {
        mean: mean(walking),
        min: Math.min(...walking),
        max: Math.max(...walking),
      },
      balloonsVisibleMean: mean(balloons),
      textures: { start: texturesStart, end: stats.textures },
      composed: { start: composedStart, end: rs.composed },
      visibleSprites: stats.visibleSprites,
      drawCalls: stats.drawCalls,
      atlasPages: rs.atlasPages,
      webglRenderer: typeof glName === 'string' ? glName : null,
      userAgent: navigator.userAgent,
    };
    window.__bench = { done: true, result };
    say(
      `fps p50 ${result.fps.p50.toFixed(1)} · p5 ${result.fps.p5.toFixed(1)} · CPU p95 ${result.cpuMs.p95.toFixed(2)} ms`,
    );
  };
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  window.__bench = { done: true, result: null, error: message };
  say(`Erro: ${message}`);
});
