// Audio engine used with `sound.enabled: false` (tests, perf): keeps the settings, never creates an AudioContext.

import type { SoundBus, SoundSettings } from '../api.ts';
import type { AudioEngine } from '../internal/contracts.ts';

export function createNullAudio(initial: SoundSettings): AudioEngine {
  let settings = initial;
  return {
    unlock: () => Promise.resolve(),
    handle: () => undefined,
    tick: () => undefined,
    play: () => undefined,
    silenceNeedsYou: () => undefined,
    get: () => settings,
    setMuted: (muted) => {
      settings = { ...settings, muted };
    },
    setVolume: (volume) => {
      settings = { ...settings, volume: Math.max(0, Math.min(1, volume)) };
    },
    setBusEnabled: (bus: SoundBus, enabled: boolean) => {
      settings = { ...settings, buses: { ...settings.buses, [bus]: enabled } };
    },
    setSceneActive: () => undefined,
    setWindowFocused: () => undefined,
    setTimeScale: () => undefined,
    destroy: () => undefined,
  };
}
