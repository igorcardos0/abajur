// window.escritorio (SR-073): exactly IPC_METHOD_NAMES, frozen, outputs validated, listeners get only the payload.
import {
  IPC_CONTRACT,
  IPC_METHOD_NAMES,
  ipcChannel,
  problem,
  type IpcMethodName,
} from '@escritorio/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createEscritorioApi, type IpcRendererLike } from './api.ts';

const SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';

function fakeRenderer(answer: (channel: string, args: unknown[]) => unknown = () => undefined) {
  const listeners = new Map<string, Set<(event: unknown, ...args: unknown[]) => void>>();
  const invoke = vi.fn((channel: string, ...args: unknown[]) =>
    Promise.resolve(answer(channel, args)),
  );
  const ipc: IpcRendererLike = {
    invoke,
    on: (channel, l) => {
      const set = listeners.get(channel) ?? new Set();
      set.add(l);
      listeners.set(channel, set);
    },
    removeListener: (channel, l) => {
      listeners.get(channel)?.delete(l);
    },
  };
  const emit = (name: IpcMethodName, ...args: unknown[]) => {
    for (const l of listeners.get(ipcChannel(name)) ?? [])
      l({ sender: 'event-object', ports: [] }, ...args);
  };
  return {
    ipc,
    invoke,
    emit,
    count: (name: IpcMethodName) => listeners.get(ipcChannel(name))?.size ?? 0,
  };
}

