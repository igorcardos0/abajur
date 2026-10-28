// Voice manager (sons.md §4 "lógica do gerenciador de vozes"): per-sound and per-bus voice limits, voice stealing,
// priority and cooldown. Time is the engine's injected clock in ms, never the AudioContext time.

import type { SoundBus, SoundId } from '../api.ts';

export interface ActiveVoice {
  readonly sound: SoundId;
  readonly bus: SoundBus;
  readonly priority: number;
  /** Clock time (ms) at which the voice started. */
  readonly startedAt: number;
  /** Clock time (ms) at which the voice ends by itself. */
  readonly endsAt: number;
  /** Gain of the voice in dB (for the `quietest` steal rule). */
  readonly gainDb: number;
  /** Fades it out and stops it. */
  readonly cancel: () => void;
}

export interface VoiceRule {
  readonly bus: SoundBus;
  readonly priority: number;
  readonly maxVoices: number;
  readonly voiceSteal: 'oldest' | 'quietest' | 'reject';
  readonly cooldownMs: number;
}

export type Admission =
  | { readonly ok: true; readonly steal: readonly ActiveVoice[] }
  | { readonly ok: false; readonly reason: 'cooldown' | 'voices' | 'bus' };

export class VoiceManager {
  private voices: ActiveVoice[] = [];
  private readonly lastStart = new Map<SoundId, number>();

  private readonly busLimit: Readonly<Record<SoundBus, number>>;

  constructor(busLimit: Readonly<Record<SoundBus, number>>) {
    this.busLimit = busLimit;
  }

  /** Drops the voices that ended by themselves. */
  prune(now: number): void {
    this.voices = this.voices.filter((v) => v.endsAt > now);
  }

  count(sound?: SoundId): number {
    return sound === undefined
      ? this.voices.length
      : this.voices.filter((v) => v.sound === sound).length;
  }

  /**
   * Decides whether a new voice of `sound` may start. Does not change state: call `commit` after starting it,
   * passing the `steal` list that this returned (those voices must be cancelled by the caller).
   */
  admit(now: number, sound: SoundId, rule: VoiceRule, bypassCooldown = false): Admission {
    this.prune(now);
    const last = this.lastStart.get(sound);
    if (
      !bypassCooldown &&
      rule.cooldownMs > 0 &&
      last !== undefined &&
      now - last < rule.cooldownMs
    ) {
      return { ok: false, reason: 'cooldown' };
    }
    const steal: ActiveVoice[] = [];

    const same = this.voices.filter((v) => v.sound === sound);
    if (same.length >= rule.maxVoices) {
      if (rule.voiceSteal === 'reject') return { ok: false, reason: 'voices' };
      // `voices` is kept in start order, so ties go to the oldest.
      const victim = rule.voiceSteal === 'quietest' ? minBy(same, (v) => v.gainDb) : same[0];
      if (victim) steal.push(victim);
    }

    const onBus = this.voices.filter((v) => v.bus === rule.bus && !steal.includes(v));
    if (onBus.length >= this.busLimit[rule.bus]) {
      // The lowest priority (then the oldest) gives way, unless everyone outranks the newcomer.
      const victim = minBy(onBus, (v) => v.priority);
      if (victim === undefined || victim.priority > rule.priority)
        return { ok: false, reason: 'bus' };
      steal.push(victim);
    }
    return { ok: true, steal };
  }

  /** Registers the new voice and forgets the stolen ones. */
  commit(now: number, voice: ActiveVoice, steal: readonly ActiveVoice[]): void {
    this.voices = this.voices.filter((v) => !steal.includes(v));
    this.voices.push(voice);
    this.lastStart.set(voice.sound, now);
  }

  /** Cancels every voice (destroy). */
  cancelAll(): void {
    for (const v of this.voices) v.cancel();
    this.voices = [];
  }
}

function minBy<T>(items: readonly T[], key: (item: T) => number): T | undefined {
  let best: T | undefined;
  let bestKey = Infinity;
  for (const item of items) {
    const k = key(item);
    if (k < bestKey) {
      best = item;
      bestKey = k;
    }
  }
  return best;
}
