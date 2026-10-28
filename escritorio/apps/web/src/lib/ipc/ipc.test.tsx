import {
  IPC_CONTRACT,
  IPC_METHOD_NAMES,
  problem,
  type EscritorioApi,
  type InvokeMethodName,
  type IpcOutput,
  type Result,
  type SubscribeMethodName,
} from '@escritorio/contracts';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { isFixtureAdapter } from './adapter-kind';
import { createDefaultApi, createLazyApi } from './api';
import { EscritorioProvider, useEscritorio } from './context';
import { NO_INPUT_METHODS, SUBSCRIBE_METHODS, isInvokeMethod } from './no-input';
import { registerNativeConfirmHandler, requestNativeConfirmation } from './native-confirm';
import { useConnectionState } from './use-connection-state';
import { useIpcPages } from './use-ipc-pages';
import { useIpcQuery } from './use-ipc-query';
import { useIpcSubscription } from './use-ipc-subscription';

afterEach(() => {
  vi.unstubAllEnvs();
  delete (window as { escritorio?: unknown }).escritorio;
});

type Listener = (payload: never) => void;

/** An API whose invokes are mocks and whose pushes can be fired by the test. */
function stubApi(
  overrides: Partial<Record<InvokeMethodName, (input?: unknown) => Promise<Result<unknown>>>> = {},
) {
  const listeners = new Map<SubscribeMethodName, Set<Listener>>();
  const calls: { method: string; args: unknown[] }[] = [];
  const api: Record<string, unknown> = {};
  for (const name of IPC_METHOD_NAMES) {
    if (isInvokeMethod(name)) {
      api[name] = (...args: unknown[]) => {
        calls.push({ method: name, args });
        const handler = overrides[name];
        return handler ? handler(args[0]) : Promise.resolve({ ok: true, data: {} });
      };
    } else {
      api[name] = (listener: Listener) => {
        const set = listeners.get(name) ?? new Set();
        set.add(listener);
        listeners.set(name, set);
        return () => {
          set.delete(listener);
        };
      };
    }
  }
  return {
    api: api as unknown as EscritorioApi,
    calls,
    fire: (name: SubscribeMethodName, payload: unknown) => {
      for (const l of [...(listeners.get(name) ?? [])]) l(payload as never);
    },
    count: (name: SubscribeMethodName) => listeners.get(name)?.size ?? 0,
  };
}

function wrap(api: EscritorioApi) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <EscritorioProvider api={api}>{children}</EscritorioProvider>;
  };
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const sessionsPage = (ids: string[]): Result<IpcOutput<'listSessions'>> => ({
  ok: true,
  data: {
    items: ids.map((id) => ({
      sessionId: id,
      projectId: '018f0000-0000-7000-8000-000000000001',
      origin: 'external' as const,
      status: 'active' as const,
      title: null,
      startedAt: '2026-10-28T10:00:00.000Z',
      lastEventAt: '2026-10-28T10:00:00.000Z',
      activeAgents: 1,
      needsAttention: false,
    })),
    nextCursor: null,
  },
});

describe('the method lists match the contract', () => {
  it('knows exactly the subscribe methods and the methods without an argument', () => {
    expect([...SUBSCRIBE_METHODS].sort()).toEqual(
      IPC_METHOD_NAMES.filter((n) => IPC_CONTRACT[n].kind === 'subscribe').sort(),
    );
    // A union input (getMetrics) has no `shape`: it always takes an argument.
    const noInput = IPC_METHOD_NAMES.filter((n) => {
      const spec = IPC_CONTRACT[n];
      if (spec.kind !== 'invoke') return false;
      const { shape } = spec.input as unknown as { shape?: object };
      return shape !== undefined && Object.keys(shape).length === 0;
    });
    expect([...NO_INPUT_METHODS].sort()).toEqual([...noInput].sort());
  });
});

