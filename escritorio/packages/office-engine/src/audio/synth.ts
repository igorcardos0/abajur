// Recipe → Web Audio nodes, 1:1 (sons.md §4):
//   source → filter → envelope gain → layer gain → sound gain → (bus, owned by the engine)
// Oscillators: one OscillatorNode per note (own filter and envelope). Noise: AudioBufferSourceNode over a shared
// noise buffer with a random offset. Every source is stopped at the end of its envelope (A + D + H + R).

import type { Random } from '../internal/contracts.ts';

import type { NoiseSource } from './noise.ts';
import {
  dbToGain,
  envelopeSeconds,
  type Curve,
  type EnvelopeSpec,
  type FilterSpec,
  type LayerSpec,
  type NoiseColor,
  type OscillatorSource,
  type RampSpec,
  type SoundRecipe,
  type VariantSpec,
} from './recipes.ts';

/** Exponential ramps cannot reach 0: sons.md §4 uses this floor in place of 0. */
export const EXP_FLOOR = 0.0001;

const FALLBACK_FREQUENCY_HZ = 440;

export interface SynthContext {
  readonly ctx: AudioContext;
  readonly random: Random;
  /** Noise buffer of a color (shared, or a fresh one for the ambient cycle). */
  readonly noise: (color: NoiseColor) => NoiseSource;
}

export interface VoiceRequest {
  readonly variant: VariantSpec;
  /** AudioContext time at which the voice starts (already includes the start jitter). */
  readonly startTime: number;
  /** Randomized pitch: added to the oscillators' detune; on noise it scales the filter frequency. */
  readonly pitchCents: number;
  /** Everything added to the sound gain besides the recipe's own `gainDb`: randomization, crowd. */
  readonly extraGainDb: number;
}

export interface SynthVoice {
  /** AudioContext time at which the last source stops. */
  readonly endTime: number;
  /** Fades the voice out and stops it early (voice stealing, ambient leaving). */
  cancel(at: number, fadeSeconds: number): void;
}

function rampTo(param: AudioParam, curve: Curve, value: number, time: number): void {
  if (curve === 'exponential') param.exponentialRampToValueAtTime(value, time);
  else param.linearRampToValueAtTime(value, time);
}

/** ADSR + hold on a GainNode, in the exact sequence of sons.md §4. Returns the end time. */
export function scheduleEnvelope(param: AudioParam, env: EnvelopeSpec, t0: number): number {
  const attack = env.attackMs / 1000;
  const decay = env.decayMs / 1000;
  const hold = env.holdMs / 1000;
  const release = env.releaseMs / 1000;
  const exponential = env.curve === 'exponential';
  const sustain = exponential ? Math.max(env.sustain, EXP_FLOOR) : env.sustain;
  const floor = exponential ? EXP_FLOOR : 0;
  param.setValueAtTime(0, t0);
  param.linearRampToValueAtTime(1, t0 + attack);
  rampTo(param, env.curve, sustain, t0 + attack + decay);
  param.setValueAtTime(sustain, t0 + attack + decay + hold);
  rampTo(param, env.curve, floor, t0 + attack + decay + hold + release);
  param.setValueAtTime(0, t0 + attack + decay + hold + release);
  return t0 + attack + decay + hold + release;
}

/** Frequency of a parameter with an optional ramp that starts at `t0`. `scale` multiplies every value. */
function scheduleFrequency(
  param: AudioParam,
  hz: number,
  ramp: RampSpec | undefined,
  t0: number,
  scale: number,
): void {
  if (ramp === undefined) {
    param.value = hz * scale;
    return;
  }
  param.setValueAtTime(hz * scale, t0);
  rampTo(param, ramp.curve, ramp.toHz * scale, t0 + ramp.durationMs / 1000);
}

function createFilter(
  ctx: AudioContext,
  spec: FilterSpec,
  t0: number,
  scale: number,
): BiquadFilterNode {
  const filter = ctx.createBiquadFilter();
  filter.type = spec.type;
  filter.Q.value = spec.q;
  filter.gain.value = spec.gainDb ?? 0;
  scheduleFrequency(filter.frequency, spec.frequencyHz, spec.frequencyRamp, t0, scale);
  return filter;
}

