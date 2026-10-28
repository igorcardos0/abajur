// Negative controls of the "no secret" check: the detector must actually see each form of a key it claims to cover.
import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { captureLog, findSecret, observedText } from './log-capture.ts';

describe('findSecret / observedText', () => {
  const key = randomBytes(32);

  it.each([
    ['hex', Buffer.from(key).toString('hex')],
    ['HEX', Buffer.from(key).toString('hex').toUpperCase()],
    ['base64', Buffer.from(key).toString('base64')],
    ['base64url', Buffer.from(key).toString('base64url')],
    ['latin1', Buffer.from(key).toString('latin1')],
    ['partial hex dump (8 bytes)', Buffer.from(key).subarray(10, 18).toString('hex')],
  ])('finds the key as %s', (_name, form) => {
    expect(findSecret(key, `prefix ${form} suffix`).length).toBeGreaterThan(0);
  });

  it('finds nothing in text without the key', () => {
    expect(findSecret(key, 'listening none deny client-hmac-mismatch')).toEqual([]);
  });

  it('observedText covers log records and error name, message, code and stack', () => {
    const log = captureLog();
    log.sink({ ts: 'x', status: 'listening' });
    const hex = Buffer.from(key).toString('hex');
    const withMessage = Object.assign(new Error(`oops ${hex}`), { code: 'E_X' });
    expect(findSecret(key, observedText(log.records, [withMessage]))).not.toEqual([]);
    const withCode = Object.assign(new Error('clean'), { code: hex });
    expect(findSecret(key, observedText([], [withCode]))).not.toEqual([]);
    expect(findSecret(key, observedText([{ ts: 'x', status: hex }]))).not.toEqual([]);
    expect(findSecret(key, observedText(log.records, [new Error('clean')]))).toEqual([]);
  });
});
