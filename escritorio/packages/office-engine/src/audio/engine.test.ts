import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SoundBus, SoundId } from '../api.ts';
import type { AudioListenerView, SimEvent } from '../internal/contracts.ts';

import { createAudioEngine } from './index.ts';
import { dbToGain } from './recipes.ts';
import {
  FakeAudioContext,
  type FakeBiquad,
  FakeBufferSource,
  type FakeGain,
  FakeOscillator,
  type FakeNode,
} from './test-support/fake-audio.ts';
import { must } from './test-support/must.ts';
import { mulberry32 } from './test-support/rng.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

// With random() === 0 every randomization takes the low end of its range, so the gain of a voice is
// recipe.gainDb + range[0] (+ crowd): each sound gets a distinct, predictable level on its bus.
const LEVEL_DB: Record<SoundId, number> = {
  teclado: -21,
  passos: -18,
  entrega: -13.5,
  erro: -14,
  'precisa-de-voce': -6,
  'onda-concluida': -12,
  'projeto-entregue': -7,
  ambiente: -20,
};

interface Voice {
  readonly bus: SoundBus;
  readonly gain: FakeGain;
  readonly db: number;
  readonly sound: SoundId | undefined;
  readonly sources: (FakeOscillator | FakeBufferSource)[];
}

interface Rig {
  readonly ctx: FakeAudioContext;
  readonly engine: ReturnType<typeof createAudioEngine>;
  readonly createContext: ReturnType<typeof vi.fn<() => AudioContext>>;
  now: () => number;
  advance: (ms: number) => void;
  listener: AudioListenerView;
  voices: () => Voice[];
  of: (sound: SoundId) => Voice[];
  nodes: {
    master: FakeGain;
    limiter: FakeNode;
    level: Record<SoundBus, FakeGain>;
    gate: Record<SoundBus, FakeGain>;
  };
}

function rig(
  options: {
    random?: () => number;
    autoAlerts?: boolean;
    buses?: Partial<Record<SoundBus, boolean>>;
    muted?: boolean;
    volume?: number;
  } = {},
): Rig {
  const ctx = new FakeAudioContext();
  let now = 1_000_000;
  const createContext = vi.fn<() => AudioContext>(() => ctx.asContext());
  const engine = createAudioEngine({
    clock: { now: () => now },
    random: options.random ?? (() => 0),
    settings: {
      volume: options.volume ?? 0.7,
      muted: options.muted ?? false,
      buses: { ui: true, cena: true, ambiente: false, ...options.buses },
    },
    autoAlerts: options.autoAlerts ?? true,
    createContext,
  });
  const nodeOf = (i: number): FakeGain => ctx.nodes[i] as FakeGain;
  // Creation order of the graph: destination, master, limiter, then (level, gate) for ui, cena, ambiente.
  const nodes = {
    get master() {
      return nodeOf(1);
    },
    get limiter() {
      return must(ctx.nodes[2]);
    },
    get level() {
      return { ui: nodeOf(3), cena: nodeOf(5), ambiente: nodeOf(7) };
    },
    get gate() {
      return { ui: nodeOf(4), cena: nodeOf(6), ambiente: nodeOf(8) };
    },
  };
  const classify = (bus: SoundBus, db: number): SoundId | undefined => {
    const candidates = (Object.keys(LEVEL_DB) as SoundId[]).filter((id) => {
      const expected = LEVEL_DB[id];
      if (id === 'teclado') return bus === 'cena' && db <= expected + 0.05 && db >= expected - 6.05;
      return Math.abs(db - expected) < 0.05;
    });
    return candidates[0];
  };
  const voices = (): Voice[] => {
    if (ctx.nodes.length < 9) return [];
    const levels = Object.entries(nodes.level) as [SoundBus, FakeGain][];
    return ctx.all<FakeGain>('gain').flatMap((g) => {
      const level = levels.find(([, l]) => l === g.outputs[0]);
      if (!level) return [];
      const db = 20 * Math.log10(g.gain.value);
      const sources = ctx.sources().filter((s) => ctx.path(s).includes(g));
      return [{ bus: level[0], gain: g, db, sound: classify(level[0], db), sources }];
    });
  };
  return {
    ctx,
    engine,
    createContext,
    now: () => now,
    advance: (ms) => {
      now += ms;
      ctx.currentTime += ms / 1000;
    },
    listener: { center: { x: 0, y: 0 }, isVisible: () => true },
    voices,
    of: (sound) => voices().filter((v) => v.sound === sound),
    nodes: nodes,
  };
}