interface NoteTime {
  readonly startMs: number;
  readonly frequencyHz: number | undefined;
}

function createOscillator(
  ctx: AudioContext,
  source: OscillatorSource,
  frequencyHz: number,
  t0: number,
  pitchCents: number,
): OscillatorNode {
  const osc = ctx.createOscillator();
  osc.type = source.waveform;
  scheduleFrequency(osc.frequency, frequencyHz, source.frequencyRamp, t0, 1);
  osc.detune.value = (source.detuneCents ?? 0) + pitchCents;
  osc.start(t0);
  return osc;
}

function createNoiseNode(
  sc: SynthContext,
  color: NoiseColor,
  t0: number,
  seconds: number,
): AudioBufferSourceNode {
  const noise = sc.noise(color);
  const node = sc.ctx.createBufferSource();
  node.buffer = noise.buffer;
  if (seconds > noise.loopSeconds) {
    // Longer than the buffer (ambient layers): loop it, starting anywhere inside the loop.
    node.loop = true;
    node.loopStart = 0;
    node.loopEnd = noise.loopSeconds;
    node.start(t0, sc.random() * noise.loopSeconds);
  } else {
    node.start(t0, sc.random() * (noise.loopSeconds - seconds));
  }
  return node;
}

/**
 * Creates the source of one note (started at `t0`) and the filter between it and the envelope. Returns the source
 * so that the caller can stop it.
 */
function createNote(
  sc: SynthContext,
  layer: LayerSpec,
  note: NoteTime,
  t0: number,
  seconds: number,
  pitchCents: number,
  envelope: GainNode,
): AudioScheduledSourceNode {
  const { ctx } = sc;
  const src = layer.source;
  // sons.md §4: the pitch randomization scales the filter frequency of noise; oscillators use their detune.
  const filterScale = src.type === 'noise' ? 2 ** (pitchCents / 1200) : 1;
  const filter =
    layer.filter === undefined ? undefined : createFilter(ctx, layer.filter, t0, filterScale);
  filter?.connect(envelope);
  const head = filter ?? envelope;
  const node =
    src.type === 'noise'
      ? createNoiseNode(sc, src.color, t0, seconds)
      : createOscillator(
          ctx,
          src,
          note.frequencyHz ?? src.frequencyHz ?? FALLBACK_FREQUENCY_HZ,
          t0,
          pitchCents,
        );
  node.connect(head);
  return node;
}

/** Builds and schedules one voice (all layers and notes of a variant) into `out`. */
export function startVoice(
  sc: SynthContext,
  out: AudioNode,
  recipe: SoundRecipe,
  request: VoiceRequest,
): SynthVoice {
  const { ctx } = sc;
  const { variant, startTime, pitchCents } = request;
  const soundGain = ctx.createGain();
  soundGain.gain.value = dbToGain(recipe.gainDb + request.extraGainDb);
  soundGain.connect(out);

  const sources: AudioScheduledSourceNode[] = [];
  let endTime = startTime;

  for (const layer of variant.layers) {
    const layerGain = ctx.createGain();
    layerGain.gain.value = dbToGain(layer.gainDb);
    layerGain.connect(soundGain);
    const notes: readonly NoteTime[] = layer.notes ?? [{ startMs: 0, frequencyHz: undefined }];
    const seconds = envelopeSeconds(layer.envelope);
    for (const note of notes) {
      const t0 = startTime + (layer.startMs + note.startMs) / 1000;
      const envelope = ctx.createGain();
      envelope.gain.value = 0;
      envelope.connect(layerGain);
      const stopAt = scheduleEnvelope(envelope.gain, layer.envelope, t0);
      const node = createNote(sc, layer, note, t0, seconds, pitchCents, envelope);
      node.stop(stopAt);
      sources.push(node);
      endTime = Math.max(endTime, stopAt);
    }
  }

  return {
    endTime,
    cancel(at: number, fadeSeconds: number): void {
      soundGain.gain.cancelScheduledValues(at);
      soundGain.gain.setValueAtTime(soundGain.gain.value, at);
      soundGain.gain.linearRampToValueAtTime(0, at + fadeSeconds);
      for (const s of sources) s.stop(at + fadeSeconds);
    },
  };
}
