// USO-01 (compatible additions, contract still 1.4): `HooksStatus.failures` (optional, at most 2 items, one per hook)
// and the `hooks_dir_unsafe` issue.
import { describe, expect, it } from 'vitest';

import {
  HOOK_FAILURE_REASONS,
  HookFailureSchema,
  HooksStatusSchema,
  IPC_CONTRACT,
  IPC_CONTRACT_VERSION,
  resultSchema,
} from './ipc.ts';

const BASE = { state: 'installed', version: '1.0.0', issues: [] } as const;

const OBSERVE = {
  hook: 'observe',
  reason: 'spool_redirected',
  since: '2026-10-28T20:00:00.000Z',
  lastAt: '2026-10-28T21:00:01.123Z',
  count: 37,
} as const;

const CTL = {
  hook: 'ctl',
  reason: 'key_mismatch',
  since: '2026-10-28T20:30:00.000Z',
  lastAt: '2026-10-28T20:30:00.000Z',
  count: 1,
} as const;

const ok = (value: unknown) => HooksStatusSchema.safeParse(value).success;

describe('HooksStatus.failures (USO-01)', () => {
  it('accepts a status without failures (the shape of before), and with 0, 1 and 2 valid items', () => {
    expect(ok(BASE)).toBe(true);
    expect(ok({ ...BASE, failures: [] })).toBe(true);
    expect(ok({ ...BASE, failures: [OBSERVE] })).toBe(true);
    expect(ok({ ...BASE, failures: [OBSERVE, CTL] })).toBe(true);
  });

  it('refuses 3 items', () => {
    expect(ok({ ...BASE, failures: [OBSERVE, CTL, OBSERVE] })).toBe(false);
  });

  it('accepts each of the 9 reasons and refuses an unknown one', () => {
    expect(HOOK_FAILURE_REASONS).toHaveLength(9);
    for (const reason of HOOK_FAILURE_REASONS) {
      expect(ok({ ...BASE, failures: [{ ...OBSERVE, reason }] }), reason).toBe(true);
    }
    for (const reason of ['spool-reparse', 'SPOOL_REDIRECTED', '', 'unknown']) {
      expect(ok({ ...BASE, failures: [{ ...OBSERVE, reason }] }), reason).toBe(false);
    }
  });

  it('refuses count 0, a negative or fractional count and one above the bound', () => {
    for (const count of [0, -1, 1.5, 1_000_001]) {
      expect(HookFailureSchema.safeParse({ ...OBSERVE, count }).success, String(count)).toBe(false);
    }
    expect(HookFailureSchema.safeParse({ ...OBSERVE, count: 1_000_000 }).success).toBe(true);
  });

  it('refuses an extra field, a missing field and an unknown hook', () => {
    expect(ok({ ...BASE, failures: [{ ...OBSERVE, path: 'C:\\x' }] })).toBe(false);
    expect(ok({ ...BASE, failures: [{ ...OBSERVE, code: 'spool-reparse' }] })).toBe(false);
    const { lastAt: _omit, ...missing } = OBSERVE;
    expect(ok({ ...BASE, failures: [missing] })).toBe(false);
    expect(ok({ ...BASE, failures: [{ ...OBSERVE, hook: 'session-host' }] })).toBe(false);
    // An extra field on the status itself is refused too (strict object).
    expect(ok({ ...BASE, failure: [OBSERVE] })).toBe(false);
  });

  it('refuses a since/lastAt that is not ISO UTC with Z', () => {
    for (const since of [
      '2026-10-28T20:00:00.000',
      '2026-10-28T20:00:00.000+00:00',
      '2026-10-28 20:00:00Z',
      'ontem',
    ]) {
      expect(ok({ ...BASE, failures: [{ ...OBSERVE, since }] }), since).toBe(false);
      expect(ok({ ...BASE, failures: [{ ...OBSERVE, lastAt: since }] }), since).toBe(false);
    }
  });

  it('accepts the hooks_dir_unsafe issue (and still refuses an unknown one)', () => {
    expect(ok({ ...BASE, state: 'broken', issues: ['hooks_dir_unsafe'] })).toBe(true);
    expect(ok({ ...BASE, issues: ['hooks_dir_unsafe', 'executable_missing'] })).toBe(true);
    expect(ok({ ...BASE, issues: ['hooks_dir_junction'] })).toBe(false);
  });

  it('is the output of getHooksStatus, and the version of the contract did not change', () => {
    const output = resultSchema(IPC_CONTRACT.getHooksStatus.output);
    expect(
      output.safeParse({ ok: true, data: { ...BASE, failures: [OBSERVE, CTL] } }).success,
    ).toBe(true);
    expect(IPC_CONTRACT_VERSION).toBe('1.4');
  });
});
