// Rate limiter, restart policy and safeStorage sealer.
import { describe, expect, it } from 'vitest';

import { createRateLimiter } from './rate-limit.ts';
import { createRestartPolicy } from './restart-policy.ts';
import { createSafeStorageSealer } from './safe-storage-sealer.ts';

describe('rate limiter', () => {
  it('allows max per window per key and slides', () => {
    let t = 0;
    const l = createRateLimiter({ max: 3, windowMs: 1_000, now: () => t });
    expect([l.tryAcquire('a'), l.tryAcquire('a'), l.tryAcquire('a'), l.tryAcquire('a')]).toEqual([true, true, true, false]);
    expect(l.tryAcquire('b')).toBe(true);
    t = 1_001;
    expect(l.tryAcquire('a')).toBe(true);
  });
  it('bounds the number of keys', () => {
    const l = createRateLimiter({ max: 1, windowMs: 1_000, now: () => 0, maxKeys: 2 });
    l.tryAcquire('a');
    l.tryAcquire('b');
    l.tryAcquire('c'); // evicts a
    expect(l.tryAcquire('a')).toBe(true);
  });
});

describe('restart policy', () => {
  it('backs off exponentially and gives up after maxRestarts in the window', () => {
    let t = 0;
    const p = createRestartPolicy({ maxRestarts: 3, windowMs: 60_000, baseDelayMs: 100, now: () => t, random: () => 1 });
    expect([p.next(), p.next(), p.next(), p.next()]).toEqual([100, 200, 400, null]);
    t = 60_001;
    expect(p.next()).toBe(100);
  });
});

describe('safeStorage sealer', () => {
  it('maps the async safeStorage API and hides errors behind codes', async () => {
    const sealer = createSafeStorageSealer({
      isAsyncEncryptionAvailable: () => Promise.resolve(true),
      encryptStringAsync: (s) => Promise.resolve(Buffer.from(`enc:${s}`)),
      decryptStringAsync: (b) => Promise.resolve({ result: b.toString().slice(4), shouldReEncrypt: false }),
    });
    expect(await sealer.isAvailable()).toBe(true);
    const sealed = await sealer.seal('k3y');
    expect(await sealer.unseal(sealed)).toBe('k3y');

    const broken = createSafeStorageSealer({
      isAsyncEncryptionAvailable: () => Promise.reject(new Error('x')),
      encryptStringAsync: (s) => Promise.reject(new Error(`cannot encrypt ${s}`)),
      decryptStringAsync: () => Promise.reject(new Error('nope')),
    });
    expect(await broken.isAvailable()).toBe(false);
    const err = await broken.seal('TOPSECRETKEY').catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'seal_failed' });
    expect((err as Error).message).not.toContain('TOPSECRETKEY');
    await expect(broken.unseal(Buffer.from('x'))).rejects.toMatchObject({ code: 'unseal_failed' });
  });
});