describe('createLazyApi and createDefaultApi', () => {
  it('waits for the loader, forwards the call, and attaches subscriptions late; unsubscribing early never attaches', async () => {
    const real = stubApi({
      getApiKeyStatus: () => Promise.resolve({ ok: true, data: { configured: true } }),
    });
    const gate = deferred<EscritorioApi>();
    const load = vi.fn(() => gate.promise);
    const lazy = createLazyApi(load);
    expect(load).not.toHaveBeenCalled();
    const heard = vi.fn();
    const off = lazy.onSessionsChanged(heard);
    const early = lazy.onSessionsChanged(heard);
    early();
    const pending = lazy.getApiKeyStatus();
    gate.resolve(real.api);
    expect(await pending).toEqual({ ok: true, data: { configured: true } });
    expect(real.calls[0]).toEqual({ method: 'getApiKeyStatus', args: [] });
    expect(real.count('onSessionsChanged')).toBe(1);
    real.fire('onSessionsChanged', { sessionIds: ['abcdefgh-1'] });
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    expect(real.count('onSessionsChanged')).toBe(0);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('a loader that fails makes every call HOST_UNAVAILABLE instead of throwing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const lazy = createLazyApi(() => Promise.reject(new Error('boom')));
    expect(await lazy.listProjects({})).toMatchObject({
      ok: false,
      error: { code: 'HOST_UNAVAILABLE' },
    });
    log.mockRestore();
  });

  it('uses window.escritorio when it exists, the fixture adapter otherwise, and never fixtures with the preload flag', async () => {
    const real = stubApi();
    (window as { escritorio?: EscritorioApi }).escritorio = real.api;
    // SR-116: in tests the preload is wrapped by the secret tripwire, so the calls reach it through a wrapper.
    const viaPreload = createDefaultApi();
    expect(await viaPreload.getApiKeyStatus()).toEqual(await real.api.getApiKeyStatus());
    expect(real.calls.filter((c) => c.method === 'getApiKeyStatus')).toHaveLength(2);
    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_ADAPTER', 'fixtures');
    const viaFixtures = createDefaultApi();
    expect(viaFixtures).not.toBe(real.api);
    expect(viaFixtures).not.toBe(viaPreload);
    delete (window as { escritorio?: unknown }).escritorio;
    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_ADAPTER', 'preload');
    expect(await createDefaultApi().getHooksStatus()).toMatchObject({
      ok: false,
      error: { code: 'HOST_UNAVAILABLE' },
    });
    expect(createDefaultApi().onEvents(() => undefined)).toBeTypeOf('function');
    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_ADAPTER', '');
    expect(createDefaultApi()).toBeDefined();
  });

  it('the default API loads the fixture adapter on demand', async () => {
    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_ADAPTER', 'fixtures');
    const api = createDefaultApi();
    // the adapter fetches /fixtures from the own origin; there is no server in the test, so it answers HOST_UNAVAILABLE for lists
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetchMock = vi.fn(() => Promise.resolve(new Response('', { status: 404 })));
    vi.stubGlobal('fetch', fetchMock);
    expect(await api.getSoundSettings()).toMatchObject({ ok: true, data: { muted: false } });
    expect(await api.listProjects({})).toMatchObject({
      ok: false,
      error: { code: 'HOST_UNAVAILABLE' },
    });
    expect(fetchMock).toHaveBeenCalledWith('/fixtures/manifest.json');
    vi.unstubAllGlobals();
    log.mockRestore();
  });
});

describe('EscritorioProvider', () => {
  it('useEscritorio needs the provider', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderHook(() => useEscritorio())).toThrow(/EscritorioProvider/);
    log.mockRestore();
  });

  it('gives the API it was handed', () => {
    const { api } = stubApi();
    const { result } = renderHook(() => useEscritorio(), { wrapper: wrap(api) });
    expect(result.current).toBe(api);
  });
});

