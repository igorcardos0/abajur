// Audio engine of the office (task O1-FE-01a.3): procedural WebAudio synthesis of the 8 sounds of sounds.json with the
// rules of docs/design/sons.md and escritorio.md §15. The contract is `AudioEngine` in ../internal/contracts.ts.
//
// Chain: source → filter → envelope → layer gain → sound gain → bus level → bus gate → master → limiter → destination.
//   - bus level: the bus gain of the JSON (ui 0 dB, cena -4 dB, ambiente -6 dB) and the ducking ramps;
//   - bus gate: 1/0 switch (user switch, window focus, replay speed) with a short ramp, so there is never a click.
// Time rules: the injected `clock` (cooldowns, repeats, voices) and the injected `random` (variants, randomization,
// noise). `Date.now` and `Math.random` are never used. Nothing is created before `unlock()`.

import type { SoundBus, SoundId, SoundSettings, UiSoundId } from '../api.ts';
import type {
  AudioEngine,
  AudioEngineOptions,
  AudioListenerView,
  CreateAudioEngine,
  Random,
  SimEvent,
} from '../internal/contracts.ts';

import { NeedsYouTracker } from './alerts.ts';
import { selectCrowd, type Typist } from './crowd.ts';
import { createNoiseSource, type NoiseSource } from './noise.ts';
import {
  BUS_IDS,
  SOUNDS,
  dbToGain,
  type DuckSpec,
  type NoiseColor,
  type Range,
  type SoundRecipe,
  type VariantSpec,
} from './recipes.ts';
import { startVoice, type SynthContext, type SynthVoice } from './synth.ts';
import { VoiceManager, type ActiveVoice, type VoiceRule } from './voices.ts';

/** A typist counts as "typing" until this long after its last key (bursts pause for 250–900 ms: sons.md §3.1). */
export const TYPIST_WINDOW_MS = 1500;
/** Replay speed above which only the `ui` bus plays (sons.md §2). */
export const MAX_SCENE_TIME_SCALE = 2;
/** Key of a `precisa-de-voce` triggered by the host without a `key`. */
export const DEFAULT_NEEDS_YOU_KEY = '';

const GATE_RAMP_SECONDS = 0.03;
const MASTER_RAMP_SECONDS = 0.03;
const STEAL_FADE_SECONDS = 0.008;
const AMBIENT_LEAVE_FADE_SECONDS = 0.25;
/** The next ambient cycle is started this long before its time (the engine ticks once per frame). */
const AMBIENT_LOOKAHEAD_MS = 100;
/** Second `erro` sources of the same frame are grouped by the recipe cooldown; this is only the grouping label. */
const NOISE_COLORS: readonly NoiseColor[] = ['white', 'pink', 'brown'];

interface BusNodes {
  readonly level: GainNode;
  readonly gate: GainNode;
}

interface Graph {
  readonly master: GainNode;
  readonly limiter: DynamicsCompressorNode;
  readonly buses: Readonly<Record<SoundBus, BusNodes>>;
  readonly noise: Readonly<Record<NoiseColor, NoiseSource>>;
}

interface AmbientCycle {
  readonly voice: SynthVoice;
  /** Clock time (ms) at which the cycle ends by itself. */
  readonly endsAt: number;
}

interface TriggerOptions {
  readonly variantId?: string;
  readonly extraDb?: number;
  readonly bypassCooldown?: boolean;
}

const between = (random: Random, [a, b]: Range): number => a + (b - a) * random();

function pickVariant(recipe: SoundRecipe, random: Random, forcedId?: string): VariantSpec {
  const first = recipe.variants[0];
  if (first === undefined) throw new Error('sound recipe without variants');
  if (forcedId !== undefined) {
    const forced = recipe.variants.find((v) => v.id === forcedId);
    if (forced) return forced;
  }
  const total = recipe.variants.reduce((sum, v) => sum + v.weight, 0);
  let r = random() * total;
  for (const variant of recipe.variants) {
    r -= variant.weight;
    if (r < 0) return variant;
  }
  return recipe.variants[recipe.variants.length - 1] ?? first;
}