const key = (agentId: string, x = 0, y = 0): SimEvent => ({ type: 'keypress', agentId, x, y });
const step = (agentId: string, foot: 'left' | 'right' = 'left'): SimEvent => ({
  type: 'footstep',
  agentId,
  foot,
  x: 0,
  y: 0,
});
const status = (
  agentId: string,
  from: SimEvent extends never ? never : string | null,
  to: string,
): SimEvent => ({ type: 'status', agentId, from, to }) as SimEvent;
const delivered = (id = 'd1'): SimEvent => ({
  type: 'delivered',
  agentId: 'sub',
  toId: 'lead',
  deliveryId: id,
  x: 0,
  y: 0,
});

async function ready(options: Parameters<typeof rig>[0] = {}): Promise<Rig> {
  const r = rig(options);
  await r.engine.unlock();
  return r;
}

describe('unlock and the graph', () => {
  it('creates nothing and plays nothing before unlock(), without errors', () => {
    const r = rig();
    expect(r.createContext).not.toHaveBeenCalled();
    expect(() => {
      r.engine.handle([key('a'), step('a'), delivered(), status('a', null, 'error')], r.listener);
      r.engine.play('erro');
      r.engine.play('precisa-de-voce', { key: 'k' });
      r.engine.tick();
      r.engine.setMuted(true);
      r.engine.setVolume(0.2);
      r.engine.setBusEnabled('cena', false);
      r.engine.setSceneActive(true);
      r.engine.setWindowFocused(false);
      r.engine.setTimeScale(4);
      r.engine.silenceNeedsYou();
    }).not.toThrow();
    expect(r.createContext).not.toHaveBeenCalled();
    expect(r.ctx.nodes).toHaveLength(1); // only the destination of the fake
  });

  it('unlock() creates the context through the injected factory once and resumes it', async () => {
    const r = rig();
    await Promise.all([r.engine.unlock(), r.engine.unlock()]);
    await r.engine.unlock();
    expect(r.createContext).toHaveBeenCalledTimes(1);
    expect(r.ctx.state).toBe('running');
    expect(r.ctx.resumeCalls).toBe(1);
  });

  it('builds source buses, master and limiter with the numbers of sounds.json', async () => {
    const r = await ready();
    const { master, limiter, level, gate } = r.nodes;
    expect(master.gain.value).toBeCloseTo(0.7, 9);
    const lim = limiter as unknown as {
      threshold: { value: number };
      knee: { value: number };
      ratio: { value: number };
      attack: { value: number };
      release: { value: number };
    };
    expect([
      lim.threshold.value,
      lim.knee.value,
      lim.ratio.value,
      lim.attack.value,
      lim.release.value,
    ]).toEqual([-6, 6, 12, 0.003, 0.15]);
    expect(level.ui.gain.value).toBeCloseTo(1, 9);
    expect(level.cena.gain.value).toBeCloseTo(dbToGain(-4), 9);
    expect(level.ambiente.gain.value).toBeCloseTo(dbToGain(-6), 9);
    // level -> gate -> master -> limiter -> destination
    for (const bus of ['ui', 'cena', 'ambiente'] as const) {
      expect(r.ctx.pathKinds(level[bus])).toEqual([
        'gain',
        'gain',
        'gain',
        'compressor',
        'destination',
      ]);
    }
    expect([gate.ui.gain.value, gate.cena.gain.value, gate.ambiente.gain.value]).toEqual([1, 1, 0]);
    // Noise buffers: white, pink, brown, 2 s each, created once.
    expect(r.ctx.buffers.map((b) => b.length)).toEqual([96000, 96000, 96000]);
  });

  it('a context that fails to start leaves the engine silent and does not throw', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const engine = createAudioEngine({
      clock: { now: () => 0 },
      random: () => 0,
      settings: { volume: 0.7, muted: false, buses: { ui: true, cena: true, ambiente: false } },
      autoAlerts: true,
      createContext: () => {
        throw new Error('no audio device');
      },
    });
    await expect(engine.unlock()).resolves.toBeUndefined();
    expect(() => {
      engine.play('erro');
    }).not.toThrow();
    expect(warn).toHaveBeenCalled();
  });

  it('uses only the injected clock and random (no Date.now, no Math.random)', async () => {
    const date = vi.spyOn(Date, 'now');
    const math = vi.spyOn(Math, 'random');
    const r = await ready({ random: mulberry32(3), buses: { ambiente: true } });
    r.engine.setSceneActive(true);
    r.engine.handle([key('a'), step('a'), delivered(), status('a', null, 'needs-you')], r.listener);
    r.advance(31000);
    r.engine.tick();
    r.engine.destroy();
    expect(date).not.toHaveBeenCalled();
    expect(math).not.toHaveBeenCalled();
  });

  it('is deterministic: same seed and same events give the same nodes and parameters', async () => {
    const run = async (): Promise<unknown[]> => {
      const r = await ready({ random: mulberry32(11) });
      for (let i = 0; i < 20; i++) {
        r.engine.handle([key('a', i), step('a', i % 2 ? 'left' : 'right')], r.listener);
        r.advance(90);
      }
      return r.ctx
        .sources()
        .map((s) => [
          s.kind,
          s.starts,
          s.stops,
          s instanceof FakeOscillator ? [s.type, s.frequency.timeline(), s.detune.value] : s.starts,
        ]);
    };
    expect(await run()).toEqual(await run());
  });
});

