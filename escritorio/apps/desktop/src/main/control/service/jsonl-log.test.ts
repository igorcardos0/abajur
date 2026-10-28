import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ControlLogRecord } from '../shared/ports.ts';
import { createJsonlLog, sanitizeLogRecord } from './jsonl-log.ts';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'escritorio-ctl-log-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('jsonl log', () => {
  it('keeps only the allowlisted fields', () => {
    const hostile = {
      ts: '2026-10-28T00:00:00.000Z',
      status: 'none',
      ms: 1.23456,
      session_id: 's',
      agent_id: null,
      code: 'not a code because spaces',
      body: '{"secret":1}',
      key: 'abcd',
    } as unknown as ControlLogRecord;
    expect(sanitizeLogRecord(hostile)).toEqual({
      ts: '2026-10-28T00:00:00.000Z',
      status: 'none',
      ms: 1.235,
      session_id: 's',
      agent_id: null,
    });
    expect(sanitizeLogRecord({ ts: 'x', status: 'has spaces and "quotes"' }).status).toBe('invalid-status');
  });

  it('writes one JSON line per record and rotates once at the cap', async () => {
    const file = path.join(dir, 'logs', 'control.jsonl');
    const log = createJsonlLog({ file, maxBytes: 2_000 });
    for (let i = 0; i < 100; i++) log.sink({ ts: new Date().toISOString(), status: 'none', ms: i, session_id: 'sess-x' });
    await log.flush();
    for (let i = 0; i < 100; i++) log.sink({ ts: new Date().toISOString(), status: 'deny', ms: i });
    await log.close();
    const current = await readFile(file, 'utf8');
    const rotated = await readFile(path.join(dir, 'logs', 'control.1.jsonl'), 'utf8');
    for (const text of [current, rotated]) {
      for (const line of text.trim().split('\n')) expect(() => JSON.parse(line) as unknown).not.toThrow();
    }
    expect((await stat(file)).size).toBeLessThanOrEqual(2_000 + 200 * 120);
    log.sink({ ts: 'x', status: 'after-close' });
    expect(await readFile(file, 'utf8')).not.toContain('after-close');
  });

  it('never throws when the directory cannot be written', async () => {
    const log = createJsonlLog({ file: path.join(dir, 'missing\0bad', 'control.jsonl') });
    log.sink({ ts: 'x', status: 'none' });
    await expect(log.close()).resolves.toBeUndefined();
  });
});
