// Typed view of @escritorio/brand-assets/sounds/sounds.json (schema: sounds.schema.json, rules: docs/design/sons.md).
// The JSON is the source of truth for every number; this file only gives it a type and the dB helper.

import soundsJson from '@escritorio/brand-assets/sounds/sounds.json' with { type: 'json' };

import type { SoundBus, SoundId } from '../api.ts';

export type Curve = 'linear' | 'exponential';
export type NoiseColor = 'white' | 'pink' | 'brown';
export type Range = readonly [number, number];

export interface RampSpec {
  readonly toHz: number;
  readonly durationMs: number;
  readonly curve: Curve;
}

export interface EnvelopeSpec {
  readonly attackMs: number;
  readonly decayMs: number;
  readonly sustain: number;
  readonly holdMs: number;
  readonly releaseMs: number;
  readonly curve: Curve;
}

export interface OscillatorSource {
  readonly type: 'oscillator';
  readonly waveform: OscillatorType;
  readonly frequencyHz?: number;
  readonly detuneCents?: number;
  readonly frequencyRamp?: RampSpec;
}

export interface NoiseSource {
  readonly type: 'noise';
  readonly color: NoiseColor;
}

export interface FilterSpec {
  readonly type: BiquadFilterType;
  readonly frequencyHz: number;
  /** Web Audio Q: resonance in dB for lowpass/highpass, linear Q for the others. */
  readonly q: number;
  readonly gainDb?: number;
  readonly frequencyRamp?: RampSpec;
}

export interface NoteSpec {
  readonly startMs: number;
  readonly frequencyHz: number;
  readonly name?: string;
}

export interface LayerSpec {
  readonly comment?: string;
  readonly source: OscillatorSource | NoiseSource;
  readonly notes?: readonly NoteSpec[];
  readonly startMs: number;
  readonly envelope: EnvelopeSpec;
  readonly filter?: FilterSpec;
  readonly gainDb: number;
}

export interface VariantSpec {
  readonly id: string;
  readonly weight: number;
  readonly layers: readonly LayerSpec[];
}

export interface CrowdSpec {
  readonly maxAudibleSources: number;
  readonly attenuationDbPerDoubling: number;
}

export interface RepeatSpec {
  readonly intervalMs: number;
  readonly maxRepeats: number;
  readonly coalesceWindowMs: number;
}

export interface DuckSpec {
  readonly bus: SoundBus;
  readonly gainDb: number;
  readonly attackMs: number;
  readonly holdMs: number;
  readonly releaseMs: number;
}

export interface SoundRecipe {
  readonly bus: SoundBus;
  readonly priority: number;
  readonly maxVoices: number;
  readonly voiceSteal: 'oldest' | 'quietest' | 'reject';
  readonly cooldownMs: number;
  readonly gainDb: number;
  readonly durationMs: number;
  readonly randomize: {
    readonly pitchCents: Range;
    readonly gainDb: Range;
    readonly startJitterMs: Range;
  };
  readonly variants: readonly VariantSpec[];
  readonly crowd?: CrowdSpec;
  readonly repeat?: RepeatSpec;
  readonly duck?: DuckSpec;
  readonly loop?: { readonly crossfadeMs: number };
}

export interface BusSpec {
  readonly gainDb: number;
  readonly mutedByDefault: boolean;
  readonly muteWhenUnfocused: boolean;
  readonly maxVoices?: number;
}

export interface LimiterSpec {
  readonly thresholdDb: number;
  readonly kneeDb: number;
  readonly ratio: number;
  readonly attackMs: number;
  readonly releaseMs: number;
}

export interface SoundsDocument {
  readonly master: {
    readonly gainDb: number;
    readonly userVolumeDefault: number;
    readonly limiter: LimiterSpec;
  };
  readonly buses: Readonly<Record<SoundBus, BusSpec>>;
  readonly sounds: Readonly<Record<SoundId, SoundRecipe>>;
}

// The JSON is validated against its schema by @escritorio/brand-assets (assets.test.ts); the cast only adds types.
export const SOUNDS = soundsJson as unknown as SoundsDocument;

export const BUS_IDS: readonly SoundBus[] = ['ui', 'cena', 'ambiente'];

/** dB → linear gain (`10 ** (dB / 20)`). */
export const dbToGain = (db: number): number => 10 ** (db / 20);

/** Length of a recipe voice in seconds: A + D + H + R of the envelope (sons.md §4). */
export function envelopeSeconds(env: EnvelopeSpec): number {
  return (env.attackMs + env.decayMs + env.holdMs + env.releaseMs) / 1000;
}