describe('useIpcQuery', () => {
  it('goes from loading to ready, unwrapping the Result', async () => {
    const { api } = stubApi({ listSessions: () => Promise.resolve(sessionsPage(['abcdefgh-1'])) });
    const { result } = renderHook(() => useIpcQuery('listSessions', {}), { wrapper: wrap(api) });
    expect(result.current.status).toBe('loading');
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    if (result.current.status === 'ready') {
      expect(result.current.data.items.map((s) => s.sessionId)).toEqual(['abcdefgh-1']);
      expect(result.current.refreshing).toBe(false);
    }
  });

  it('turns a failed Result into an error with the Problem', async () => {
    const { api } = stubApi({
      listSessions: () => Promise.resolve({ ok: false, error: problem('HOST_UNAVAILABLE') }),
    });
    const { result } = renderHook(() => useIpcQuery('listSessions', {}), { wrapper: wrap(api) });
    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });
    if (result.current.status === 'error')
      expect(result.current.problem.code).toBe('HOST_UNAVAILABLE');
  });

  it('does not fetch while the input is null, and calls argument-less methods without an argument', async () => {
    const stub = stubApi({
      getApiKeyStatus: () => Promise.resolve({ ok: true, data: { configured: false } }),
    });
    const { result, rerender } = renderHook(
      ({ input }: { input: object | null }) =>
        useIpcQuery('getApiKeyStatus', input as Record<string, never>),
      {
        wrapper: wrap(stub.api),
        initialProps: { input: null as object | null },
      },
    );
    expect(result.current.status).toBe('loading');
    expect(stub.calls).toHaveLength(0);
    rerender({ input: {} });
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect(stub.calls).toEqual([{ method: 'getApiKeyStatus', args: [] }]);
  });

  it('a new input goes back to loading and an old answer that arrives late is dropped', async () => {
    const slow = deferred<Result<IpcOutput<'listSessions'>>>();
    const fast = deferred<Result<IpcOutput<'listSessions'>>>();
    const pending = [slow, fast];
    const { api } = stubApi({ listSessions: () => (pending.shift() ?? fast).promise });
    const { result, rerender } = renderHook(
      ({ status }: { status: 'active' | 'ended' }) => useIpcQuery('listSessions', { status }),
      {
        wrapper: wrap(api),
        initialProps: { status: 'active' as 'active' | 'ended' },
      },
    );
    rerender({ status: 'ended' });
    expect(result.current.status).toBe('loading');
    await act(async () => {
      fast.resolve(sessionsPage(['fast-session-1']));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    await act(async () => {
      slow.resolve(sessionsPage(['stale-session-1']));
      await Promise.resolve();
    });
    if (result.current.status === 'ready')
      expect(result.current.data.items[0]?.sessionId).toBe('fast-session-1');
  });

  it('refetch keeps the data on screen (refreshing) and shows the new answer', async () => {
    let n = 0;
    const second = deferred<Result<IpcOutput<'listSessions'>>>();
    const { api } = stubApi({
      listSessions: () => {
        n += 1;
        return n === 1 ? Promise.resolve(sessionsPage(['first-session-1'])) : second.promise;
      },
    });
    const { result } = renderHook(() => useIpcQuery('listSessions', {}), { wrapper: wrap(api) });
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    act(() => {
      result.current.refetch();
    });
    await waitFor(() => {
      expect(result.current).toMatchObject({ status: 'ready', refreshing: true });
    });
    await act(async () => {
      second.resolve(sessionsPage(['second-session-1']));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current).toMatchObject({ status: 'ready', refreshing: false });
    });
    if (result.current.status === 'ready')
      expect(result.current.data.items[0]?.sessionId).toBe('second-session-1');
  });

  it('refetches when onSessionsChanged names a session it watches (bursts become one call), not for others', async () => {
    const stub = stubApi({ listSessions: () => Promise.resolve(sessionsPage(['abcdefgh-1'])) });
    const { result } = renderHook(
      () => useIpcQuery('listSessions', {}, { refetchOnSessionsChanged: ['abcdefgh-1'] }),
      {
        wrapper: wrap(stub.api),
      },
    );
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    // The coalescing window (100 ms) runs on a controlled clock (QA-111): past it, nothing was asked for another session.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      act(() => {
        stub.fire('onSessionsChanged', { sessionIds: ['other-session-9'] });
      });
      act(() => {
        vi.advanceTimersByTime(160);
      });
      expect(stub.calls.filter((c) => c.method === 'listSessions')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
    act(() => {
      stub.fire('onSessionsChanged', { sessionIds: ['abcdefgh-1'] });
      stub.fire('onSessionsChanged', { sessionIds: ['abcdefgh-1'] });
      stub.fire('onSessionsChanged', { sessionIds: ['abcdefgh-1'] });
    });
    await waitFor(() => {
      expect(stub.calls.filter((c) => c.method === 'listSessions')).toHaveLength(2);
    });
  });

  it("'all' watches every session and extra channels refetch too; unmounting unsubscribes", async () => {
    const stub = stubApi({ listSessions: () => Promise.resolve(sessionsPage([])) });
    const { result, unmount } = renderHook(
      () =>
        useIpcQuery(
          'listSessions',
          {},
          { refetchOnSessionsChanged: 'all', refetchOn: ['onConnectionState'] },
        ),
      { wrapper: wrap(stub.api) },
    );
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    act(() => {
      stub.fire('onConnectionState', {});
    });
    await waitFor(() => {
      expect(stub.calls.filter((c) => c.method === 'listSessions')).toHaveLength(2);
    });
    unmount();
    expect(stub.count('onSessionsChanged')).toBe(0);
    expect(stub.count('onConnectionState')).toBe(0);
  });

  it('two components asking the same thing share one call', async () => {
    const stub = stubApi({ listSessions: () => Promise.resolve(sessionsPage(['abcdefgh-1'])) });
    function Reader({ id }: { id: string }) {
      const q = useIpcQuery('listSessions', {});
      return <p data-testid={id}>{q.status}</p>;
    }
    render(
      <EscritorioProvider api={stub.api}>
        <Reader id="a" />
        <Reader id="b" />
      </EscritorioProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('a')).toHaveTextContent('ready');
      expect(screen.getByTestId('b')).toHaveTextContent('ready');
    });
    expect(stub.calls.filter((c) => c.method === 'listSessions')).toHaveLength(1);
  });
});

