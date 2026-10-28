// SEC-054 (O3-CORR ciclo 2, SR-051/SR-129): the `Redacted*` brands end to end. `RedactedState` has a runtime registry
// (`isRedactedState`, filled only by `createSnapshot` and the explicit trust boundary); `redactText` and `redactPayload`
// are the only producers of `RedactedString` and `RedactedPayload`. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { createOfficeState, createSnapshot } from './index.ts';
import type { RedactedPayload, RedactedState, RedactedString } from './index.ts';
import { redactPayload, redactText } from './redact/index.ts';
import { isRedactedState, trustRedactedState } from './trusted.ts';

const FAKE = 'password=EXEMPLOFALSO-sec054-nao-pode-aparecer';

describe('RedactedState registry (SEC-054)', () => {
  it('createSnapshot registers its result; a cast, a copy or a plain object is not registered', () => {
    const snapshot = createSnapshot(createOfficeState());
    expect(isRedactedState(snapshot)).toBe(true);
    const cast = { texto: FAKE } as unknown as RedactedState;
    expect(isRedactedState(cast)).toBe(false);
    expect(isRedactedState({ ...snapshot })).toBe(false);
    expect(isRedactedState(JSON.parse(JSON.stringify(snapshot)))).toBe(false);
    expect(isRedactedState(null)).toBe(false);
    expect(isRedactedState('x')).toBe(false);
  });

  it('trustRedactedState is the explicit boundary for fixtures and stores', () => {
    const state = { applied: 1 };
    expect(isRedactedState(state)).toBe(false);
    expect(trustRedactedState(state, 'fixture')).toBe(state);
    expect(isRedactedState(state)).toBe(true);
  });
});

describe('RedactedString / RedactedPayload (SEC-054)', () => {
  it('redactText returns the branded, masked text', () => {
    const masked: RedactedString = redactText(FAKE);
    expect(masked).not.toContain('EXEMPLOFALSO-sec054');
    // @ts-expect-error SR-051: a raw string is not a RedactedString
    const raw: RedactedString = FAKE;
    expect(typeof raw).toBe('string');
  });

  it('redactPayload masks a JSON object and brands it', () => {
    const masked = redactPayload({ cmd: FAKE, n: 1 });
    expect(masked).not.toBeNull();
    expect(JSON.stringify(masked)).not.toContain('EXEMPLOFALSO-sec054');
    expect(masked?.n).toBe(1);
    // @ts-expect-error SR-051: a raw object is not a RedactedPayload
    const raw: RedactedPayload = { cmd: FAKE };
    expect(raw).toBeDefined();
  });
});
