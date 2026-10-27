// Offline renderer of the sound recipes (sounds/sounds.json) with the same math as the Web Audio nodes:
// OscillatorNode (phase accumulator; square/sawtooth band-limited with PolyBLEP), noise buffers, BiquadFilterNode
// (Web Audio spec coefficients, Q in dB for lowpass/highpass) and GainNode automation
// (setValueAtTime, linearRampToValueAtTime, exponentialRampToValueAtTime).

export type Curve = 'linear' | 'exponential';
export interface Ramp {
  toHz: number;
  durationMs: number;
  curve: Curve;
}
export interface Envelope {
  attackMs: number;
  decayMs: number;
  sustain: number;
  holdMs: number;
  releaseMs: number;
  curve: Curve;
}
export type Source =
  | {
      type: 'oscillator';
      waveform: 'sine' | 'square' | 'sawtooth' | 'triangle';
      frequencyHz?: number;
      detuneCents?: number;
      frequencyRamp?: Ramp;
    }
  | { type: 'noise'; color: 'white' | 'pink' | 'brown' };
export type FilterType =
  'lowpass' | 'highpass' | 'bandpass' | 'lowshelf' | 'highshelf' | 'peaking' | 'notch' | 'allpass';
export interface Filter {
  type: FilterType;
  frequencyHz: number;
  q: number;
  gainDb?: number;
  frequencyRamp?: Ramp;
}
export interface Layer {
  comment?: string;
  source: Source;
  notes?: { startMs: number; frequencyHz: number; name?: string }[];
  startMs: number;
  envelope: Envelope;
  filter?: Filter;
  gainDb: number;
}
export interface Variant {
  id: string;
  weight: number;
  layers: Layer[];
}
export interface SoundRecipe {
  description: string;
  bus: 'ui' | 'cena' | 'ambiente';
  gainDb: number;
  durationMs: number;
  randomize: {
    pitchCents: [number, number];
    gainDb: [number, number];
    startJitterMs: [number, number];
  };
  variants: Variant[];
  loop?: { crossfadeMs: number };
  preview: { durationMs: number; seed: number; events: { atMs: number; variant: string }[] };
}
export interface SoundsDoc {
  sampleRate: number;
  sounds: Record<string, SoundRecipe>;
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const dbToGain = (db: number): number => 10 ** (db / 20);
export const gainToDb = (g: number): number => (g <= 0 ? -Infinity : 20 * Math.log10(g));
const EXP_FLOOR = 1e-4;

/** Value of a ramp at time t (seconds from its start), Web Audio formulas. */
function rampValue(from: number, ramp: Ramp | undefined, t: number): number {
  if (!ramp) return from;
  const d = ramp.durationMs / 1000;
  if (t >= d) return ramp.toHz;
  const k = t / d;
  return ramp.curve === 'linear' ? from + (ramp.toHz - from) * k : from * (ramp.toHz / from) ** k;
}

/** Envelope gain at time t (seconds since note start). */
export function envelopeValue(env: Envelope, t: number): number {
  const a = env.attackMs / 1000;
  const d = env.decayMs / 1000;
  const h = env.holdMs / 1000;
  const r = env.releaseMs / 1000;
  const exp = env.curve === 'exponential';
  const s = exp ? Math.max(env.sustain, EXP_FLOOR) : env.sustain;
  if (t < 0) return 0;
  if (t < a) return a === 0 ? 1 : t / a; // linearRampToValueAtTime(1)
  let x = t - a;
  if (x < d) return exp ? (s / 1) ** (x / d) : 1 + (s - 1) * (x / d);
  x -= d;
  if (x < h) return s;
  x -= h;
  if (x < r) return exp ? s * (EXP_FLOOR / s) ** (x / r) : s * (1 - x / r);
  return 0; // setValueAtTime(0) at the end
}

export function envelopeLength(env: Envelope): number {
  return (env.attackMs + env.decayMs + env.holdMs + env.releaseMs) / 1000;
}

function polyBlep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private readonly type: FilterType;
  private readonly sampleRate: number;

  constructor(type: FilterType, sampleRate: number) {
    this.type = type;
    this.sampleRate = sampleRate;
  }