function ruleOf(recipe: SoundRecipe): VoiceRule {
  return {
    bus: recipe.bus,
    priority: recipe.priority,
    maxVoices: recipe.maxVoices,
    voiceSteal: recipe.voiceSteal,
    cooldownMs: recipe.cooldownMs,
  };
}

function defaultCreateContext(): AudioContext {
  return new AudioContext({ latencyHint: 'interactive' });
}

class AudioEngineImpl implements AudioEngine {
  private readonly clock: AudioEngineOptions['clock'];
  private readonly random: Random;
  private readonly autoAlerts: boolean;
  private readonly createContext: () => AudioContext;

  private volume: number;
  private muted: boolean;
  private readonly busEnabled: Record<SoundBus, boolean>;
  private sceneActive = false;
  private windowFocused = true;
  private timeScale = 1;

  private ctx: AudioContext | null = null;
  private graph: Graph | null = null;
  private unlocking: Promise<void> | null = null;
  private destroyed = false;
  private readonly gateTarget: Record<SoundBus, number> = { ui: 1, cena: 1, ambiente: 1 };

  private readonly voices: VoiceManager;
  private readonly needsYou: NeedsYouTracker;
  private lastChimeAt = -Infinity;
  private readonly typists = new Map<string, Typist & { lastKeyAt: number }>();
  private ambient: AmbientCycle[] = [];
  private ambientNextAt = 0;

  constructor(options: AudioEngineOptions) {
    this.clock = options.clock;
    this.random = options.random;
    this.autoAlerts = options.autoAlerts;
    this.createContext = options.createContext ?? defaultCreateContext;
    this.volume = clamp01(options.settings.volume);
    this.muted = options.settings.muted;
    this.busEnabled = { ...options.settings.buses };
    this.voices = new VoiceManager({
      ui: SOUNDS.buses.ui.maxVoices ?? Infinity,
      cena: SOUNDS.buses.cena.maxVoices ?? Infinity,
      ambiente: SOUNDS.buses.ambiente.maxVoices ?? Infinity,
    });
    const repeat = SOUNDS.sounds['precisa-de-voce'].repeat;
    this.needsYou = new NeedsYouTracker(
      repeat?.intervalMs ?? 30000,
      repeat?.maxRepeats ?? 2,
      repeat?.coalesceWindowMs ?? 2000,
    );
  }

  // -------------------------------------------------------------------------------------------------- lifecycle