describe('teclado', () => {
  it('plays one key per keypress event on the cena bus', async () => {
    const r = await ready();
    r.engine.handle([key('a', 1, 1)], r.listener);
    expect(r.of('teclado')).toHaveLength(1);
    expect(r.of('teclado')[0]?.bus).toBe('cena');
    r.engine.handle([key('a', 1, 1), key('a', 1, 1)], r.listener);
    expect(r.of('teclado')).toHaveLength(3);
  });

  it('is silent for agents outside the visible area', async () => {
    const r = await ready();
    r.listener = { center: { x: 0, y: 0 }, isVisible: (id) => id === 'seen' };
    r.engine.handle([key('hidden'), key('seen')], r.listener);
    expect(r.of('teclado')).toHaveLength(1);
  });

  it('only the 4 typists nearest to the camera center are audible', async () => {
    const r = await ready();
    const typists = ['a', 'b', 'c', 'd', 'e', 'f'];
    // distance grows with the index: f is the farthest, a the nearest
    r.engine.handle(
      typists.map((id, i) => key(id, i + 1, 0)),
      r.listener,
    );
    expect(r.of('teclado')).toHaveLength(4);
    r.engine.handle([key('f', 6, 0)], r.listener);
    expect(r.of('teclado')).toHaveLength(4); // far typist still silent
    r.engine.handle([key('d', 4, 0)], r.listener);
    expect(r.of('teclado')).toHaveLength(5);
    // The camera moves next to the far typists: now f is among the nearest.
    r.listener = { center: { x: 6, y: 0 }, isVisible: () => true };
    r.engine.handle([key('f', 6, 0)], r.listener);
    expect(r.of('teclado')).toHaveLength(6);
  });

  it('drops 3 dB each time the audible typists double (1 = 0, 2 = -3, 4 = -6)', async () => {
    const r = await ready();
    const levels = (n: number, audible = n): number => {
      const before = r.voices().length;
      r.engine.handle(
        Array.from({ length: n }, (_, i) => key(`t${String(n)}-${String(i)}`, i + 1, 0)),
        r.listener,
      );
      const added = r.voices().slice(before);
      expect(added).toHaveLength(audible);
      return added[0]?.db ?? NaN;
    };
    // Each group is a fresh crowd: wait until the previous typists stop typing (1.5 s window).
    expect(levels(1)).toBeCloseTo(-21, 6);
    r.advance(2000);
    expect(levels(2)).toBeCloseTo(-21 - 3, 6);
    r.advance(2000);
    expect(levels(4)).toBeCloseTo(-21 - 6, 6);
    r.advance(2000);
    expect(levels(9, 4)).toBeCloseTo(-21 - 6, 6); // 9 typists: only 4 sound, still -6 dB
  });

  it('a typist that stops for longer than 1.5 s no longer counts for the crowd', async () => {
    const r = await ready();
    r.engine.handle([key('a', 1, 0), key('b', 2, 0)], r.listener);
    for (const v of r.voices()) expect(v.db).toBeCloseTo(-24, 6);
    r.advance(2000);
    r.engine.handle([key('a', 1, 0)], r.listener);
    expect(r.voices().at(-1)?.db).toBeCloseTo(-21, 6);
  });

  it('keeps at most 6 simultaneous keys: the 7th steals the oldest, which is faded out and stopped', async () => {
    const r = await ready();
    r.engine.handle(
      Array.from({ length: 7 }, () => key('a')),
      r.listener,
    );
    const keys = r.of('teclado');
    expect(keys).toHaveLength(7); // all started; the first one was cut right away
    const first = keys[0];
    const lastStops = first?.sources.map((s) => s.stopTime ?? -1) ?? [];
    for (const stop of lastStops) expect(stop).toBeCloseTo(r.ctx.currentTime + 0.008, 9);
    const survivors = keys.slice(1).flatMap((v) => v.sources.map((s) => s.stopTime ?? -1));
    for (const stop of survivors) expect(stop).toBeGreaterThan(r.ctx.currentTime + 0.01);
  });
});

