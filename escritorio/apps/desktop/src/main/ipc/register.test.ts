// Dispatcher of the IPC layer: handler set, sender check (SR-074), strict input (SR-075), output validation, limits
// (SR-039), RFC 9457 problems and the call log.
import {
  IPC_CONTRACT,
  IPC_METHOD_NAMES,
  ProblemSchema,
  ipcChannel,
  type InvokeMethodName,
} from '@escritorio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { INVOKE_METHODS } from './register.ts';
import {
  AGENT,
  OTHER_SESSION,
  SESSION,
  asResult,
  dataOf,
  errorCode,
  fakeWindow,
  setup,
  type Harness,
} from './test-support.ts';
import type { IpcInvokeEventLike, WebFrameLike } from './types.ts';

let h: Harness | undefined;
afterEach(() => {
  h?.reg.dispose();
  h = undefined;
});

const contractInvokes = Object.entries(IPC_CONTRACT)
  .filter(([, spec]) => spec.kind === 'invoke')
  .map(([name]) => name)
  .sort();

describe('handler set', () => {
  it('registers exactly one ipcMain handler per invoke method of IPC_CONTRACT', () => {
    h = setup();
    expect([...INVOKE_METHODS].sort()).toEqual(contractInvokes);
    expect([...h.ipc.handlers.keys()].sort()).toEqual(
      contractInvokes.map((n) => ipcChannel(n as InvokeMethodName)).sort(),
    );
    // Subscriptions are pushes, never handlers.
    for (const name of IPC_METHOD_NAMES) {
      if (IPC_CONTRACT[name].kind === 'subscribe')
        expect(h.ipc.handlers.has(ipcChannel(name))).toBe(false);
    }
  });

  it('dispose removes every handler and subscription (idempotent)', () => {
    h = setup();
    expect(h.control.listeners()).toBe(1);
    expect(h.host.listeners()).toBe(1);
    expect(h.ingest.listeners()).toBe(2);
    expect(h.notifier.listeners()).toBe(2);
    h.reg.dispose();
    h.reg.dispose();
    expect(h.ipc.handlers.size).toBe(0);
    expect(h.ipc.removed).toHaveLength(contractInvokes.length);
    expect(h.control.listeners()).toBe(0);
    expect(h.host.listeners()).toBe(0);
    expect(h.ingest.listeners()).toBe(0);
    expect(h.notifier.listeners()).toBe(0);
  });
});

describe('sender check (SR-074)', () => {
  function rejected(harness: Harness, event: IpcInvokeEventLike): Promise<unknown> {
    return harness.call('listProjects', {}, event);
  }

  const cases: [string, (x: Harness) => IpcInvokeEventLike][] = [
    ['null senderFrame', (x) => ({ sender: x.win.webContents, senderFrame: null })],
    [
      'subframe (iframe) of the window',
      (x) => ({
        sender: x.win.webContents,
        senderFrame: { url: 'app://escritorio/frame.html', processId: 4, routingId: 99 },
      }),
    ],
    [
      'main frame at another origin',
      (x) => ({
        sender: x.win.webContents,
        senderFrame: { ...x.win.mainFrame, url: 'https://evil.example/' },
      }),
    ],
    [
      'about:blank / data: documents',
      (x) => ({
        sender: x.win.webContents,
        senderFrame: { ...x.win.mainFrame, url: 'about:blank' },
      }),
    ],
    [
      'URL with credentials',
      (x) => ({
        sender: x.win.webContents,
        senderFrame: { ...x.win.mainFrame, url: 'app://user:pw@escritorio/' },
      }),
    ],
    [
      'another webContents (other window)',
      () => {
        const other = fakeWindow();
        return { sender: other.webContents, senderFrame: other.mainFrame };
      },
    ],
    [
      'detached frame',
      (x) => ({ sender: x.win.webContents, senderFrame: { ...x.win.mainFrame, detached: true } }),
    ],
    [
      'senderFrame getter throws (frame gone)',
      (x) => ({
        sender: x.win.webContents,
        get senderFrame(): WebFrameLike {
          throw new Error('frame disposed');
        },
      }),
    ],
  ];

  it.each(cases)('rejects %s without running the handler', async (_label, make) => {
    h = setup();
    const r = await rejected(h, make(h));
    expect(errorCode(r)).toBe('SENDER_REJECTED');
    expect(h.ingest.queries.listProjects).not.toHaveBeenCalled();
    expect(
      ProblemSchema.safeParse(asResult(r).ok ? null : (r as { error: unknown }).error).success,
    ).toBe(true);
  });

  it('rejects a destroyed main window', async () => {
    h = setup();
    h.win.destroy();
    expect(errorCode(await h.call('listProjects', {}))).toBe('SENDER_REJECTED');
    expect(h.ingest.queries.listProjects).not.toHaveBeenCalled();
  });

  it('a confirmation-guarded action from a bad sender opens no dialog and changes nothing', async () => {
    h = setup();
    const ev = { sender: h.win.webContents, senderFrame: null };
    expect(
      errorCode(
        await h.call('deleteProject', { projectId: '019a2b3c-4d5e-7f60-8a1b-2c3d4e5f6a7b' }, ev),
      ),
    ).toBe('SENDER_REJECTED');
    expect(h.dialog.messageBoxes).toHaveLength(0);
    expect(h.ingest.queries.deleteProject).not.toHaveBeenCalled();
  });

  it('accepts the main frame of the main window at the allowed origin (frame identity by process/routing id)', async () => {
    h = setup();
    const r = await h.call(
      'listProjects',
      {},
      {
        sender: h.win.webContents,
        senderFrame: { url: 'app://escritorio/sessao/x', processId: 4, routingId: 1 },
      },
    );
    expect(asResult(r).ok).toBe(true);
    expect(h.reg.stats().sender_not_main_frame).toBeUndefined();
  });

  it('counts rejections by reason', async () => {
    h = setup();
    await h.call('listProjects', {}, { sender: h.win.webContents, senderFrame: null });
    expect(h.reg.stats().sender_no_frame).toBe(1);
    expect(h.reg.stats().SENDER_REJECTED).toBe(1);
  });
});

