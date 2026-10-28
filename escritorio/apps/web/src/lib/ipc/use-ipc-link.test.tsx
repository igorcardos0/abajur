// Health of the link (O2-FE-02): one heartbeat per provider, the three transitions with a fake clock, the visibility gate,
// the `preload` build without a preload, and what happens to the reads when the link comes back.
import {
  IPC_METHOD_NAMES,
  problem,
  type EscritorioApi,
  type InvokeMethodName,
  type IpcOutput,
  type Result,
} from '@escritorio/contracts';
import { act, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultApi } from './api';
import { EscritorioProvider } from './context';
import { BEAT_MS, GIVE_UP_MS } from './link-monitor';
import { isInvokeMethod } from './no-input';
import { useConnectionState } from './use-connection-state';
import { useIpcLink } from './use-ipc-link';
import { useIpcQuery } from './use-ipc-query';

type State = IpcOutput<'getConnectionState'>;

const STATE: State = {
  ingest: 'live',
  controlServer: 'up',
  hooks: 'installed',
  lastEventAt: null,
};

/** An API whose `getConnectionState` follows `link.up`, and whose other methods are counted. */
function linkApi(
  overrides: Partial<Record<InvokeMethodName, () => Promise<Result<unknown>>>> = {},
) {
  const link = { up: true, mode: 'result' as 'result' | 'throw' | 'hang', state: STATE };
  const calls = new Map<string, number>();
  const api: Record<string, unknown> = {};
  for (const name of IPC_METHOD_NAMES) {
    if (isInvokeMethod(name)) {
      api[name] = () => {
        calls.set(name, (calls.get(name) ?? 0) + 1);
        const override = overrides[name];
        if (override !== undefined) return override();
        if (name !== 'getConnectionState')
          return Promise.resolve({ ok: true, data: { items: [], nextCursor: null } });
        if (link.up) return Promise.resolve({ ok: true, data: link.state });
        if (link.mode === 'throw') return Promise.reject(new Error('no handler'));
        if (link.mode === 'hang') return new Promise(() => undefined);
        return Promise.resolve({ ok: false, error: problem('INTERNAL_ERROR') });
      };
    } else {
      api[name] = () => () => undefined;
    }
  }
  return {
    api: api as unknown as EscritorioApi,
    link,
    calls,
    count: (m: string) => calls.get(m) ?? 0,
  };
}

function wrap(api: EscritorioApi) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <EscritorioProvider api={api}>{children}</EscritorioProvider>;
  };
}

/** Moves the fake clock and lets the promises of the heartbeat settle inside `act`. */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  delete (window as { escritorio?: unknown }).escritorio;
});

