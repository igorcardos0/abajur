import { describe, expect, it } from 'vitest';

import { createNoiseSource } from './noise.ts';
import {
  SOUNDS,
  dbToGain,
  type EnvelopeSpec,
  type LayerSpec,
  type NoiseColor,
  type SoundRecipe,
  type VariantSpec,
} from './recipes.ts';
import { scheduleEnvelope, startVoice } from './synth.ts';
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

const T0 = 10;
const PITCH_CENTS = 37;
const EXTRA_DB = -3;

type Timeline = [string, number, number][];

/** Expected automation of the envelope gain, written from the table of sons.md section 4. */
function expectedEnvelope(env: EnvelopeSpec, t0: number): Timeline {
  const A = env.attackMs / 1000;
  const D = env.decayMs / 1000;
  const H = env.holdMs / 1000;
  const R = env.releaseMs / 1000;
  const exp = env.curve === 'exponential';
  const S = exp ? Math.max(env.sustain, 0.0001) : env.sustain;
  const end = exp ? 0.0001 : 0;
  const ramp = exp ? 'exponential' : 'linear';
  return [
    ['set', 0, t0],
    ['linear', 1, t0 + A],
    [ramp, S, t0 + A + D],
    ['set', S, t0 + A + D + H],
    [ramp, end, t0 + A + D + H + R],
    ['set', 0, t0 + A + D + H + R],
  ];
}

const expectTimeline = (actual: Timeline, expected: Timeline): void => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((event, i) => {
    const want = expected[i];
    expect(event[0]).toBe(want?.[0]);
    expect(event[1]).toBeCloseTo(want?.[1] ?? NaN, 9);
    expect(event[2]).toBeCloseTo(want?.[2] ?? NaN, 9);
  });
};

interface Harness {
  readonly ctx: FakeAudioContext;
  readonly out: FakeGain;
  readonly voice: ReturnType<typeof startVoice>;
}

function render(recipe: SoundRecipe, variant: VariantSpec, pitchCents = PITCH_CENTS): Harness {
  const ctx = new FakeAudioContext();
  const random = mulberry32(42);
  const noise = new Map<NoiseColor, ReturnType<typeof createNoiseSource>>();
  const out = ctx.createGain();
  const voice = startVoice(
    {
      ctx: ctx.asContext(),
      random,
      noise: (color) => {
        let n = noise.get(color);
        if (!n) {
          n = createNoiseSource(ctx.asContext(), color, random);
          noise.set(color, n);
        }
        return n;
      },
    },
    out as unknown as AudioNode,
    recipe,
    { variant, startTime: T0, pitchCents, extraGainDb: EXTRA_DB },
  );
  return { ctx, out, voice };
}

function layerNotes(layer: LayerSpec): { frequency: number | undefined; startMs: number }[] {
  return (layer.notes ?? [{ startMs: 0, frequencyHz: undefined }]).map((n) => ({
    frequency: n.frequencyHz,
    startMs: n.startMs,
  }));
}

const RECIPES = Object.entries<SoundRecipe>(SOUNDS.sounds);

