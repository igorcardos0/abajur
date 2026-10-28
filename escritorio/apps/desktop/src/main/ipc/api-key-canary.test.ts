// SR-100 canary: a unique fake API key passed to `setApiKey` (valid, invalid, cancelled, with `set` failing or even
// leaking it in its problem) never shows up in console output, IPC answers, problems, pushes, dialogs or the log.
import { randomUUID } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import { registerIpc } from './register.ts';
import { setup, type Harness } from './test-support.ts';
import type { IpcRegistration } from './types.ts';

const CANARY = `sk-ant-api03-CANARY-${randomUUID()}-${randomUUID()}`.replaceAll('-', 'x');

let h: Harness;
let reg: IpcRegistration;
let spies: MockInstance[];
const answers: unknown[] = [];

beforeEach(() => {
  spies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => undefined),
  );
  h = setup();
  h.reg.dispose();
  // Default log and warn sinks (console), so the canary would be caught if it were logged anywhere.
  const { log: _log, warn: _warn, ...deps } = h.deps;
  reg = registerIpc(deps);
  answers.length = 0;
});

afterEach(() => {
  reg.dispose();
  for (const s of spies) s.mockRestore();
});

async function setKey(value: unknown): Promise<unknown> {
  const r = await h.call('setApiKey', { apiKey: value });
  answers.push(r);
  return r;
}

function everythingCaptured(): string {
  return JSON.stringify({
    answers,
    pushes: h.win.sent,
    dialogs: h.dialog.messageBoxes,
    console: spies.map((s) => s.mock.calls),
    stats: reg.stats(),
  });
}

describe('API key canary (SR-100)', () => {
  it('never leaks through any path', async () => {
    // Valid, confirmed.
    expect(await setKey(CANARY)).toEqual({
      ok: true,
      data: { outcome: 'saved', configured: true },
    });
    expect(h.apiKey.set).toHaveBeenCalledWith(CANARY);
    // Cancelled.
    h.dialog.respond(1);
    expect(await setKey(CANARY)).toEqual({ ok: true, data: { outcome: 'cancelled' } });
    // Invalid inputs (with spaces, too long, inside another field).
    await setKey(`${CANARY} ${CANARY}`);
    await setKey(CANARY.repeat(10));
    answers.push(await h.call('setApiKey', { apiKey: CANARY, extra: CANARY }));
    answers.push(await h.call('getApiKeyStatus', { apiKey: CANARY }));
    // `set` fails with a clean problem, with a problem that leaks the key, and by throwing with it.
    h.apiKey.set.mockResolvedValueOnce({
      ok: false,
      error: {
        type: 'urn:escritorio:problem:encryption-unavailable',
        title: 'Criptografia do sistema indisponível',
        status: 503,
        code: 'ENCRYPTION_UNAVAILABLE',
      },
    });
    await setKey(CANARY);
    h.apiKey.set.mockResolvedValueOnce({
      ok: false,
      error: {
        type: 'urn:escritorio:problem:internal-error',
        title: 'Erro interno',
        status: 500,
        code: 'INTERNAL_ERROR',
        detail: `chave ${CANARY}`,
      },
    });
    await setKey(CANARY);
    h.apiKey.set.mockRejectedValueOnce(new Error(`failed with ${CANARY}`));
    await setKey(CANARY);
    // Status and removal after it.
    answers.push(await h.call('getApiKeyStatus'), await h.call('removeApiKey'));

    const codes = answers.map(
      (a) => (a as { ok: boolean; error?: { code: string } }).error?.code ?? 'OK',
    );
    expect(codes).toEqual([
      'OK',
      'OK',
      'VALIDATION_FAILED',
      'VALIDATION_FAILED',
      'VALIDATION_FAILED',
      'VALIDATION_FAILED',
      'ENCRYPTION_UNAVAILABLE',
      'INTERNAL_ERROR',
      'INTERNAL_ERROR',
      'OK',
      'OK',
    ]);
    const captured = everythingCaptured();
    expect(captured).not.toContain(CANARY);
    // Not even a recognisable piece of it.
    expect(captured).not.toContain(CANARY.slice(14, 40));
  });
});