describe('useIpcLink', () => {
  it('connected -> reconnecting -> unavailable -> connected, with retries after 1, 2 and 4 s', async () => {
    const stub = linkApi();
    const { result } = renderHook(() => useIpcLink(), { wrapper: wrap(stub.api) });
    await advance(0);
    expect(result.current).toBe('connected');
    expect(stub.count('getConnectionState')).toBe(1);

    stub.link.up = false;
    await advance(BEAT_MS);
    expect(result.current).toBe('reconnecting');
    expect(stub.count('getConnectionState')).toBe(2);
    // retries: +1 s, +2 s, +4 s, then every 4 s
    await advance(1_000);
    expect(stub.count('getConnectionState')).toBe(3);
    await advance(2_000);
    expect(stub.count('getConnectionState')).toBe(4);
    await advance(4_000);
    expect(stub.count('getConnectionState')).toBe(5);
    expect(result.current).toBe('reconnecting');
    await advance(GIVE_UP_MS - 7_000);
    expect(result.current).toBe('unavailable');

    stub.link.up = true;
    await advance(4_000);
    expect(result.current).toBe('connected');
  });

  it('an exception or no answer in 5 s also mean the link is down', async () => {
    const stub = linkApi();
    const { result } = renderHook(() => useIpcLink(), { wrapper: wrap(stub.api) });
    await advance(0);
    stub.link.up = false;
    stub.link.mode = 'throw';
    await advance(BEAT_MS);
    expect(result.current).toBe('reconnecting');
    stub.link.up = true;
    await advance(1_000);
    expect(result.current).toBe('connected');
    stub.link.up = false;
    stub.link.mode = 'hang';
    await advance(BEAT_MS);
    expect(result.current).toBe('connected');
    await advance(BEAT_MS);
    expect(result.current).toBe('reconnecting');
  });

  it('one heartbeat per provider, however many components read the link', async () => {
    const stub = linkApi();
    function Reader({ id }: { id: string }) {
      return <p data-testid={id}>{useIpcLink()}</p>;
    }
    const { unmount } = render(
      <EscritorioProvider api={stub.api}>
        <Reader id="a" />
        <Reader id="b" />
        <Reader id="c" />
      </EscritorioProvider>,
    );
    await advance(0);
    await advance(BEAT_MS * 3);
    expect(stub.count('getConnectionState')).toBe(4);
    expect(screen.getByTestId('c')).toHaveTextContent('connected');
    unmount();
    // nobody listens any more: no beat
    await advance(BEAT_MS * 3);
    expect(stub.count('getConnectionState')).toBe(4);
  });

  it('beats only while the window is visible, and checks at once when it becomes visible', async () => {
    const stub = linkApi();
    renderHook(() => useIpcLink(), { wrapper: wrap(stub.api) });
    await advance(0);
    visibility = 'hidden';
    await advance(BEAT_MS * 4);
    expect(stub.count('getConnectionState')).toBe(1);
    visibility = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(stub.count('getConnectionState')).toBe(2);
  });

  it('HOST_UNAVAILABLE of another method is not a broken link', async () => {
    const stub = linkApi({
      listSessions: () => Promise.resolve({ ok: false, error: problem('HOST_UNAVAILABLE') }),
    });
    const { result } = renderHook(
      () => ({ link: useIpcLink(), sessions: useIpcQuery('listSessions', {}) }),
      { wrapper: wrap(stub.api) },
    );
    await advance(0);
    expect(result.current.sessions.status).toBe('error');
    await advance(BEAT_MS);
    expect(result.current.link).toBe('connected');
  });

  it('a preload build without a preload is unavailable at once, with no heartbeat', async () => {
    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_ADAPTER', 'preload');
    const api = createDefaultApi();
    const { result } = renderHook(() => ({ link: useIpcLink(), state: useConnectionState() }), {
      wrapper: wrap(api),
    });
    expect(result.current.link).toBe('unavailable');
    await advance(BEAT_MS * 2);
    // a beat would have answered HOST_UNAVAILABLE and gone through `reconnecting` first
    expect(result.current).toEqual({ link: 'unavailable', state: null });
  });

  it('when the link comes back, the reads on screen are refetched and the connection state is the new one', async () => {
    const stub = linkApi();
    const { result } = renderHook(
      () => ({
        link: useIpcLink(),
        state: useConnectionState(),
        sessions: useIpcQuery('listSessions', {}),
      }),
      { wrapper: wrap(stub.api) },
    );
    await advance(0);
    expect(result.current.state).toEqual(STATE);
    expect(stub.count('listSessions')).toBe(1);
    stub.link.up = false;
    await advance(BEAT_MS);
    expect(result.current.link).toBe('reconnecting');
    // a failed beat refetches nothing
    expect(stub.count('listSessions')).toBe(1);
    stub.link.state = { ...STATE, ingest: 'catching_up', pendingEvents: 12 };
    stub.link.up = true;
    await advance(1_000);
    expect(result.current.link).toBe('connected');
    expect(result.current.state).toEqual(stub.link.state);
    expect(stub.count('listSessions')).toBe(2);
  });
});