  unlock(): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    this.unlocking ??= this.doUnlock().finally(() => {
      this.unlocking = null;
    });
    return this.unlocking;
  }

  private async doUnlock(): Promise<void> {
    try {
      if (!this.ctx) {
        const ctx = this.createContext();
        this.ctx = ctx;
        this.graph = this.buildGraph(ctx);
      }
      if (this.ctx.state === 'suspended') await this.ctx.resume();
    } catch (error) {
      // Sound is never essential: stay silent and let the next gesture try again.
      console.warn('office-engine: audio could not start', error);
    }
  }

  private buildGraph(ctx: AudioContext): Graph {
    const master = ctx.createGain();
    master.gain.value = this.masterTarget();
    const limiter = ctx.createDynamicsCompressor();
    const spec = SOUNDS.master.limiter;
    limiter.threshold.value = spec.thresholdDb;
    limiter.knee.value = spec.kneeDb;
    limiter.ratio.value = spec.ratio;
    limiter.attack.value = spec.attackMs / 1000;
    limiter.release.value = spec.releaseMs / 1000;
    master.connect(limiter);
    limiter.connect(ctx.destination);

    const bus = (id: SoundBus): BusNodes => {
      const level = ctx.createGain();
      level.gain.value = dbToGain(SOUNDS.buses[id].gainDb);
      const gate = ctx.createGain();
      const open = this.busAudible(id) ? 1 : 0;
      gate.gain.value = open;
      this.gateTarget[id] = open;
      level.connect(gate);
      gate.connect(master);
      return { level, gate };
    };
    const buses = { ui: bus('ui'), cena: bus('cena'), ambiente: bus('ambiente') };

    // One noise buffer per color, generated once (sons.md §5) and reused with a random offset.
    const noise = Object.fromEntries(
      NOISE_COLORS.map((color) => [color, createNoiseSource(ctx, color, this.random)]),
    ) as Record<NoiseColor, NoiseSource>;
    return { master, limiter, buses, noise };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.needsYou.close();
    this.typists.clear();
    this.ambient = [];
    const ctx = this.ctx;
    this.ctx = null;
    this.graph = null;
    if (ctx && ctx.state !== 'closed') {
      ctx.close().catch(() => {
        // Already closed or closing: nothing to do.
      });
    }
  }

  private ready(): boolean {
    return (
      !this.destroyed && this.ctx !== null && this.graph !== null && this.ctx.state === 'running'
    );
  }

  // ------------------------------------------------------------------------------------------------ user settings

  get(): SoundSettings {
    return { volume: this.volume, muted: this.muted, buses: { ...this.busEnabled } };
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMaster();
    this.applyState();
  }

  setVolume(volume: number): void {
    if (Number.isNaN(volume)) return;
    this.volume = clamp01(volume);
    this.applyMaster();
  }

  setBusEnabled(bus: SoundBus, enabled: boolean): void {
    this.busEnabled[bus] = enabled;
    this.applyState();
  }

  setSceneActive(active: boolean): void {
    this.sceneActive = active;
    this.applyState();
  }

  setWindowFocused(focused: boolean): void {
    this.windowFocused = focused;
    this.applyState();
  }

  setTimeScale(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0) return;
    this.timeScale = scale;
    this.applyState();
  }

  private masterTarget(): number {
    return this.muted ? 0 : this.volume * dbToGain(SOUNDS.master.gainDb);
  }

  private applyMaster(): void {
    if (this.ctx && this.graph)
      this.rampTo(this.graph.master.gain, this.masterTarget(), MASTER_RAMP_SECONDS);
  }

  /** Is anything of this bus allowed to be heard right now (switches, window focus, replay speed, scene)? */
  private busAudible(bus: SoundBus): boolean {
    if (!this.busEnabled[bus]) return false;
    if (SOUNDS.buses[bus].muteWhenUnfocused && !this.windowFocused) return false;
    if (bus !== 'ui' && this.timeScale > MAX_SCENE_TIME_SCALE) return false;
    if (bus === 'ambiente' && (!this.sceneActive || this.timeScale !== 1)) return false;
    return true;
  }

  /** Moves the bus gates and stops the ambient loop when it must not play any more. */
  private applyState(): void {
    if (!this.ctx || !this.graph) return;
    for (const bus of BUS_IDS) {
      const target = this.busAudible(bus) ? 1 : 0;
      if (target !== this.gateTarget[bus]) {
        this.gateTarget[bus] = target;
        this.rampTo(this.graph.buses[bus].gate.gain, target, GATE_RAMP_SECONDS);
      }
    }
    if (this.ambient.length > 0 && !this.ambientWanted()) this.stopAmbient();
  }

  /** Smooth change of a parameter (no click): from where it is now to `target`. */
  private rampTo(param: AudioParam, target: number, seconds: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(target, now + seconds);
  }

  // ------------------------------------------------------------------------------------------------------ events

  handle(events: readonly SimEvent[], listener: AudioListenerView): void {
    if (!this.ready() || events.length === 0) return;
    const now = this.clock.now();

    const visibility = new Map<string, boolean>();
    const visible = (id: string): boolean => {
      let v = visibility.get(id);
      if (v === undefined) {
        v = listener.isVisible(id);
        visibility.set(id, v);
      }
      return v;
    };

    // Typing agents of this moment: refreshed by every visible key, expired after TYPIST_WINDOW_MS.
    for (const e of events) {
      if (e.type === 'keypress' && visible(e.agentId)) {
        this.typists.set(e.agentId, { id: e.agentId, x: e.x, y: e.y, lastKeyAt: now });
      }
    }
    for (const [id, t] of this.typists) {
      if (now - t.lastKeyAt > TYPIST_WINDOW_MS) this.typists.delete(id);
    }
    let crowd: ReturnType<typeof selectCrowd> | undefined;

    for (const e of events) {
      switch (e.type) {
        case 'keypress': {
          if (!visible(e.agentId)) break;
          const rule = SOUNDS.sounds.teclado.crowd;
          crowd ??= selectCrowd(
            [...this.typists.values()],
            listener.center,
            rule?.maxAudibleSources ?? 4,
            rule?.attenuationDbPerDoubling ?? 3,
          );
          if (crowd.audible.has(e.agentId))
            this.trigger('teclado', { extraDb: crowd.attenuationDb });
          break;
        }
        case 'footstep':
          if (visible(e.agentId)) {
            this.trigger('passos', { variantId: e.foot === 'left' ? 'esquerdo' : 'direito' });
          }
          break;
        case 'delivered':
          this.trigger('entrega');
          break;
        case 'status':
          this.onStatus(e.agentId, e.from, e.to);
          break;
        case 'left':
          this.typists.delete(e.agentId);
          if (this.autoAlerts) this.needsYou.close(e.agentId);
          break;
        case 'arrived':
          break;
      }
    }
  }

  private onStatus(agentId: string, from: string | null, to: string): void {
    if (!this.autoAlerts) return;
    if (from === 'needs-you' && to !== 'needs-you') this.needsYou.close(agentId);
    if (to === 'error') this.trigger('erro');
    else if (to === 'needs-you') this.requestNeedsYou(agentId);
  }

  // ------------------------------------------------------------------------------------------------------- alerts

  play(id: UiSoundId, opts?: { readonly key?: string }): void {
    if (!this.ready()) return;
    if (id === 'precisa-de-voce') this.requestNeedsYou(opts?.key ?? DEFAULT_NEEDS_YOU_KEY);
    else this.trigger(id);
  }

  silenceNeedsYou(key?: string): void {
    this.needsYou.close(key);
  }

  /** A request enters `needs-you`. Announced once (cooldown 10 s between new calls); repeats come from `tick`. */
  private requestNeedsYou(key: string): void {
    if (!this.needsYou.open(key, this.clock.now())) return;
    this.chime(false);
  }

  private chime(isRepeat: boolean): void {
    const recipe = SOUNDS.sounds['precisa-de-voce'];
    const now = this.clock.now();
    const window = recipe.repeat?.coalesceWindowMs ?? 0;
    if (isRepeat && now - this.lastChimeAt < window) return;
    if (!this.trigger('precisa-de-voce', { bypassCooldown: isRepeat })) return;
    this.lastChimeAt = now;
    if (recipe.duck) this.duck(recipe.duck);
  }

  /** Ducking of another bus while the chime plays: linear ramps on the bus level (attack, hold, release). */
  private duck(spec: DuckSpec): void {
    const ctx = this.ctx;
    const graph = this.graph;
    if (!ctx || !graph) return;
    const param = graph.buses[spec.bus].level.gain;
    const base = dbToGain(SOUNDS.buses[spec.bus].gainDb);
    const low = base * dbToGain(spec.gainDb);
    const t = ctx.currentTime;
    const attackEnd = t + spec.attackMs / 1000;
    const holdEnd = attackEnd + spec.holdMs / 1000;
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    param.linearRampToValueAtTime(low, attackEnd);
    param.setValueAtTime(low, holdEnd);
    param.linearRampToValueAtTime(base, holdEnd + spec.releaseMs / 1000);
  }

  // ------------------------------------------------------------------------------------------------------- frame

  tick(): void {
    if (!this.ready()) return;
    const now = this.clock.now();
    this.voices.prune(now);
    if (this.needsYou.collectDue(now) > 0) this.chime(true);
    this.updateAmbient(now);
  }

  // ----------------------------------------------------------------------------------------------------- voices

  /** Starts one voice of `id` if the rules allow it. Returns whether it started. */
  private trigger(id: SoundId, options: TriggerOptions = {}): boolean {
    const ctx = this.ctx;
    const graph = this.graph;
    if (!ctx || !graph || this.muted) return false;
    const recipe = SOUNDS.sounds[id];
    if (!this.busAudible(recipe.bus)) return false;

    const now = this.clock.now();
    const admission = this.voices.admit(now, id, ruleOf(recipe), options.bypassCooldown === true);
    if (!admission.ok) return false;

    const variant = pickVariant(recipe, this.random, options.variantId);
    const pitchCents = between(this.random, recipe.randomize.pitchCents);
    const randomGainDb = between(this.random, recipe.randomize.gainDb);
    const jitterMs = between(this.random, recipe.randomize.startJitterMs);
    const extraGainDb = randomGainDb + (options.extraDb ?? 0);

    for (const victim of admission.steal) victim.cancel();
    const startTime = ctx.currentTime + jitterMs / 1000;
    const voice = startVoice(this.synthContext(ctx, graph), graph.buses[recipe.bus].level, recipe, {
      variant,
      startTime,
      pitchCents,
      extraGainDb,
    });

    const active: ActiveVoice = {
      sound: id,
      bus: recipe.bus,
      priority: recipe.priority,
      startedAt: now,
      endsAt: now + (voice.endTime - ctx.currentTime) * 1000,
      gainDb: recipe.gainDb + extraGainDb,
      cancel: () => {
        voice.cancel(ctx.currentTime, STEAL_FADE_SECONDS);
      },
    };
    this.voices.commit(now, active, admission.steal);
    return true;
  }

  private synthContext(ctx: AudioContext, graph: Graph): SynthContext {
    return { ctx, random: this.random, noise: (color) => graph.noise[color] };
  }

  // ----------------------------------------------------------------------------------------------------- ambient

  private ambientWanted(): boolean {
    return this.ready() && !this.muted && this.busAudible('ambiente');
  }

  private updateAmbient(now: number): void {
    if (!this.ambientWanted()) {
      if (this.ambient.length > 0) this.stopAmbient();
      return;
    }
    this.ambient = this.ambient.filter((c) => c.endsAt > now);
    if (this.ambient.length === 0 || now >= this.ambientNextAt - AMBIENT_LOOKAHEAD_MS) {
      this.startAmbientCycle(now);
    }
  }

  /**
   * One 16 s cycle of the ambient recipe with a fresh brown-noise buffer; the next cycle starts `crossfadeMs` before
   * this one ends, so the release of one overlaps the attack of the other (sons.md §3.8).
   */
  private startAmbientCycle(now: number): void {
    const ctx = this.ctx;
    const graph = this.graph;
    if (!ctx || !graph) return;
    const recipe = SOUNDS.sounds.ambiente;
    const overlapping = this.ambient.length > 0;
    const startClock = overlapping ? Math.max(now, this.ambientNextAt) : now;
    const fresh = createNoiseSource(ctx, 'brown', this.random, { loopable: true });
    const voice = startVoice(
      { ctx, random: this.random, noise: (c) => (c === 'brown' ? fresh : graph.noise[c]) },
      graph.buses.ambiente.level,
      recipe,
      {
        variant: pickVariant(recipe, this.random),
        startTime: ctx.currentTime + (startClock - now) / 1000,
        pitchCents: 0,
        extraGainDb: 0,
      },
    );
    const crossfadeMs = recipe.loop?.crossfadeMs ?? 0;
    this.ambient.push({ voice, endsAt: startClock + recipe.durationMs });
    this.ambientNextAt = startClock + recipe.durationMs - crossfadeMs;
  }

  private stopAmbient(): void {
    const ctx = this.ctx;
    if (ctx)
      for (const cycle of this.ambient)
        cycle.voice.cancel(ctx.currentTime, AMBIENT_LEAVE_FADE_SECONDS);
    this.ambient = [];
  }
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export const createAudioEngine: CreateAudioEngine = (options) => new AudioEngineImpl(options);