describe('createEscritorioApi', () => {
  it('exposes exactly the keys of IPC_METHOD_NAMES, all functions, frozen, nothing generic', () => {
    const api = createEscritorioApi(fakeRenderer().ipc) as unknown as Record<string, unknown>;
    expect(Object.keys(api).sort()).toEqual([...IPC_METHOD_NAMES].sort());
    expect(Object.isFrozen(api)).toBe(true);
    for (const key of Object.keys(api)) expect(typeof api[key], key).toBe('function');
    for (const generic of ['invoke', 'send', 'on', 'ipcRenderer', 'require', 'Buffer', 'process']) {
      expect(api[generic]).toBeUndefined();
    }
  });

  it('invoke methods call the method channel and return the validated result', async () => {
    const r = fakeRenderer((channel) =>
      channel === ipcChannel('getApiKeyStatus')
        ? { ok: true, data: { configured: true } }
        : undefined,
    );
    const api = createEscritorioApi(r.ipc);
    expect(await api.getApiKeyStatus()).toEqual({ ok: true, data: { configured: true } });
    // Methods without parameters send no argument, even if the page passes one.
    await (api.getApiKeyStatus as unknown as (x: unknown) => Promise<unknown>)({ apiKey: 'x' });
    expect(r.invoke.mock.calls).toEqual([
      [ipcChannel('getApiKeyStatus')],
      [ipcChannel('getApiKeyStatus')],
    ]);
    await api.listProjects({ limit: 5 });
    expect(r.invoke).toHaveBeenLastCalledWith(ipcChannel('listProjects'), { limit: 5 });
  });

  it('an answer that breaks the contract (or a rejected invoke) becomes INTERNAL_ERROR', async () => {
    const api1 = createEscritorioApi(
      fakeRenderer(() => ({ ok: true, data: { configured: true, apiKey: 'sk-ant-x' } })).ipc,
    );
    const r1 = await api1.getApiKeyStatus();
    expect(r1.ok).toBe(false);
    expect(r1.ok ? null : r1.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(r1)).not.toContain('sk-ant-x');
    const api2 = createEscritorioApi({
      ...fakeRenderer().ipc,
      invoke: () => Promise.reject(new Error('No handler')),
    });
    expect(await api2.getConnectionState()).toEqual({
      ok: false,
      error: problem('INTERNAL_ERROR'),
    });
    const api3 = createEscritorioApi(
      fakeRenderer(() => ({ ok: false, error: { ...problem('RATE_LIMITED'), stack: 'x' } })).ipc,
    );
    expect(((await api3.getConnectionState()) as { error: { code: string } }).error.code).toBe(
      'INTERNAL_ERROR',
    );
    const api4 = createEscritorioApi(
      fakeRenderer(() => ({ ok: false, error: problem('RATE_LIMITED') })).ipc,
    );
    expect(((await api4.getConnectionState()) as { error: { code: string } }).error.code).toBe(
      'RATE_LIMITED',
    );
  });

  it('startup race: "No handler registered" is retried with backoff, then answered as HOST_UNAVAILABLE', async () => {
    const noHandler = (): Promise<never> =>
      Promise.reject(
        new Error("Error invoking remote method 'x': Error: No handler registered for 'x'"),
      );
    const sleeps: number[] = [];
    const sleep = (ms: number): Promise<void> => {
      sleeps.push(ms);
      return Promise.resolve();
    };
    // Handlers appear on the third attempt: the page gets the real answer.
    let calls = 0;
    const late = createEscritorioApi(
      {
        ...fakeRenderer().ipc,
        invoke: () => {
          calls += 1;
          return calls < 3
            ? noHandler()
            : Promise.resolve({ ok: true, data: { configured: false } });
        },
      },
      { sleep },
    );
    expect(await late.getApiKeyStatus()).toEqual({ ok: true, data: { configured: false } });
    expect(calls).toBe(3);
    // Never registered: bounded wait, then HOST_UNAVAILABLE (not INTERNAL_ERROR).
    sleeps.length = 0;
    const never = createEscritorioApi({ ...fakeRenderer().ipc, invoke: noHandler }, { sleep });
    const r = await never.getConnectionState();
    expect(r.ok ? null : r.error.code).toBe('HOST_UNAVAILABLE');
    expect(sleeps.length).toBeGreaterThan(0);
    expect(sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(12_000);
  });

  it('listeners receive only the validated payload (one argument, no event); unsubscribe works once', () => {
    const r = fakeRenderer();
    const api = createEscritorioApi(r.ipc);
    const seen: unknown[][] = [];
    const off = api.onOpenSession((...args: unknown[]) => {
      seen.push(args);
    });
    expect(r.count('onOpenSession')).toBe(1);
    r.emit('onOpenSession', { sessionId: SESSION }, 'extra-arg');
    r.emit('onOpenSession', { sessionId: '../x' });
    r.emit('onOpenSession', { sessionId: SESSION, sender: 'x' });
    expect(seen).toEqual([[{ sessionId: SESSION }]]);
    off();
    off();
    expect(r.count('onOpenSession')).toBe(0);
    r.emit('onOpenSession', { sessionId: SESSION });
    expect(seen).toHaveLength(1);
  });

  it('a throwing page listener does not break the channel; a non-function listener is ignored', () => {
    const r = fakeRenderer();
    const api = createEscritorioApi(r.ipc);
    const good = vi.fn();
    api.onSessionsChanged(() => {
      throw new Error('page bug');
    });
    api.onSessionsChanged(good);
    expect(() => {
      r.emit('onSessionsChanged', { sessionIds: [SESSION] });
    }).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
    const off = (api.onSessionsChanged as unknown as (x: unknown) => () => void)('not a function');
    expect(typeof off).toBe('function');
    expect(r.count('onSessionsChanged')).toBe(2);
  });

  it('every subscription validates with its own contract payload', () => {
    const r = fakeRenderer();
    const api = createEscritorioApi(r.ipc) as unknown as Record<
      string,
      (l: (p: unknown) => void) => () => void
    >;
    for (const name of IPC_METHOD_NAMES) {
      if (IPC_CONTRACT[name].kind !== 'subscribe') continue;
      const seen: unknown[] = [];
      api[name]?.((p) => seen.push(p));
      r.emit(name, { definitely: 'not valid' });
      expect(seen, name).toEqual([]);
    }
  });
});
