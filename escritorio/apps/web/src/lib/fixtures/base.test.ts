import { createHash } from 'node:crypto';

import { problem, type Result } from '@escritorio/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createManualClock } from './clock';
import { FixtureParseError, parseJsonl, readAllEvents } from './jsonl';
import { paginate, decodeCursor, encodeCursor } from './paging';
import { createRateLimiter } from './rate-limit';
import { canonicalJson, sha256Hex } from './sha256';
import { createFetchFixtureSource, createTextFixtureSource, FixtureSourceError } from './source';
import { loadFixtureEvents } from './testing';
import { validateResult } from './validate-output';

describe('sha256Hex', () => {
  it('matches the known vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex('a'.repeat(1000))).toBe(
      '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3',
    );
    // multi-byte characters are hashed as UTF-8, and every padding boundary agrees with Node
    for (const text of [
      'ação',
      'não é só 🙂',
      'x'.repeat(55),
      'x'.repeat(56),
      'x'.repeat(63),
      'x'.repeat(64),
      'x'.repeat(65),
    ]) {
      expect(sha256Hex(text)).toBe(createHash('sha256').update(text, 'utf8').digest('hex'));
    }
  });

  it('canonicalJson ignores key order', () => {
    expect(sha256Hex(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }))).toBe(
      sha256Hex(canonicalJson({ a: [2, { c: 2, d: 1 }], b: 1 })),
    );
  });
});

describe('parseJsonl', () => {
  it('reads the three fixtures from lines split across chunks, every line validated', async () => {
    for (const name of ['landing-pequena', 'com-erro-e-correcao', 'produto-medio'] as const) {
      const events = await loadFixtureEvents(name);
      expect(events.length).toBeGreaterThan(1000);
      expect(new Set(events.map((e) => e.event_id)).size).toBe(events.length);
    }
  });

  it('rejects a line that is not JSON or not an event, naming the line and never its content', async () => {
    const good = (await loadFixtureEvents('landing-pequena'))[0];
    const line = JSON.stringify(good);
    async function* chunks(text: string) {
      await Promise.resolve();
      yield text;
    }
    await expect(readAllEvents(chunks(`${line}\nnot json SECRET\n`))).rejects.toThrow(
      /line 2: not valid JSON/,
    );
    await expect(
      readAllEvents(chunks(`${line}\n${JSON.stringify({ kind: 'prompt', secret: 'SECRET' })}\n`)),
    ).rejects.toThrow(FixtureParseError);
    await expect(
      readAllEvents(chunks(`${line}\n{"kind":"prompt","secret":"SECRET"}\n`)),
    ).rejects.not.toThrow(/SECRET/);
  });

  it('gives the event loop a turn when a time slice is used up', async () => {
    const events = await loadFixtureEvents('landing-pequena');
    const text = `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
    const yielded = vi.fn(() => Promise.resolve());
    async function* one() {
      await Promise.resolve();
      yield text;
    }
    // a zero-length slice yields after every line
    const batches: number[] = [];
    for await (const batch of parseJsonl(one(), {
      sliceMs: 0,
      batchSize: 100,
      yieldToMain: yielded,
    }))
      batches.push(batch.length);
    expect(yielded.mock.calls.length).toBeGreaterThanOrEqual(events.length);
    expect(batches.reduce((a, b) => a + b, 0)).toBe(events.length);
    expect(Math.max(...batches)).toBeLessThanOrEqual(100);
  });
});

describe('sources', () => {
  it('only accepts a path of the own origin', () => {
    expect(() => createFetchFixtureSource('https://example.test/fixtures')).toThrow(
      FixtureSourceError,
    );
    expect(() => createFetchFixtureSource('//evil.test/x')).toThrow(FixtureSourceError);
    expect(() => createFetchFixtureSource('/fixtures')).not.toThrow();
  });

  it('streams a fetch body as text and reports a missing manifest with the fix', async () => {
    const fetchImpl = vi.fn((url: string | URL | Request) => {
      const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      if (href.endsWith('manifest.json'))
        return Promise.resolve(new Response('{}', { status: 404 }));
      return Promise.resolve(new Response('{"a":1}\n{"a":2}\n'));
    });
    const source = createFetchFixtureSource('/fixtures/', fetchImpl);
    await expect(source.manifest()).rejects.toThrow(/pnpm --filter @escritorio\/web sync/);
    let text = '';
    for await (const chunk of source.open('x.jsonl')) text += chunk;
    expect(text).toBe('{"a":1}\n{"a":2}\n');
    expect(fetchImpl).toHaveBeenCalledWith('/fixtures/x.jsonl');
    await expect(
      createTextFixtureSource({ version: 1, fixtures: [] }, {})
        .open('nope')
        [Symbol.asyncIterator]()
        .next(),
    ).rejects.toThrow(FixtureSourceError);
  });
});

describe('paging and rate limits', () => {
  it('pages with an opaque cursor and refuses a foreign one', () => {
    const items = Array.from({ length: 5 }, (_, i) => i);
    const first = paginate(items, { limit: 2 });
    expect(first).toEqual({ items: [0, 1], nextCursor: encodeCursor(2) });
    expect(paginate(items, { limit: 2, cursor: encodeCursor(4) })).toEqual({
      items: [4],
      nextCursor: null,
    });
    expect(decodeCursor('zzz')).toBeNull();
    expect(paginate(items, { cursor: 'zzz' })).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('counts a sliding window per scope and lets the window pass', async () => {
    const clock = createManualClock();
    const limiter = createRateLimiter(clock);
    const spec = { max: 2, windowMs: 1000, per: 'agent' } as const;
    expect(limiter.check('m', spec, 'a')).toBeNull();
    expect(limiter.check('m', spec, 'a')).toBeNull();
    expect(limiter.check('m', spec, 'a')).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(limiter.check('m', spec, 'b')).toBeNull();
    await clock.advance(1001);
    expect(limiter.check('m', spec, 'a')).toBeNull();
    const release = limiter.acquire('x');
    expect(typeof release).toBe('function');
    expect(limiter.acquire('x')).toMatchObject({ code: 'OPERATION_IN_PROGRESS' });
    if (typeof release === 'function') release();
    expect(typeof limiter.acquire('x')).toBe('function');
  });
});

describe('validateResult', () => {
  it('lets a valid answer through and turns a contract bug into INTERNAL_ERROR', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const good: Result<{ configured: boolean }> = { ok: true, data: { configured: false } };
    expect(validateResult('getApiKeyStatus', good)).toBe(good);
    const bad = validateResult('getApiKeyStatus', {
      ok: true,
      data: { configured: 'yes', apiKey: 'x' },
    } as never);
    expect(bad).toMatchObject({ ok: false, error: { code: 'INTERNAL_ERROR', status: 500 } });
    const badProblem = validateResult('getApiKeyStatus', {
      ok: false,
      error: { code: 'NOPE' },
    } as never);
    expect(badProblem).toMatchObject({ ok: false, error: { code: 'INTERNAL_ERROR' } });
    const real: Result<never> = { ok: false, error: problem('NOT_FOUND') };
    expect(validateResult('getApiKeyStatus', real)).toBe(real);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