describe('input validation (SR-075)', () => {
  it('unknown fields are rejected with field errors that never carry the value', async () => {
    h = setup();
    const secret = 'C:\\Users\\vitima\\segredo-123';
    const r = await h.call('listSessions', { projectId: secret, sneaky: secret });
    expect(errorCode(r)).toBe('VALIDATION_FAILED');
    const json = JSON.stringify(r);
    expect(json).not.toContain('segredo-123');
    expect(json).not.toContain('sneaky');
    const problem = (r as { error: { errors: { path: string; code: string }[] } }).error;
    expect(problem.errors.map((e) => e.code)).toContain('UNRECOGNIZED_KEYS');
    expect(problem.errors.map((e) => e.path)).toContain('projectId');
    expect(h.ingest.queries.listSessions).not.toHaveBeenCalled();
  });

  it('record keys from the input never appear in error paths', async () => {
    h = setup();
    const r = await h.call('answerQuestion', {
      sessionId: SESSION,
      requestId: '58e8f1b6-5b07-4fe5-ad8b-4256ca81d06b',
      toolUseId: 'toolu_1',
      inputSha256: 'a'.repeat(64),
      answers: { 'C:\\pasta secreta\\x': 42 },
    });
    expect(errorCode(r)).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(r)).not.toContain('secreta');
  });

  it('methods without parameters accept only undefined or {}', async () => {
    h = setup();
    expect(asResult(await h.call('getApiKeyStatus')).ok).toBe(true);
    expect(asResult(await h.call('getApiKeyStatus', {})).ok).toBe(true);
    expect(errorCode(await h.call('getApiKeyStatus', { x: 1 }))).toBe('VALIDATION_FAILED');
    expect(errorCode(await h.call('getApiKeyStatus', null))).toBe('VALIDATION_FAILED');
    expect(errorCode(await h.call('getApiKeyStatus', 'x'))).toBe('VALIDATION_FAILED');
  });

  it('__proto__ from JSON is rejected', async () => {
    h = setup();
    const input = JSON.parse('{"__proto__":{"polluted":1}}') as unknown;
    expect(errorCode(await h.call('listProjects', input))).toBe('VALIDATION_FAILED');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('a hostile input object (throwing getter) becomes VALIDATION_FAILED, not a crash', async () => {
    h = setup();
    const hostile = {
      get limit(): number {
        throw new Error('boom');
      },
    };
    expect(errorCode(await h.call('listProjects', hostile))).toBe('VALIDATION_FAILED');
  });
});

describe('output and errors (RFC 9457)', () => {
  it('an output that breaks the contract becomes INTERNAL_ERROR and is counted', async () => {
    h = setup();
    h.ingest.queries.listProjects.mockResolvedValueOnce({
      ok: true,
      data: { items: [{ projectId: 'not-a-uuid' } as never], nextCursor: null },
    });
    const r = await h.call('listProjects', {});
    expect(errorCode(r)).toBe('INTERNAL_ERROR');
    expect(h.reg.stats()['output_invalid:listProjects']).toBe(1);
  });

  it('a throwing handler becomes INTERNAL_ERROR without stack or path', async () => {
    h = setup();
    h.ingest.queries.listProjects.mockRejectedValueOnce(
      new Error('falhou em C:\\Users\\x\\db.sqlite\n    at x'),
    );
    const r = await h.call('listProjects', {});
    expect(errorCode(r)).toBe('INTERNAL_ERROR');
    const json = JSON.stringify(r);
    expect(json).not.toContain('db.sqlite');
    expect(json).not.toContain('stack');
  });

  it('a problem from a dependency is re-validated (unsafe detail -> bare INTERNAL_ERROR) and gets the instance', async () => {
    h = setup();
    h.ingest.queries.getSession.mockResolvedValueOnce({
      ok: false,
      error: {
        type: 'urn:escritorio:problem:not-found',
        title: 't',
        status: 404,
        code: 'NOT_FOUND',
        detail: 'C:\\x',
      },
    });
    const r = await h.call('getSession', { sessionId: SESSION });
    expect(errorCode(r)).toBe('INTERNAL_ERROR');
    const r2 = await h.call('getSession', { sessionId: OTHER_SESSION });
    expect(asResult(r2).ok).toBe(true);
    h.ingest.queries.getSession.mockResolvedValueOnce({
      ok: false,
      error: {
        type: 'urn:escritorio:problem:session-not-found',
        title: 'Sessão não encontrada',
        status: 404,
        code: 'SESSION_NOT_FOUND',
      },
    });
    const r3 = asResult(await h.call('getSession', { sessionId: SESSION }));
    expect(r3.ok).toBe(false);
    if (!r3.ok) {
      expect(r3.error.code).toBe('SESSION_NOT_FOUND');
      expect(r3.error.instance).toMatch(/^urn:escritorio:request:[0-9a-f-]{36}$/);
    }
  });

  it('logs only { method, code, durationMs }', async () => {
    h = setup();
    await h.call('listProjects', {});
    await h.call('listProjects', { bad: 'x'.repeat(40) });
    expect(h.logs).toHaveLength(2);
    for (const record of h.logs)
      expect(Object.keys(record).sort()).toEqual(['code', 'durationMs', 'method']);
    expect(h.logs.map((l) => l.code)).toEqual(['OK', 'VALIDATION_FAILED']);
  });

  it('after dispose a late call answers HOST_UNAVAILABLE', async () => {
    h = setup();
    const listener = h.ipc.handlers.get(ipcChannel('listProjects'));
    h.reg.dispose();
    const r = await listener?.(h.event, {});
    expect(errorCode(r)).toBe('HOST_UNAVAILABLE');
  });
});

describe('rate limits (SR-039)', () => {
  it('the 11th message to the same agent in a minute is RATE_LIMITED; another agent is not', async () => {
    h = setup();
    for (let i = 0; i < 10; i += 1) {
      expect(
        asResult(
          await h.call('sendMessage', {
            sessionId: SESSION,
            agentId: AGENT,
            text: `m${String(i)}`,
          }),
        ).ok,
      ).toBe(true);
    }
    expect(
      errorCode(await h.call('sendMessage', { sessionId: SESSION, agentId: AGENT, text: 'x' })),
    ).toBe('RATE_LIMITED');
    expect(
      asResult(await h.call('sendMessage', { sessionId: SESSION, agentId: null, text: 'x' })).ok,
    ).toBe(true);
    expect(h.control.api.enqueueMessage).toHaveBeenCalledTimes(11);
    h.clock.advance(60_000);
    expect(
      asResult(await h.call('sendMessage', { sessionId: SESSION, agentId: AGENT, text: 'y' })).ok,
    ).toBe(true);
  });

  it('pause/resume share 30 per minute for the app', async () => {
    h = setup();
    for (let i = 0; i < 15; i += 1) {
      await h.call('pauseAgent', { sessionId: SESSION, agentId: AGENT });
      await h.call('resumeAgent', { sessionId: SESSION, agentId: AGENT });
    }
    expect(errorCode(await h.call('pauseAgent', { sessionId: OTHER_SESSION, agentId: null }))).toBe(
      'RATE_LIMITED',
    );
    expect(h.control.api.pause).toHaveBeenCalledTimes(15);
  });

  it('one-at-a-time methods answer OPERATION_IN_PROGRESS while one runs', async () => {
    h = setup();
    let release!: () => void;
    h.hooks.install.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve({ ok: true, data: { backupCreated: false, backupFileName: null } });
          };
        }),
    );
    const first = h.call('installHooks');
    await vi.waitFor(() => {
      expect(h?.hooks.install).toHaveBeenCalledTimes(1);
    });
    expect(errorCode(await h.call('uninstallHooks'))).toBe('OPERATION_IN_PROGRESS');
    expect(errorCode(await h.call('installHooks'))).toBe('OPERATION_IN_PROGRESS');
    release();
    expect(dataOf(await first).outcome).toBe('installed');
    expect(asResult(await h.call('uninstallHooks')).ok).toBe(true);
  });
});