  /** Coefficients from the Web Audio API spec (§ BiquadFilterNode, Audio EQ Cookbook). */
  set(frequency: number, q: number, gainDb: number): void {
    const nyquist = this.sampleRate / 2;
    const f = Math.min(Math.max(frequency, 1), nyquist * 0.999);
    const w0 = (2 * Math.PI * f) / this.sampleRate;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const A = 10 ** (gainDb / 40);
    let b0: number;
    let b1: number;
    let b2: number;
    let a0: number;
    let a1: number;
    let a2: number;
    switch (this.type) {
      case 'lowpass':
      case 'highpass': {
        const alpha = sin / (2 * 10 ** (q / 20)); // Q in dB for lowpass/highpass
        const lp = this.type === 'lowpass';
        b0 = lp ? (1 - cos) / 2 : (1 + cos) / 2;
        b1 = lp ? 1 - cos : -(1 + cos);
        b2 = b0;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      }
      case 'bandpass': {
        const alpha = sin / (2 * q);
        b0 = alpha;
        b1 = 0;
        b2 = -alpha;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      }
      case 'notch': {
        const alpha = sin / (2 * q);
        b0 = 1;
        b1 = -2 * cos;
        b2 = 1;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      }
      case 'allpass': {
        const alpha = sin / (2 * q);
        b0 = 1 - alpha;
        b1 = -2 * cos;
        b2 = 1 + alpha;
        a0 = 1 + alpha;
        a1 = -2 * cos;
        a2 = 1 - alpha;
        break;
      }
      case 'peaking': {
        const alpha = sin / (2 * q);
        b0 = 1 + alpha * A;
        b1 = -2 * cos;
        b2 = 1 - alpha * A;
        a0 = 1 + alpha / A;
        a1 = -2 * cos;
        a2 = 1 - alpha / A;
        break;
      }
      case 'lowshelf':
      case 'highshelf': {
        const alpha = (sin / 2) * Math.SQRT2; // S = 1
        const s = this.type === 'lowshelf' ? 1 : -1;
        const k = 2 * Math.sqrt(A) * alpha;
        b0 = A * (A + 1 - s * (A - 1) * cos + k);
        b1 = s * 2 * A * (A - 1 - s * (A + 1) * cos);
        b2 = A * (A + 1 - s * (A - 1) * cos - k);
        a0 = A + 1 + s * (A - 1) * cos + k;
        a1 = -s * 2 * (A - 1 + s * (A + 1) * cos);
        a2 = A + 1 + s * (A - 1) * cos - k;
        break;
      }
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  process(x: number): number {
    const y =
      this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Noise generators (the app fills an AudioBuffer with exactly these algorithms). */
function noiseGenerator(color: 'white' | 'pink' | 'brown', random: () => number): () => number {
  if (color === 'white') return () => random() * 2 - 1;
  if (color === 'pink') {
    // Paul Kellet's economy pink filter, scaled to roughly ±1.
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    return () => {
      const w = random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      return (b0 + b1 + b2 + w * 0.1848) * 0.25;
    };
  }
  // Brown: leaky integration of white noise, scaled to roughly ±1.
  let last = 0;
  return () => {
    const w = random() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;
    return last * 3.5;
  };
}

/** Renders one voice of a layer (one note) into `out`, starting at sample `offset`. */
function renderVoice(
  out: Float32Array,
  sampleRate: number,
  offset: number,
  layer: Layer,
  frequencyHz: number | undefined,
  gain: number,
  pitchCents: number,
  random: () => number,
): void {
  const length = Math.ceil(envelopeLength(layer.envelope) * sampleRate) + 1;
  const pitch = 2 ** (pitchCents / 1200);
  const filter = layer.filter ? new Biquad(layer.filter.type, sampleRate) : undefined;
  const src = layer.source;
  const noise = src.type === 'noise' ? noiseGenerator(src.color, random) : undefined;
  const detune = src.type === 'oscillator' ? 2 ** ((src.detuneCents ?? 0) / 1200) : 1;
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const n = offset + i;
    if (n < 0) continue;
    if (n >= out.length) break;
    const t = i / sampleRate;
    if (filter && layer.filter && (i & 31) === 0) {
      // k-rate style update every 32 samples (render quantum is 128 in Web Audio; finer here for smooth sweeps)
      const f = rampValue(layer.filter.frequencyHz, layer.filter.frequencyRamp, t);
      filter.set(noise ? f * pitch : f, layer.filter.q, layer.filter.gainDb ?? 0);
    }
    let x: number;
    if (noise) x = noise();
    else if (src.type === 'oscillator') {
      const base = frequencyHz ?? src.frequencyHz ?? 440;
      const ratio = src.frequencyRamp ? rampValue(base, src.frequencyRamp, t) / base : 1;
      const f = base * ratio * detune * pitch;
      const dt = f / sampleRate;
      switch (src.waveform) {
        case 'sine':
          x = Math.sin(2 * Math.PI * phase);
          break;
        case 'square':
          x = (phase < 0.5 ? 1 : -1) + polyBlep(phase, dt) - polyBlep((phase + 0.5) % 1, dt);
          break;
        case 'sawtooth':
          {
            // Web Audio sawtooth starts at 0 and rises (wraps at half period)
            const p = (phase + 0.5) % 1;
            x = 2 * p - 1 - polyBlep(p, dt);
          }
          break;
        case 'triangle':
          x = 1 - 4 * Math.abs(((phase + 0.25) % 1) - 0.5); // starts at 0 and rises, like sine
          break;
      }
      phase = (phase + dt) % 1;
    } else x = 0;
    if (filter) x = filter.process(x);
    out[n] = (out[n] ?? 0) + x * envelopeValue(layer.envelope, t) * gain;
  }
}

export interface TriggerOptions {
  pitchCents: number;
  gainDb: number;
}

/** Renders one trigger of a variant (all layers and notes) into `out` at `atSample`. */
export function renderTrigger(
  out: Float32Array,
  sampleRate: number,
  atSample: number,
  sound: SoundRecipe,
  variant: Variant,
  opts: TriggerOptions,
  random: () => number,
): void {
  const soundGain = dbToGain(sound.gainDb + opts.gainDb);
  for (const layer of variant.layers) {
    const gain = soundGain * dbToGain(layer.gainDb);
    const layerStart = atSample + Math.round((layer.startMs / 1000) * sampleRate);
    const notes = layer.notes ?? [{ startMs: 0, frequencyHz: undefined }];
    for (const note of notes) {
      const start = layerStart + Math.round((note.startMs / 1000) * sampleRate);
      renderVoice(out, sampleRate, start, layer, note.frequencyHz, gain, opts.pitchCents, random);
    }
  }
}

const between = (random: () => number, [a, b]: [number, number]) => a + (b - a) * random();

/** Renders the preview sequence of a sound (deterministic: seeded randomization). */
export function renderPreview(sound: SoundRecipe, sampleRate: number): Float32Array {
  const out = new Float32Array(Math.ceil((sound.preview.durationMs / 1000) * sampleRate));
  const random = rng(sound.preview.seed);
  for (const ev of sound.preview.events) {
    const variant = sound.variants.find((v) => v.id === ev.variant);
    if (!variant) throw new Error(`unknown variant "${ev.variant}"`);
    const jitter = between(random, sound.randomize.startJitterMs);
    const at = Math.round(((ev.atMs + jitter) / 1000) * sampleRate);
    renderTrigger(
      out,
      sampleRate,
      at,
      sound,
      variant,
      {
        pitchCents: between(random, sound.randomize.pitchCents),
        gainDb: between(random, sound.randomize.gainDb),
      },
      random,
    );
  }
  return out;
}

export function measure(
  samples: Float32Array,
  sampleRate: number,
): {
  durationMs: number;
  peakDbfs: number;
  rmsDbfs: number;
} {
  let peak = 0;
  let sum = 0;
  for (const s of samples) {
    peak = Math.max(peak, Math.abs(s));
    sum += s * s;
  }
  return {
    durationMs: Math.round((samples.length / sampleRate) * 1000),
    peakDbfs: gainToDb(peak),
    rmsDbfs: gainToDb(Math.sqrt(sum / Math.max(1, samples.length))),
  };
}

/** 16-bit PCM mono WAV (RIFF). */
export function encodeWav(samples: Float32Array, sampleRate: number): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => {
    const v = Math.max(-1, Math.min(1, s));
    data.writeInt16LE(Math.round(v < 0 ? v * 32768 : v * 32767), i * 2);
  });
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