describe('passos', () => {
  it('alternates the variant by foot: left is the 520 Hz body, right the 460 Hz one', async () => {
    const r = await ready();
    r.engine.handle([step('a', 'left'), step('a', 'right'), step('a', 'left')], r.listener);
    const bodies = r.of('passos').map((v) => {
      const noise = must(v.sources.find((s) => s instanceof FakeBufferSource));
      return Math.round((r.ctx.path(noise)[1] as FakeBiquad).frequency.value * 2 ** (80 / 1200));
    });
    expect(bodies).toEqual([520, 460, 520]);
  });

  it('only visible agents make steps, at most 4 at once on the same sound', async () => {
    const r = await ready();
    r.listener = { center: { x: 0, y: 0 }, isVisible: (id) => id !== 'far' };
    r.engine.handle([step('far')], r.listener);
    expect(r.of('passos')).toHaveLength(0);
    r.engine.handle(
      Array.from({ length: 5 }, () => step('near')),
      r.listener,
    );
    expect(r.of('passos')).toHaveLength(5);
    expect(r.of('passos')[0]?.sources[0]?.stopTime).toBeCloseTo(r.ctx.currentTime + 0.008, 9);
  });
});

describe('entrega', () => {
  it('plays on delivered, with a cooldown of 300 ms, even for an agent out of view', async () => {
    const r = await ready();
    r.listener = { center: { x: 0, y: 0 }, isVisible: () => false };
    r.engine.handle([delivered('1')], r.listener);
    expect(r.of('entrega')).toHaveLength(1);
    r.advance(299);
    r.engine.handle([delivered('2')], r.listener);
    expect(r.of('entrega')).toHaveLength(1);
    r.advance(1);
    r.engine.handle([delivered('3')], r.listener);
    expect(r.of('entrega')).toHaveLength(2);
  });

  it('keeps 2 voices: the third delivery steals the oldest', async () => {
    const r = await ready();
    r.engine.handle([delivered('1')], r.listener);
    r.advance(300);
    r.engine.handle([delivered('2')], r.listener);
    r.advance(300);
    r.engine.handle([delivered('3')], r.listener);
    const all = r.of('entrega');
    expect(all).toHaveLength(3);
    expect(all[0]?.sources[0]?.stopTime).toBeCloseTo(r.ctx.currentTime + 0.008, 9);
  });
});