describe('recipe to nodes mapping (sons.md section 4)', () => {
  it('the JSON has the 8 sounds of the product', () => {
    expect(RECIPES.map(([id]) => id).sort()).toEqual(
      [
        'ambiente',
        'entrega',
        'erro',
        'onda-concluida',
        'passos',
        'precisa-de-voce',
        'projeto-entregue',
        'teclado',
      ].sort(),
    );
  });

  for (const [id, recipe] of RECIPES) {
    for (const variant of recipe.variants) {
      it(`${id}/${variant.id}: every layer and note becomes source, filter, envelope, layer gain, sound gain, bus`, () => {
        const { ctx, out, voice } = render(recipe, variant);
        const sources = ctx.sources();
        const soundGainValue = dbToGain(recipe.gainDb + EXTRA_DB);
        let index = 0;
        let end = T0;

        for (const layer of variant.layers) {
          const src = layer.source;
          for (const note of layerNotes(layer)) {
            const node = sources[index];
            index += 1;
            expect(node, `source #${String(index)} of ${id}/${variant.id}`).toBeDefined();
            if (!node) continue;
            const t0 = T0 + (layer.startMs + note.startMs) / 1000;
            const duration =
              (layer.envelope.attackMs +
                layer.envelope.decayMs +
                layer.envelope.holdMs +
                layer.envelope.releaseMs) /
              1000;
            end = Math.max(end, t0 + duration);

            // Source.
            if (src.type === 'oscillator') {
              expect(node).toBeInstanceOf(FakeOscillator);
              const osc = node as FakeOscillator;
              expect(osc.type).toBe(src.waveform);
              const base = note.frequency ?? src.frequencyHz ?? 440;
              if (src.frequencyRamp) {
                expectTimeline(osc.frequency.timeline(), [
                  ['set', base, t0],
                  [
                    src.frequencyRamp.curve,
                    src.frequencyRamp.toHz,
                    t0 + src.frequencyRamp.durationMs / 1000,
                  ],
                ]);
              } else {
                expect(osc.frequency.value).toBe(base);
                expect(osc.frequency.events).toHaveLength(0);
              }
              expect(osc.detune.value).toBeCloseTo((src.detuneCents ?? 0) + PITCH_CENTS, 9);
              expect(osc.starts).toEqual([{ when: t0, offset: undefined }]);
            } else {
              expect(node).toBeInstanceOf(FakeBufferSource);
              const buf = node as FakeBufferSource;
              expect(buf.buffer?.numberOfChannels).toBe(1);
              expect(buf.starts).toHaveLength(1);
              expect(buf.starts[0]?.when).toBe(t0);
              // Reuse with a random offset that keeps the voice inside the 2 s buffer.
              const offset = buf.starts[0]?.offset ?? -1;
              expect(offset).toBeGreaterThanOrEqual(0);
              if (duration <= (buf.buffer?.duration ?? 0)) {
                expect(offset + duration).toBeLessThanOrEqual((buf.buffer?.duration ?? 0) + 1e-9);
                expect(buf.loop).toBe(false);
              } else {
                expect(buf.loop).toBe(true);
              }
            }
            expect(node.stopTime).toBeCloseTo(t0 + duration, 9);

            // Chain: source, [filter], envelope, layer gain, sound gain, bus.
            const chain: FakeNode[] = ctx.path(node);
            const filtered = layer.filter !== undefined;
            const kinds = chain.map((n) => n.kind);
            expect(kinds.slice(1, filtered ? 6 : 5)).toEqual(
              filtered
                ? ['biquad', 'gain', 'gain', 'gain', 'gain']
                : ['gain', 'gain', 'gain', 'gain'],
            );
            const rest = filtered ? chain.slice(2) : chain.slice(1);
            const [envelope, layerGain, soundGain, bus] = rest as [
              FakeGain,
              FakeGain,
              FakeGain,
              FakeGain,
            ];
            expect(bus).toBe(out);
            expect(soundGain.gain.value).toBeCloseTo(soundGainValue, 12);
            expect(layerGain.gain.value).toBeCloseTo(dbToGain(layer.gainDb), 12);
            expectTimeline(envelope.gain.timeline(), expectedEnvelope(layer.envelope, t0));

            // Filter: type, frequency (scaled by the pitch only on noise), Q as Web Audio takes it, gain, ramp.
            if (layer.filter) {
              const biquad = chain[1] as FakeBiquad;
              const spec = layer.filter;
              const scale = src.type === 'noise' ? 2 ** (PITCH_CENTS / 1200) : 1;
              expect(biquad.type).toBe(spec.type);
              expect(biquad.Q.value).toBe(spec.q);
              expect(biquad.gain.value).toBe(spec.gainDb ?? 0);
              if (spec.frequencyRamp) {
                expectTimeline(biquad.frequency.timeline(), [
                  ['set', spec.frequencyHz * scale, t0],
                  [
                    spec.frequencyRamp.curve,
                    spec.frequencyRamp.toHz * scale,
                    t0 + spec.frequencyRamp.durationMs / 1000,
                  ],
                ]);
              } else {
                expect(biquad.frequency.value).toBeCloseTo(spec.frequencyHz * scale, 9);
              }
            }
          }
        }
        expect(sources).toHaveLength(index);
        expect(voice.endTime).toBeCloseTo(end, 9);
      });
    }
  }

  it('notes of a layer share the layer gain; each has its own oscillator, filter and envelope', () => {
    const recipe = SOUNDS.sounds['onda-concluida'];
    const variant = must(recipe.variants[0]);
    const { ctx } = render(recipe, variant);
    const oscs = ctx.all<FakeOscillator>('oscillator');
    expect(oscs).toHaveLength(6); // 2 layers x 3 notes
    const first = oscs.slice(0, 3).map((o) => ctx.path(o));
    expect(new Set(first.map((p) => p[2])).size).toBe(3); // three envelopes
    expect(new Set(first.map((p) => p[3])).size).toBe(1); // one layer gain
    expect(oscs.slice(0, 3).map((o) => o.frequency.value)).toEqual([392, 493.88, 587.33]);
    expect(oscs.slice(0, 3).map((o) => o.starts[0]?.when)).toEqual([T0, T0 + 0.07, T0 + 0.14]);
  });

  it('teclado: bandpass 3400 Hz Q 1.4 on white noise and a triangle 240 to 140 Hz (exponential)', () => {
    const recipe = SOUNDS.sounds.teclado;
    const variant = must(recipe.variants.find((v) => v.id === 'tecla'));
    const { ctx } = render(recipe, variant, 0);
    const [click, thump] = ctx.sources();
    expect(click).toBeInstanceOf(FakeBufferSource);
    const band = ctx.path(click as FakeBufferSource)[1] as FakeBiquad;
    expect([band.type, band.frequency.value, band.Q.value]).toEqual(['bandpass', 3400, 1.4]);
    const osc = thump as FakeOscillator;
    expect(osc.type).toBe('triangle');
    expect(osc.frequency.timeline()).toEqual([
      ['set', 240, T0 + 0.001],
      ['exponential', 140, T0 + 0.001 + 0.025],
    ]);
  });

  it('erro: A3 and F3 triangle through a 900 Hz lowpass plus a sine octave below, attack 10 ms', () => {
    const recipe = SOUNDS.sounds.erro;
    const { ctx } = render(recipe, must(recipe.variants[0]), 0);
    const oscs = ctx.all<FakeOscillator>('oscillator');
    expect(oscs.map((o) => [o.type, o.frequency.value])).toEqual([
      ['triangle', 220],
      ['triangle', 174.61],
      ['sine', 110],
      ['sine', 87.31],
    ]);
    const path = ctx.path(must(oscs[0]));
    const filter = path[1] as FakeBiquad;
    expect([filter.type, filter.frequency.value, filter.Q.value]).toEqual(['lowpass', 900, 0]);
    const env = (path[2] as FakeGain).gain.timeline();
    expect(env[1]).toEqual(['linear', 1, T0 + 0.01]);
  });

  it('projeto-entregue: the sustained chord uses the linear envelope and starts at 380 ms', () => {
    const recipe = SOUNDS.sounds['projeto-entregue'];
    const { ctx } = render(recipe, must(recipe.variants[0]), 0);
    const chord = ctx
      .all<FakeOscillator>('oscillator')
      .filter((o) => o.starts[0]?.when === T0 + 0.38);
    expect(chord.map((o) => o.frequency.value)).toEqual([261.63, 329.63, 392]);
    const env = (ctx.path(must(chord[0]))[2] as FakeGain).gain.timeline();
    expect(env.map((e) => e[0])).toEqual(['set', 'linear', 'linear', 'set', 'linear', 'set']);
    expect(env[2]?.[1]).toBe(0.5);
    expect(env[2]?.[2]).toBeCloseTo(T0 + 0.38 + 0.15 + 0.3, 9);
    expect(env[3]?.[2]).toBeCloseTo(T0 + 0.38 + 0.15 + 0.3 + 0.4, 9);
  });

  it('ambiente: the long noise layer loops over the buffer; the sines carry the detune', () => {
    const recipe = SOUNDS.sounds.ambiente;
    const { ctx } = render(recipe, must(recipe.variants[0]), 0);
    const noise = must(ctx.all<FakeBufferSource>('buffer-source')[0]);
    expect(noise.loop).toBe(true);
    expect(noise.loopEnd).toBeCloseTo(2, 9);
    expect(noise.stopTime).toBeCloseTo(T0 + 16, 9);
    const sines = ctx.all<FakeOscillator>('oscillator');
    expect(sines.map((o) => [o.frequency.value, o.detune.value])).toEqual([
      [110, 0],
      [164.81, 3],
    ]);
  });

  it('scheduleEnvelope with the exponential curve never targets 0', () => {
    const ctx = new FakeAudioContext();
    const gain = ctx.createGain();
    const end = scheduleEnvelope(
      gain.gain as unknown as AudioParam,
      {
        attackMs: 10,
        decayMs: 100,
        sustain: 0,
        holdMs: 20,
        releaseMs: 50,
        curve: 'exponential',
      },
      1,
    );
    expect(end).toBeCloseTo(1.18, 9);
    const targets = gain.gain.events.filter((e) => e.type === 'exponential').map((e) => e.value);
    expect(targets).toEqual([0.0001, 0.0001]);
  });

  it('cancel() fades the sound gain to 0 and stops every source', () => {
    const recipe = SOUNDS.sounds.entrega;
    const { ctx, voice } = render(recipe, must(recipe.variants[0]));
    voice.cancel(T0 + 0.1, 0.008);
    for (const s of ctx.sources()) expect(s.stopTime).toBeCloseTo(T0 + 0.108, 9);
    const soundGain = ctx.path(ctx.sources()[0] as FakeOscillator).at(-2) as FakeGain;
    const last = soundGain.gain.events.at(-1);
    expect(last?.type).toBe('linear');
    expect(last?.value).toBe(0);
    expect(last?.time).toBeCloseTo(T0 + 0.108, 9);
  });
});
