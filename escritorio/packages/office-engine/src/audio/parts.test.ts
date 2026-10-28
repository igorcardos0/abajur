// Unit tests of the pure parts of the audio engine: crowd rule, voice manager and repeat tracker.
import { describe, expect, it } from 'vitest';

import { NeedsYouTracker } from './alerts.ts';
import { selectCrowd } from './crowd.ts';
import { VoiceManager, type ActiveVoice, type VoiceRule } from './voices.ts';

describe('selectCrowd (sons.md 3.1)', () => {
  const center = { x: 0, y: 0 };
  const at = (id: string, x: number, y = 0) => ({ id, x, y });

  it('keeps the 4 nearest typists to the camera center, nearest first', () => {
    const typists = [at('f', 9), at('c', 3), at('a', 1), at('e', 5), at('b', 2), at('d', 4)];
    const sel = selectCrowd(typists, center, 4, 3);
    expect([...sel.audible]).toEqual(['a', 'b', 'c', 'd']);
  });

  it('distance is Euclidean in the plane, ties go to the smaller id', () => {
    const sel = selectCrowd([at('z', 3, 0), at('b', 0, 3), at('a', -3, 0)], center, 2, 3);
    expect([...sel.audible]).toEqual(['a', 'b']);
  });

  it('drops 3 dB each time the audible sources double: 1 = 0, 2 = -3, 4 = -6', () => {
    const one = selectCrowd([at('a', 1)], center, 4, 3);
    const two = selectCrowd([at('a', 1), at('b', 2)], center, 4, 3);
    const four = selectCrowd(
      [1, 2, 3, 4].map((n) => at(`k${String(n)}`, n)),
      center,
      4,
      3,
    );
    const nine = selectCrowd(
      Array.from({ length: 9 }, (_, n) => at(`k${String(n)}`, n)),
      center,
      4,
      3,
    );
    expect(one.attenuationDb).toBe(0);
    expect(two.attenuationDb).toBeCloseTo(-3, 9);
    expect(four.attenuationDb).toBeCloseTo(-6, 9);
    expect(nine.attenuationDb).toBeCloseTo(-6, 9); // capped at 4 audible sources
  });

  it('3 sources: -3 * log2(3)', () => {
    const three = selectCrowd(
      [1, 2, 3].map((n) => at(`k${String(n)}`, n)),
      center,
      4,
      3,
    );
    expect(three.attenuationDb).toBeCloseTo(-3 * Math.log2(3), 9);
  });

  it('empty crowd is 0 dB and nobody audible', () => {
    const sel = selectCrowd([], center, 4, 3);
    expect(sel.audible.size).toBe(0);
    expect(sel.attenuationDb).toBe(0);
  });
});