describe('erro', () => {
  it('a status going to error plays once and groups errors within 1.5 s', async () => {
    const r = await ready();
    r.engine.handle([status('a', 'working', 'error')], r.listener);
    expect(r.of('erro')).toHaveLength(1);
    expect(r.of('erro')[0]?.bus).toBe('ui');
    r.advance(1499);
    r.engine.handle([status('b', 'working', 'error')], r.listener);
    expect(r.of('erro')).toHaveLength(1);
    r.advance(1);
    r.engine.handle([status('c', 'working', 'error')], r.listener);
    expect(r.of('erro')).toHaveLength(2);
  });

  it('is rejected (not stolen) while the previous one is still playing', async () => {
    const r = await ready();
    r.engine.play('erro');
    r.advance(100);
    r.engine.play('erro');
    expect(r.of('erro')).toHaveLength(1);
    expect(r.of('erro')[0]?.sources.every((s) => (s.stopTime ?? 0) > r.ctx.currentTime + 0.1)).toBe(
      true,
    );
  });

  it('without autoAlerts the status events are ignored but the host can play it', async () => {
    const r = await ready({ autoAlerts: false });
    r.engine.handle(
      [status('a', 'working', 'error'), status('a', 'working', 'needs-you')],
      r.listener,
    );
    expect(r.voices()).toHaveLength(0);
    r.engine.play('erro');
    expect(r.of('erro')).toHaveLength(1);
  });
});

describe('precisa-de-voce', () => {
  it('a status going to needs-you plays the chime on ui at -6 dB', async () => {
    const r = await ready();
    r.engine.handle([status('a', 'working', 'needs-you')], r.listener);
    const chime = r.of('precisa-de-voce');
    expect(chime).toHaveLength(1);
    expect(chime[0]?.bus).toBe('ui');
  });

  it('ducks the cena bus by 10 dB: attack 40 ms, hold 900 ms, release 400 ms (linear ramps)', async () => {
    const r = await ready();
    r.advance(5000);
    const t = r.ctx.currentTime;
    const base = dbToGain(-4);
    r.engine.handle([status('a', 'working', 'needs-you')], r.listener);
    const param = r.nodes.level.cena.gain;
    const low = base * dbToGain(-10);
    const timeline = param.timeline();
    expect(timeline.map((e) => e[0])).toEqual(['set', 'linear', 'set', 'linear']);
    expect(timeline[0]?.[1]).toBeCloseTo(base, 9);
    expect(timeline[1]?.[1]).toBeCloseTo(low, 9);
    expect(timeline[1]?.[2]).toBeCloseTo(t + 0.04, 9);
    expect(timeline[2]?.[1]).toBeCloseTo(low, 9);
    expect(timeline[2]?.[2]).toBeCloseTo(t + 0.04 + 0.9, 9);
    expect(timeline[3]?.[1]).toBeCloseTo(base, 9);
    expect(timeline[3]?.[2]).toBeCloseTo(t + 0.04 + 0.9 + 0.4, 9);
    // The other buses are not ducked.
    expect(r.nodes.level.ui.gain.events).toHaveLength(0);
  });

  it('coalesces requests within 2 s and has a 10 s cooldown between new calls', async () => {
    const r = await ready();
    r.engine.handle([status('a', null, 'needs-you')], r.listener);
    r.advance(1000);
    r.engine.handle([status('b', null, 'needs-you')], r.listener);
    expect(r.of('precisa-de-voce')).toHaveLength(1);
    r.advance(8999); // 9.999 s after the first
    r.engine.handle([status('c', null, 'needs-you')], r.listener);
    expect(r.of('precisa-de-voce')).toHaveLength(1);
    r.advance(1);
    r.engine.handle([status('d', null, 'needs-you')], r.listener);
    expect(r.of('precisa-de-voce')).toHaveLength(2);
  });

  it('repeats every 30 s at most 2 times while the agent stays in needs-you, then goes silent', async () => {
    const r = await ready();
    r.engine.handle([status('a', null, 'needs-you')], r.listener);
    const chimes = (): number => r.of('precisa-de-voce').length;
    expect(chimes()).toBe(1);
    r.advance(29_999);
    r.engine.tick();
    expect(chimes()).toBe(1);
    r.advance(1);
    r.engine.tick();
    expect(chimes()).toBe(2);
    r.advance(30_000);
    r.engine.tick();
    expect(chimes()).toBe(3);
    r.advance(30_000);
    r.engine.tick();
    r.advance(300_000);
    r.engine.tick();
    expect(chimes()).toBe(3);
  });

  it('stops repeating when the agent leaves needs-you, leaves the office, or the user silences it', async () => {
    const r = await ready();
    r.engine.handle([status('a', null, 'needs-you')], r.listener);
    r.advance(15_000);
    r.engine.handle([status('a', 'needs-you', 'working')], r.listener);
    r.advance(40_000);
    r.engine.tick();
    expect(r.of('precisa-de-voce')).toHaveLength(1);

    r.engine.handle([status('b', null, 'needs-you')], r.listener);
    r.engine.handle([{ type: 'left', agentId: 'b' }], r.listener);
    r.advance(40_000);
    r.engine.tick();
    expect(r.of('precisa-de-voce')).toHaveLength(2);

    r.engine.handle([status('c', null, 'needs-you')], r.listener);
    r.engine.silenceNeedsYou('c');
    r.advance(40_000);
    r.engine.tick();
    expect(r.of('precisa-de-voce')).toHaveLength(3);

    r.engine.handle([status('d', null, 'needs-you')], r.listener);
    r.engine.silenceNeedsYou();
    r.advance(40_000);
    r.engine.tick();
    expect(r.of('precisa-de-voce')).toHaveLength(4);
  });

  it('repeats of requests that fall within 2 s of each other share one chime', async () => {
    const r = await ready();
    r.engine.handle([status('a', null, 'needs-you')], r.listener);
    r.advance(1500);
    r.engine.handle([status('b', null, 'needs-you')], r.listener);
    expect(r.of('precisa-de-voce')).toHaveLength(1);
    r.advance(28_500);
    r.engine.tick();
    expect(r.of('precisa-de-voce')).toHaveLength(2);
    r.advance(1500);
    r.engine.tick();
    expect(r.of('precisa-de-voce')).toHaveLength(2);
  });

  it('the host can request it with a key: repeats follow the key and silenceNeedsYou(key) stops them', async () => {
    const r = await ready({ autoAlerts: false });
    r.engine.play('precisa-de-voce', { key: 'req-1' });
    r.engine.play('precisa-de-voce', { key: 'req-1' });
    expect(r.of('precisa-de-voce')).toHaveLength(1);
    r.advance(30_000);
    r.engine.tick();
    expect(r.of('precisa-de-voce')).toHaveLength(2);
    r.engine.silenceNeedsYou('req-1');
    r.advance(30_000);
    r.engine.tick();
    expect(r.of('precisa-de-voce')).toHaveLength(2);
  });
});