describe('useIpcSubscription and useConnectionState', () => {
  it('subscribes once, follows a changing listener, and unsubscribes on unmount', () => {
    const stub = stubApi();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ listener }: { listener: (p: unknown) => void }) => {
        useIpcSubscription('onNotification', listener);
      },
      { wrapper: wrap(stub.api), initialProps: { listener: first } },
    );
    expect(stub.count('onNotification')).toBe(1);
    rerender({ listener: second });
    expect(stub.count('onNotification')).toBe(1);
    stub.fire('onNotification', { a: 1 });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith({ a: 1 });
    unmount();
    expect(stub.count('onNotification')).toBe(0);
  });

  it('the connection state is null until read, then follows the pushes', async () => {
    const state = {
      ingest: 'live',
      controlServer: 'up',
      hooks: 'installed',
      lastEventAt: null,
    } as const;
    const stub = stubApi({ getConnectionState: () => Promise.resolve({ ok: true, data: state }) });
    const { result } = renderHook(() => useConnectionState(), { wrapper: wrap(stub.api) });
    expect(result.current).toBeNull();
    await waitFor(() => {
      expect(result.current).toEqual(state);
    });
    act(() => {
      stub.fire('onConnectionState', { ...state, ingest: 'catching_up' });
    });
    expect(result.current?.ingest).toBe('catching_up');
  });
});

describe('useIpcPages', () => {
  it('reads every page, gives the items as they arrive and stops at the cap', async () => {
    const pages = [
      { items: [1, 2], nextCursor: 'ca' },
      { items: [3, 4], nextCursor: 'cb' },
      { items: [5], nextCursor: null },
    ];
    const cursors: (string | undefined)[] = [];
    const stub = stubApi({
      getSessionTimeline: (input) => {
        const { cursor } = input as { cursor?: string };
        cursors.push(cursor);
        const page = pages[cursor === undefined ? 0 : cursor === 'ca' ? 1 : 2];
        return Promise.resolve({ ok: true, data: page });
      },
    });
    const { result } = renderHook(
      () => useIpcPages('getSessionTimeline', { sessionId: 'abcdefgh-1' }),
      { wrapper: wrap(stub.api) },
    );
    expect(result.current).toMatchObject({ status: 'loading', items: [] });
    await waitFor(() => {
      expect(result.current.complete).toBe(true);
    });
    expect(result.current.items).toEqual([1, 2, 3, 4, 5]);
    expect(cursors).toEqual([undefined, 'ca', 'cb']);

    const capped = renderHook(
      () => useIpcPages('getSessionTimeline', { sessionId: 'abcdefgh-1' }, { maxItems: 3 }),
      { wrapper: wrap(stub.api) },
    );
    await waitFor(() => {
      expect(capped.result.current.complete).toBe(true);
    });
    expect(capped.result.current).toMatchObject({ truncated: true });
    expect(capped.result.current.items).toEqual([1, 2, 3, 4]);
  });

  it('reports an error page and waits while the input is null', async () => {
    const stub = stubApi({
      getSessionTimeline: () => Promise.resolve({ ok: false, error: problem('SESSION_NOT_FOUND') }),
    });
    const idle = renderHook(() => useIpcPages('getSessionTimeline', null), {
      wrapper: wrap(stub.api),
    });
    expect(idle.result.current.status).toBe('loading');
    expect(stub.calls).toHaveLength(0);
    const { result } = renderHook(
      () => useIpcPages('getSessionTimeline', { sessionId: 'abcdefgh-1' }),
      { wrapper: wrap(stub.api) },
    );
    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });
    expect(result.current.problem?.code).toBe('SESSION_NOT_FOUND');
  });
});

describe('native confirmation registry', () => {
  it('cancels when no host is mounted, and asks the registered host otherwise', async () => {
    expect(await requestNativeConfirmation({ method: 'stopAgent', input: {} })).toBe(false);
    const handler = vi.fn(() => Promise.resolve(true));
    const unregister = registerNativeConfirmHandler(handler);
    expect(await requestNativeConfirmation({ method: 'stopAgent', input: { a: 1 } })).toBe(true);
    expect(handler).toHaveBeenCalledWith({ method: 'stopAgent', input: { a: 1 } });
    unregister();
    expect(await requestNativeConfirmation({ method: 'stopAgent', input: {} })).toBe(false);
  });
});

describe('isFixtureAdapter', () => {
  it('follows the same decision as createDefaultApi', () => {
    // dev / tests without a preload: the fixture adapter
    expect(isFixtureAdapter()).toBe(true);
    (window as { escritorio?: EscritorioApi }).escritorio = stubApi().api;
    expect(isFixtureAdapter()).toBe(false);
    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_ADAPTER', 'fixtures');
    expect(isFixtureAdapter()).toBe(true);
    delete (window as { escritorio?: unknown }).escritorio;
    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_ADAPTER', 'preload');
    // a preload build never talks to the fixtures, even without a preload
    expect(isFixtureAdapter()).toBe(false);
  });
});