describe('VoiceManager', () => {
  const rule = (over: Partial<VoiceRule> = {}): VoiceRule => ({
    bus: 'cena',
    priority: 2,
    maxVoices: 2,
    voiceSteal: 'oldest',
    cooldownMs: 0,
    ...over,
  });
  const voice = (over: Partial<ActiveVoice> & { cancelled?: string[] } = {}): ActiveVoice => {
    const { cancelled, ...rest } = over;
    return {
      sound: 'teclado',
      bus: 'cena',
      priority: 2,
      startedAt: 0,
      endsAt: 1000,
      gainDb: -18,
      cancel: () => {
        cancelled?.push('x');
      },
      ...rest,
    };
  };
  const limits = { ui: 4, cena: 12, ambiente: 1 };

  it('oldest: the 3rd voice of a sound with maxVoices 2 steals the oldest one', () => {
    const vm = new VoiceManager(limits);
    const a = voice({ startedAt: 0, endsAt: 5000 });
    const b = voice({ startedAt: 10, endsAt: 5000 });
    vm.commit(0, a, []);
    vm.commit(10, b, []);
    const adm = vm.admit(20, 'teclado', rule());
    expect(adm).toEqual({ ok: true, steal: [a] });
    if (adm.ok) vm.commit(20, voice({ startedAt: 20, endsAt: 5000 }), adm.steal);
    expect(vm.count('teclado')).toBe(2);
  });

  it('reject: a new voice is refused while the limit is reached, and accepted once the voice ended', () => {
    const vm = new VoiceManager(limits);
    const r = rule({ maxVoices: 1, voiceSteal: 'reject', bus: 'ui' });
    vm.commit(0, voice({ bus: 'ui', endsAt: 660 }), []);
    expect(vm.admit(100, 'teclado', r)).toEqual({ ok: false, reason: 'voices' });
    expect(vm.admit(660, 'teclado', r).ok).toBe(true);
  });

  it('quietest: steals the voice with the lowest gain', () => {
    const vm = new VoiceManager(limits);
    const loud = voice({ gainDb: -10, endsAt: 9999 });
    const quiet = voice({ gainDb: -30, startedAt: 5, endsAt: 9999 });
    vm.commit(0, loud, []);
    vm.commit(5, quiet, []);
    expect(vm.admit(10, 'teclado', rule({ voiceSteal: 'quietest' }))).toEqual({
      ok: true,
      steal: [quiet],
    });
  });

  it('cooldown: refuses until cooldownMs after the last start; bypassCooldown ignores it', () => {
    const vm = new VoiceManager(limits);
    const r = rule({ cooldownMs: 300, maxVoices: 5 });
    vm.commit(1000, voice({ endsAt: 1100 }), []);
    expect(vm.admit(1299, 'teclado', r)).toEqual({ ok: false, reason: 'cooldown' });
    expect(vm.admit(1299, 'teclado', r, true).ok).toBe(true);
    expect(vm.admit(1300, 'teclado', r).ok).toBe(true);
  });

  it('bus limit: the lowest priority gives way; a lower-priority newcomer is refused', () => {
    const vm = new VoiceManager({ ui: 2, cena: 12, ambiente: 1 });
    const low = voice({ bus: 'ui', sound: 'onda-concluida', priority: 6, endsAt: 9999 });
    const high = voice({ bus: 'ui', sound: 'erro', priority: 7, startedAt: 1, endsAt: 9999 });
    vm.commit(0, low, []);
    vm.commit(1, high, []);
    const ranks = rule({ bus: 'ui', priority: 10, maxVoices: 1, voiceSteal: 'reject' });
    expect(vm.admit(5, 'precisa-de-voce', ranks)).toEqual({ ok: true, steal: [low] });
    expect(vm.admit(5, 'passos', rule({ bus: 'ui', priority: 3 }))).toEqual({
      ok: false,
      reason: 'bus',
    });
  });

  it('cancelAll cancels and forgets every voice', () => {
    const vm = new VoiceManager(limits);
    const cancelled: string[] = [];
    vm.commit(0, voice({ cancelled, endsAt: 9999 }), []);
    vm.commit(0, voice({ cancelled, endsAt: 9999 }), []);
    vm.cancelAll();
    expect(cancelled).toHaveLength(2);
    expect(vm.count()).toBe(0);
  });
});

describe('NeedsYouTracker (sons.md 3.5)', () => {
  it('repeats every 30 s at most 2 times, then stays silent', () => {
    const t = new NeedsYouTracker(30000, 2, 2000);
    expect(t.open('a', 0)).toBe(true);
    expect(t.collectDue(29999)).toBe(0);
    expect(t.collectDue(30000)).toBe(1);
    expect(t.collectDue(59999)).toBe(0);
    expect(t.collectDue(60000)).toBe(1);
    expect(t.collectDue(90000)).toBe(0);
    expect(t.collectDue(500000)).toBe(0);
  });

  it('an already pending key is not a new request, even when it used all its repeats', () => {
    const t = new NeedsYouTracker(30000, 2, 2000);
    expect(t.open('a', 0)).toBe(true);
    expect(t.open('a', 10)).toBe(false);
    t.collectDue(30000);
    t.collectDue(60000);
    expect(t.open('a', 70000)).toBe(false);
  });

  it('close(key) stops that request; close() stops all; the key can open again afterwards', () => {
    const t = new NeedsYouTracker(30000, 2, 2000);
    t.open('a', 0);
    t.open('b', 0);
    t.close('a');
    expect(t.has('a')).toBe(false);
    expect(t.collectDue(30000)).toBe(1);
    t.close();
    expect(t.collectDue(60000)).toBe(0);
    expect(t.open('a', 100000)).toBe(true);
  });

  it('repeats due within the coalescence window share one chime', () => {
    const t = new NeedsYouTracker(30000, 2, 2000);
    t.open('a', 0);
    t.open('b', 1500);
    t.open('c', 5000);
    expect(t.collectDue(30000)).toBe(2); // a and b together
    expect(t.collectDue(35000)).toBe(1); // c alone
  });
});