describe('host sounds', () => {
  it('onda-concluida has a cooldown of 2 s', async () => {
    const r = await ready();
    r.engine.play('onda-concluida');
    r.advance(1999);
    r.engine.play('onda-concluida');
    expect(r.of('onda-concluida')).toHaveLength(1);
    r.advance(1);
    r.engine.play('onda-concluida');
    expect(r.of('onda-concluida')).toHaveLength(2);
  });

  it('projeto-entregue has a cooldown of 10 s and a single voice that is never stolen', async () => {
    const r = await ready();
    r.engine.play('projeto-entregue');
    r.advance(1000);
    r.engine.play('projeto-entregue');
    expect(r.of('projeto-entregue')).toHaveLength(1);
    r.advance(9000);
    r.engine.play('projeto-entregue');
    expect(r.of('projeto-entregue')).toHaveLength(2);
  });
});

describe('window focus and replay speed', () => {
  it('an unfocused window silences cena and ambiente but not ui', async () => {
    const r = await ready({ buses: { ambiente: true } });
    r.engine.setWindowFocused(false);
    expect(
      [r.nodes.gate.ui, r.nodes.gate.cena, r.nodes.gate.ambiente].map(
        (g) => g.gain.timeline().at(-1)?.[1],
      ),
    ).toEqual([
      undefined,
      0,
      undefined, // the ambiente gate was already closed (scene not active yet)
    ]);
    r.engine.handle([key('a'), step('a'), delivered()], r.listener);
    expect(r.of('teclado')).toHaveLength(0);
    expect(r.of('passos')).toHaveLength(0);
    expect(r.of('entrega')).toHaveLength(0);
    r.engine.handle([status('a', null, 'error')], r.listener);
    r.engine.play('onda-concluida');
    expect(r.of('erro')).toHaveLength(1);
    expect(r.of('onda-concluida')).toHaveLength(1);
    r.engine.setWindowFocused(true);
    expect(r.nodes.gate.cena.gain.timeline().at(-1)?.[1]).toBe(1);
    r.engine.handle([key('a')], r.listener);
    expect(r.of('teclado')).toHaveLength(1);
  });

  it('above 2x only ui plays; at 2x the scene still does', async () => {
    const r = await ready();
    r.engine.setTimeScale(2);
    r.engine.handle([key('a'), step('a'), delivered()], r.listener);
    expect(r.voices()).toHaveLength(3);
    r.engine.setTimeScale(2.5);
    r.advance(1000);
    r.engine.handle([key('a'), step('a'), delivered('2')], r.listener);
    expect(r.voices()).toHaveLength(3);
    r.engine.handle([status('a', null, 'error')], r.listener);
    expect(r.of('erro')).toHaveLength(1);
    r.engine.setTimeScale(1);
    r.engine.handle([key('a')], r.listener);
    expect(r.of('teclado')).toHaveLength(2);
  });
});

