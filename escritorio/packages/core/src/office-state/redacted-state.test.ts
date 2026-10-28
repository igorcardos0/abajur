// SR-129 (O3-CORR ciclo 1): `RedactedState` is produced only by `createSnapshot` (type test, checked by tsc --noEmit).
import { describe, expect, it } from 'vitest';
import {
  createOfficeState,
  createSnapshot,
  type OfficeSnapshot,
  type RedactedState,
} from '../index.ts';

describe('RedactedState (SR-129)', () => {
  it('createSnapshot returns it; a hand-built snapshot does not compile as one', () => {
    const snap: RedactedState = createSnapshot(createOfficeState());
    expect(snap.position).toBe(0);
    const plain: OfficeSnapshot = { ...snap };
    // @ts-expect-error a plain OfficeSnapshot is not a RedactedState (no brand)
    const forged: RedactedState = plain;
    expect(forged.format).toBe(snap.format);
  });
});
