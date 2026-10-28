// QA-212 (O3-CORR-2.2): every invoke channel exists before the window loads; a call made while the runtime is still
// starting gets the right answer once it is ready, never "No handler registered".
import { createUuidV7Generator, ipcChannel } from '@escritorio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createIpcGate, NOT_READY_DETAIL, type IpcGate } from './ipc-gate.ts';
import { INVOKE_METHODS, registerIpc } from './register.ts';
import { asResult, dataOf, errorCode, fakeIpcMain, setup, type Harness } from './test-support.ts';
import type { IpcInvokeEventLike, IpcRegistration } from './types.ts';

const CHANNELS = INVOKE_METHODS.map((m) => ipcChannel(m));

let gate: IpcGate | undefined;
let reg: IpcRegistration | undefined;
let base: Harness | undefined;
afterEach(() => {
  reg?.dispose();
  gate?.dispose();
  base?.reg.dispose();
  reg = undefined;
  gate = undefined;
  base = undefined;
  vi.useRealTimers();
});

/** A harness whose own registration is gone: its fakes are reused behind the gate. */
function fakesOnly(): Harness {
  const h = setup();
  h.reg.dispose();
  return h;
}

describe('IPC gate (QA-212)', () => {
  it('registers every invoke channel at once, before any runtime exists', () => {
    const electron = fakeIpcMain();
    gate = createIpcGate({ ipcMain: electron, channels: CHANNELS, newId: createUuidV7Generator() });
    expect([...electron.handlers.keys()].sort()).toEqual([...CHANNELS].sort());
  });

  it('a call before the runtime is ready receives the right answer afterwards (not "No handler")', async () => {
    base = fakesOnly();
    const electron = fakeIpcMain();
    gate = createIpcGate({ ipcMain: electron, channels: CHANNELS, newId: createUuidV7Generator() });
    const event = base.event;
    const call = (method: (typeof INVOKE_METHODS)[number], input?: unknown): Promise<unknown> => {
      const listener = electron.handlers.get(ipcChannel(method));
      if (listener === undefined) throw new Error(`No handler registered for '${method}'`);
      return listener(event, input);
    };
    // The window already calls (banners of the shell): nothing is registered by the runtime yet.
    let settled = false;
    const connection = call('getConnectionState').then((v) => {
      settled = true;
      return v;
    });
    const hooks = call('getHooksStatus');
    const sessions = call('listSessions', { limit: 10 });
    const pending = call('listPendingInteractions', {});
    await Promise.resolve();
    expect(settled).toBe(false);

    // The runtime comes up (registerIpc at its step 7, with the gate as its ipcMain).
    reg = registerIpc({ ...base.deps, electron: { ...base.deps.electron, ipcMain: gate.ipcMain } });

    expect(dataOf(await connection)).toMatchObject({
      ingest: 'live',
      controlServer: 'up',
      lastErrorCode: null,
    });
    expect(dataOf(await hooks)).toMatchObject({ state: 'not_installed' });
    expect(asResult(await sessions).ok).toBe(true);
    expect(dataOf(await pending)).toEqual({ items: [] });
    // Later calls go straight to the dispatcher.
    expect(dataOf(await call('getConnectionState')).controlServer).toBe('up');
    expect(gate.stats()).toMatchObject({ waitedAndServed: 4, served: 1, unavailable: 0 });
  });

  it('the early call still goes through the dispatcher checks (sender)', async () => {
    base = fakesOnly();
    const electron = fakeIpcMain();
    gate = createIpcGate({ ipcMain: electron, channels: CHANNELS, newId: createUuidV7Generator() });
    const foreign: IpcInvokeEventLike = {
      sender: base.win.webContents,
      senderFrame: { url: 'https://evil.example/', processId: 1, routingId: 9 },
    };
    const listener = electron.handlers.get(ipcChannel('getConnectionState'));
    const answer = listener?.(foreign);
    reg = registerIpc({ ...base.deps, electron: { ...base.deps.electron, ipcMain: gate.ipcMain } });
    expect(errorCode(await answer)).toBe('SENDER_REJECTED');
  });

  it('a runtime that never comes: HOST_UNAVAILABLE after the deadline, at once after fail()', async () => {
    vi.useFakeTimers();
    const electron = fakeIpcMain();
    const warnings: string[] = [];
    gate = createIpcGate({
      ipcMain: electron,
      channels: CHANNELS,
      newId: createUuidV7Generator(),
      readyTimeoutMs: 1_000,
      warn: (c) => warnings.push(c),
    });
    const event = setup().event;
    const listener = electron.handlers.get(ipcChannel('getConnectionState'));
    const late = listener?.(event);
    vi.advanceTimersByTime(1_000);
    const r = asResult(await late);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('HOST_UNAVAILABLE');
      expect(r.error.detail).toBe(NOT_READY_DETAIL);
      expect(r.error.instance).toMatch(/^urn:escritorio:request:/);
    }
    expect(warnings).toEqual(['ipc_ready_timeout']);

    const waiting = listener?.(event);
    gate.fail();
    expect(errorCode(await waiting)).toBe('HOST_UNAVAILABLE');
    expect(errorCode(await listener?.(event))).toBe('HOST_UNAVAILABLE');
  });

  it('bounds the calls waiting at once', async () => {
    const electron = fakeIpcMain();
    gate = createIpcGate({
      ipcMain: electron,
      channels: CHANNELS,
      newId: createUuidV7Generator(),
      maxWaiting: 2,
    });
    const event = setup().event;
    const listener = electron.handlers.get(ipcChannel('getConnectionState'));
    void listener?.(event);
    void listener?.(event);
    expect(errorCode(await listener?.(event))).toBe('HOST_UNAVAILABLE');
  });

  it('shutdown: after the runtime removed its handlers the channels answer HOST_UNAVAILABLE; dispose removes them', async () => {
    base = fakesOnly();
    const electron = fakeIpcMain();
    gate = createIpcGate({ ipcMain: electron, channels: CHANNELS, newId: createUuidV7Generator() });
    reg = registerIpc({ ...base.deps, electron: { ...base.deps.electron, ipcMain: gate.ipcMain } });
    const listener = electron.handlers.get(ipcChannel('getConnectionState'));
    expect(asResult(await listener?.(base.event)).ok).toBe(true);
    reg.dispose();
    reg = undefined;
    expect(errorCode(await listener?.(base.event))).toBe('HOST_UNAVAILABLE');
    gate.dispose();
    expect(electron.handlers.size).toBe(0);
    expect([...electron.removed].sort()).toEqual([...CHANNELS].sort());
  });
});