describe('mute, volume and bus switches', () => {
  it('get() reflects the settings; changes ramp without a click (cancel, hold current, ramp)', async () => {
    const r = await ready();
    const t = r.ctx.currentTime;
    r.engine.setVolume(0.3);
    expect(r.engine.get()).toEqual({
      volume: 0.3,
      muted: false,
      buses: { ui: true, cena: true, ambiente: false },
    });
    const master = r.nodes.master.gain;
    expect(master.events.map((e) => e.type)).toEqual(['cancel', 'set', 'linear']);
    expect(master.events[1]).toEqual({ type: 'set', value: 0.7, time: t });
    expect(master.events[2]?.value).toBeCloseTo(0.3, 9);
    expect(master.events[2]?.time).toBeGreaterThan(t);
    expect(master.events[2]?.time).toBeLessThan(t + 0.1);

    r.engine.setMuted(true);
    expect(r.engine.get().muted).toBe(true);
    expect(master.events.at(-1)?.value).toBe(0);
    r.engine.setMuted(false);
    expect(master.events.at(-1)?.value).toBeCloseTo(0.3, 9);
  });

  it('volume is clamped to 0..1 and NaN is ignored', async () => {
    const r = await ready();
    r.engine.setVolume(5);
    expect(r.engine.get().volume).toBe(1);
    r.engine.setVolume(-1);
    expect(r.engine.get().volume).toBe(0);
    r.engine.setVolume(Number.NaN);
    expect(r.engine.get().volume).toBe(0);
  });

  it('while muted nothing is started; unmuting brings the sound back', async () => {
    const r = await ready();
    r.engine.setMuted(true);
    r.engine.handle([key('a'), delivered()], r.listener);
    r.engine.play('onda-concluida');
    expect(r.voices()).toHaveLength(0);
    r.engine.setMuted(false);
    r.engine.play('onda-concluida');
    expect(r.of('onda-concluida')).toHaveLength(1);
  });

  it('a disabled bus is gated (ramp to 0) and starts nothing; ui can be turned off too', async () => {
    const r = await ready();
    r.engine.setBusEnabled('cena', false);
    expect(r.engine.get().buses.cena).toBe(false);
    expect(r.nodes.gate.cena.gain.events.map((e) => e.type)).toEqual(['cancel', 'set', 'linear']);
    r.engine.handle([key('a'), step('a'), delivered()], r.listener);
    expect(r.voices()).toHaveLength(0);
    r.engine.setBusEnabled('ui', false);
    r.engine.play('erro');
    expect(r.voices()).toHaveLength(0);
    r.engine.setBusEnabled('ui', true);
    r.engine.setBusEnabled('cena', true);
    r.engine.play('erro');
    r.engine.handle([key('a')], r.listener);
    expect(r.voices()).toHaveLength(2);
  });

  it('settings changed before unlock() are applied to the graph', async () => {
    const r = rig();
    r.engine.setVolume(0.2);
    r.engine.setBusEnabled('cena', false);
    await r.engine.unlock();
    expect(r.nodes.master.gain.value).toBeCloseTo(0.2, 9);
    expect(r.nodes.gate.cena.gain.value).toBe(0);
  });
});

describe('ambiente', () => {
  const ambient = (r: Rig): Voice[] => r.of('ambiente');

  it('needs the bus on, the scene active, focus and 1x: then it fades in over 4 s', async () => {
    const r = await ready();
    r.engine.setSceneActive(true);
    r.engine.tick();
    expect(ambient(r)).toHaveLength(0); // bus off by default

    r.engine.setBusEnabled('ambiente', true);
    r.engine.setSceneActive(false);
    r.engine.tick();
    expect(ambient(r)).toHaveLength(0);

    r.engine.setSceneActive(true);
    r.engine.setWindowFocused(false);
    r.engine.tick();
    expect(ambient(r)).toHaveLength(0);

    r.engine.setWindowFocused(true);
    r.engine.setTimeScale(1.5);
    r.engine.tick();
    expect(ambient(r)).toHaveLength(0);

    r.engine.setTimeScale(1);
    r.engine.tick();
    expect(ambient(r)).toHaveLength(1);
    const sources = ambient(r)[0]?.sources ?? [];
    expect(sources).toHaveLength(3);
    // brown noise (looped) + two sines, each with a 4 s linear attack
    const envelope = r.ctx
      .path(sources[0] as FakeBufferSource)
      .find((n, i) => i > 0 && n.kind === 'gain') as FakeGain;
    expect(envelope.gain.timeline()[1]).toEqual(['linear', 1, r.ctx.currentTime + 4]);
  });

  it('runs a 16 s cycle every 12 s (4 s crossfade) with a fresh noise buffer for each cycle', async () => {
    const r = await ready({ buses: { ambiente: true } });
    r.engine.setSceneActive(true);
    r.engine.tick();
    const buffers = r.ctx.buffers.length; // 3 shared + 1 for this cycle
    expect(buffers).toBe(4);
    r.advance(11_000);
    r.engine.tick();
    expect(ambient(r)).toHaveLength(1);
    r.advance(950); // 11.95 s: inside the lookahead of the next cycle
    r.engine.tick();
    expect(ambient(r)).toHaveLength(2);
    expect(r.ctx.buffers).toHaveLength(5);
    const second = ambient(r)[1]?.sources[1] as FakeOscillator;
    expect(second.starts[0]?.when).toBeCloseTo(r.ctx.currentTime + 0.05, 6);
    r.engine.tick();
    expect(ambient(r)).toHaveLength(2); // no duplicate start
  });

  it('leaving the conditions fades the loop out and entering again restarts it', async () => {
    const r = await ready({ buses: { ambiente: true } });
    r.engine.setSceneActive(true);
    r.engine.tick();
    const before = ambient(r)[0]?.sources ?? [];
    r.engine.setWindowFocused(false);
    for (const s of before) expect(s.stopTime).toBeCloseTo(r.ctx.currentTime + 0.25, 9);
    r.engine.tick();
    expect(ambient(r)).toHaveLength(1); // nothing new while unfocused
    r.engine.setWindowFocused(true);
    r.engine.tick();
    expect(ambient(r)).toHaveLength(2);
  });

  it('the global mute and replay speed stop it too', async () => {
    const r = await ready({ buses: { ambiente: true } });
    r.engine.setSceneActive(true);
    r.engine.tick();
    r.engine.setMuted(true);
    expect(ambient(r)[0]?.sources[0]?.stopTime).toBeCloseTo(r.ctx.currentTime + 0.25, 9);
    r.engine.setMuted(false);
    r.engine.tick();
    r.engine.setTimeScale(2);
    expect(ambient(r)[1]?.sources[0]?.stopTime).toBeCloseTo(r.ctx.currentTime + 0.25, 9);
  });
});

describe('destroy', () => {
  it('closes the context and makes everything inert', async () => {
    const r = await ready();
    r.engine.destroy();
    r.engine.destroy();
    expect(r.ctx.closeCalls).toBe(1);
    const nodes = r.ctx.nodes.length;
    r.engine.handle([key('a')], r.listener);
    r.engine.play('erro');
    r.engine.tick();
    await r.engine.unlock();
    expect(r.ctx.nodes).toHaveLength(nodes);
    expect(r.createContext).toHaveBeenCalledTimes(1);
    expect(r.engine.get().volume).toBe(0.7);
  });

  it('destroy before unlock never creates a context', async () => {
    const r = rig();
    r.engine.destroy();
    await r.engine.unlock();
    expect(r.createContext).not.toHaveBeenCalled();
  });
});
