// The data layer over the simulated preload (src/test/preload-sim.ts), whose fake main answers with the fixture adapter
// (O2-FE-02). Proves that the preload path of src/lib/ipc works end to end and that the fixtures honor the contract in
// both directions: every invoke method is called with a valid input and gives a valid output.
import {
  IPC_CONTRACT,
  IPC_METHOD_NAMES,
  resultSchema,
  type EscritorioApi,
  type InvokeMethodName,
  type IpcInput,
  type IpcOutput,
  type Result,
} from '@escritorio/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ManualClock } from '@/lib/fixtures/clock';
import { createTestApi, expectedOf, must } from '@/lib/fixtures/testing';
import type { FixtureApi } from '@/lib/fixtures/types';
import { createPreloadSim, type PreloadSim } from '@/test/preload-sim';

import { createDefaultApi } from './api';
import { isFixtureAdapter } from './adapter-kind';
import { EscritorioProvider } from './context';
import { BEAT_MS, GIVE_UP_MS } from './link-monitor';
import { registerNativeConfirmHandler } from './native-confirm';
import { NO_INPUT_METHODS, isInvokeMethod } from './no-input';
import { useConnectionState } from './use-connection-state';
import { useIpcLink } from './use-ipc-link';
import { useIpcPages } from './use-ipc-pages';
import { useIpcQuery } from './use-ipc-query';
import { useIpcSubscription } from './use-ipc-subscription';

const LANDING = must(expectedOf('landing-pequena').sessions[0]);
const WAITING = must(expectedOf('com-erro-e-correcao').sessions[0]);
const UNKNOWN = '018f0000-0000-7000-8000-000000000000';

interface Env {
  readonly fixture: FixtureApi;
  readonly clock: ManualClock;
  readonly sim: PreloadSim;
  readonly api: EscritorioApi;
}

const envs: Env[] = [];
let unregister: (() => void) | null = null;

beforeEach(() => {
  unregister = registerNativeConfirmHandler(() => Promise.resolve(true));
});
afterEach(() => {
  unregister?.();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  delete (window as { escritorio?: unknown }).escritorio;
  for (const env of envs.splice(0)) {
    env.sim.dispose();
    env.fixture.fixture.dispose();
  }
});

/** `window.escritorio` = the simulated preload over the fixture adapter (manual clock, every event already there). */
function setup(options: Parameters<typeof createTestApi>[0] = {}): Env {
  const { api: fixture, clock } = createTestApi({
    hostedStepDelayMs: 10,
    cardMinAgeMs: 0,
    ...options,
  });
  const sim = createPreloadSim(fixture);
  (window as { escritorio?: EscritorioApi }).escritorio = sim.api;
  const env = { fixture, clock, sim, api: createDefaultApi() };
  envs.push(env);
  return env;
}

async function data<T>(promise: Promise<Result<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(`unexpected problem ${result.error.code}`);
  return result.data;
}

type Pending = IpcOutput<'listPendingInteractions'>['items'][number];

/** Waits (on the fixture clock) for a pending interaction of a kind in a session. */
async function nextPending(env: Env, sessionId: string, kind: Pending['kind']): Promise<Pending> {
  for (let i = 0; i < 50; i += 1) {
    const items = (await data(env.api.listPendingInteractions({ sessionId }))).items;
    const found = items.find((p) => p.kind === kind);
    if (found !== undefined) return found;
    await env.clock.advance(20);
  }
  throw new Error(`no pending ${kind}`);
}

describe('the default API over the simulated preload', () => {
  it('createDefaultApi picks window.escritorio (under the secret tripwire in tests), which has exactly the keys of the contract and is frozen', async () => {
    const env = setup();
    // SR-116: in development and tests the preload is wrapped by the tripwire; in production it is returned as it is.
    expect(env.api).not.toBe(env.sim.api);
    const answered = await env.api.getSoundSettings();
    expect(answered).toEqual(await env.sim.api.getSoundSettings());
    expect(Object.keys(env.api).sort()).toEqual([...IPC_METHOD_NAMES].sort());
    expect(Object.isFrozen(env.api)).toBe(true);
    expect(isFixtureAdapter()).toBe(false);
  });

  it('calls every invoke method with a valid input and gets a valid output (the test fails for a method without a case)', async () => {
    const env = setup({ scenario: { hostedSession: 'running' } });
    const { api, clock } = env;
    await env.fixture.fixture.ready();
    const sessions = (await data(api.listSessions({}))).items;
    const hosted = must(sessions.find((s) => s.origin === 'hosted')).sessionId;
    const aurora = must(
      (await data(api.listProjects({}))).items.find((p) => p.name === 'Café Aurora'),
    ).projectId;
    const state: { messageId?: string; folderToken?: string } = {};

    // Ordered: some cases use what an earlier one produced.
    const CASES: { readonly [K in InvokeMethodName]: () => Promise<IpcInput<K> | undefined> } = {
      listProjects: () => Promise.resolve({ limit: 10 }),
      listSessions: () => Promise.resolve({ projectId: aurora }),
      getSessionTimeline: () => Promise.resolve({ sessionId: LANDING, limit: 50 }),
      getReplaySnapshots: () => Promise.resolve({ sessionId: LANDING }),
      getSession: () => Promise.resolve({ sessionId: LANDING }),
      getMetrics: () => Promise.resolve({ scope: 'session', sessionId: LANDING }),
      getMetricsV1: () => Promise.resolve({ scope: 'project', projectId: aurora }),
      getSessionBoard: () => Promise.resolve({ sessionId: LANDING }),
      getAgentReport: () => Promise.resolve({ sessionId: LANDING, agentId: null }),
      sendMessage: () => Promise.resolve({ sessionId: WAITING, agentId: null, text: 'Olá, time' }),
      getMessageStatus: () => Promise.resolve({ messageId: must(state.messageId) }),
      pauseAgent: () => Promise.resolve({ sessionId: WAITING, agentId: null }),
      resumeAgent: () => Promise.resolve({ sessionId: WAITING, agentId: null }),
      stopAgent: () => Promise.resolve({ sessionId: WAITING, agentId: null }),
      getControlState: () => Promise.resolve({ sessionId: WAITING }),
      pickProjectFolder: () => Promise.resolve(undefined),
      inspectProjectFolder: () => Promise.resolve({ folderToken: must(state.folderToken) }),
      createHostedSession: () =>
        Promise.resolve({
          folderToken: must(state.folderToken),
          access: 'claude-login',
          permissionMode: 'default',
          description: 'Uma landing para a loja',
          loadProjectSettings: false,
        }),
      setSessionPermissionMode: () => Promise.resolve({ sessionId: hosted, mode: 'plan' }),
      getHostedSessionInfo: () => Promise.resolve({ sessionId: hosted }),
      listPendingInteractions: () => Promise.resolve({ sessionId: hosted }),
      answerQuestion: async () => {
        const p = await nextPending(env, hosted, 'question');
        const answers: Record<string, string> = {};
        for (const q of p.questions ?? []) answers[q.question] = must(q.options[0]).label;
        return {
          sessionId: hosted,
          requestId: p.requestId,
          toolUseId: p.toolUseId,
          inputSha256: p.inputSha256,
          answers,
        };
      },
      answerPermission: async () => {
        const p = await nextPending(env, hosted, 'permission');
        return {
          sessionId: hosted,
          requestId: p.requestId,
          toolUseId: p.toolUseId,
          inputSha256: p.inputSha256,
          decision: 'allow_once',
        };
      },
      interruptSession: () => Promise.resolve({ sessionId: hosted }),
      stopSession: () => Promise.resolve({ sessionId: hosted }),
      resumeSession: () => Promise.resolve({ sessionId: hosted }),
      getHooksStatus: () => Promise.resolve(undefined),
      installHooks: () => Promise.resolve(undefined),
      uninstallHooks: () => Promise.resolve(undefined),
      getApiKeyStatus: () => Promise.resolve(undefined),
      setApiKey: () => Promise.resolve({ apiKey: 'sk-ant-fixture-0000000000000000' }),
      removeApiKey: () => Promise.resolve(undefined),
      getSoundSettings: () => Promise.resolve(undefined),
      setSoundSettings: () => Promise.resolve({ muted: true, volume: 0.4 }),
      deleteProject: () => Promise.resolve({ projectId: aurora }),
      getConnectionState: () => Promise.resolve(undefined),
      openExternal: () => Promise.resolve({ url: 'https://example.com/docs' }),
    };

    const invokes = IPC_METHOD_NAMES.filter(isInvokeMethod);
    expect(Object.keys(CASES).sort()).toEqual([...invokes].sort());

    const outcomes: string[] = [];
    for (const method of Object.keys(CASES) as InvokeMethodName[]) {
      const input = await (CASES[method] as () => Promise<unknown>)();
      const call = api[method] as (input?: unknown) => Promise<Result<unknown>>;
      const result = await (input === undefined ? call() : call(input));
      // a valid Result of the declared output, and a success: every case is built to succeed
      expect(resultSchema(IPC_CONTRACT[method].output).safeParse(result).success).toBe(true);
      if (!result.ok) throw new Error(`${method} answered ${result.error.code}`);
      outcomes.push(method);
      const out = result.data as Record<string, unknown>;
      if (method === 'sendMessage') state.messageId = out.messageId as string;
      if (method === 'pickProjectFolder') state.folderToken = out.folderToken as string;
      await clock.advance(5);
    }
    expect(outcomes).toHaveLength(invokes.length);
    // the methods without parameters reached the main without an argument
    for (const call of env.sim.calls.filter((c) => NO_INPUT_METHODS.has(c.method)))
      expect(call.args).toBe(0);
  });

  it('a business error arrives as a Result; the main validates the input strictly', async () => {
    const { api } = setup();
    expect(await api.getSession({ sessionId: UNKNOWN })).toMatchObject({
      ok: false,
      error: { code: 'SESSION_NOT_FOUND', status: 404 },
    });
    const extra = await api.listSessions({ limit: 10, extra: true } as never);
    expect(extra).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(await api.sendMessage({ sessionId: WAITING, agentId: null, text: '   ' })).toMatchObject(
      { ok: false, error: { code: 'VALIDATION_FAILED' } },
    );
  });

  it('an answer outside the contract, or a main that throws, becomes INTERNAL_ERROR', async () => {
    const env = setup();
    env.sim.tamper('getApiKeyStatus', () => ({ ok: true, data: { configured: 'yes' } }));
    expect(await env.api.getApiKeyStatus()).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL_ERROR' },
    });
    env.sim.tamper('getApiKeyStatus', () => ({ ok: true, data: { configured: true, key: 'x' } }));
    expect(await env.api.getApiKeyStatus()).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL_ERROR' },
    });
    env.sim.tamper('getApiKeyStatus', null);
    expect(await env.api.getApiKeyStatus()).toEqual({ ok: true, data: { configured: false } });
    env.sim.setMainUp(false);
    expect(await env.api.listProjects({})).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL_ERROR' },
    });
  });

  it('pushes: only valid payloads arrive, only the payload, a throwing listener does not break the channel, unsubscribe is idempotent', () => {
    const env = setup();
    const heard: unknown[][] = [];
    const off = env.api.onSessionsChanged((...args: unknown[]) => {
      heard.push(args);
    });
    env.api.onSessionsChanged(() => {
      throw new Error('a broken listener');
    });
    env.sim.push('onSessionsChanged', { sessionIds: [LANDING] });
    env.sim.push('onSessionsChanged', { sessionIds: [LANDING], extra: 1 });
    env.sim.push('onSessionsChanged', { sessionIds: 'nope' });
    env.sim.push('onSessionsChanged', { sessionIds: [WAITING] });
    expect(heard).toEqual([[{ sessionIds: [LANDING] }], [{ sessionIds: [WAITING] }]]);
    expect(env.sim.listenerCount('onSessionsChanged')).toBe(2);
    off();
    off();
    expect(env.sim.listenerCount('onSessionsChanged')).toBe(1);
    // and the fixture adapter's own pushes reach the page through the preload, validated
    const notes: unknown[] = [];
    env.api.onConnectionState((s) => notes.push(s));
    env.fixture.fixture.setConnection({ ingest: 'catching_up', pendingEvents: 7 });
    expect(notes).toEqual([expect.objectContaining({ ingest: 'catching_up', pendingEvents: 7 })]);
  });
});

describe('the hooks over the simulated preload', () => {
  function wrapper({ children }: { children: ReactNode }) {
    return <EscritorioProvider>{children}</EscritorioProvider>;
  }

  it('useIpcQuery, useIpcPages, useIpcSubscription, useConnectionState and useIpcLink work end to end', async () => {
    const env = setup();
    await env.fixture.fixture.ready();
    const pushed: string[][] = [];
    const { result } = renderHook(
      () => {
        useIpcSubscription('onSessionsChanged', (p) => {
          pushed.push(p.sessionIds);
        });
        return {
          sessions: useIpcQuery('listSessions', {}),
          timeline: useIpcPages('getSessionTimeline', { sessionId: LANDING }),
          state: useConnectionState(),
          link: useIpcLink(),
        };
      },
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.sessions.status).toBe('ready');
      expect(result.current.timeline.complete).toBe(true);
      expect(result.current.state).not.toBeNull();
    });
    expect(result.current.link).toBe('connected');
    expect(result.current.timeline.items).toHaveLength(expectedOf('landing-pequena').events);
    if (result.current.sessions.status === 'ready')
      expect(result.current.sessions.data.items.map((s) => s.sessionId)).toContain(LANDING);
    act(() => {
      env.sim.push('onSessionsChanged', { sessionIds: [WAITING] });
    });
    expect(pushed).toEqual([[WAITING]]);
  });

  it('the main falls and comes back: reconnecting -> unavailable -> connected, and the reads are refreshed', async () => {
    const env = setup();
    await env.fixture.fixture.ready();
    vi.useFakeTimers();
    const step = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    const { result } = renderHook(
      () => ({ link: useIpcLink(), projects: useIpcQuery('listProjects', {}) }),
      { wrapper },
    );
    await step(0);
    expect(result.current.link).toBe('connected');
    expect(result.current.projects.status).toBe('ready');
    const before = env.sim.calls.filter((c) => c.method === 'listProjects').length;

    env.sim.setMainUp(false);
    await step(BEAT_MS);
    expect(result.current.link).toBe('reconnecting');
    await step(GIVE_UP_MS + 1_000);
    expect(result.current.link).toBe('unavailable');

    env.sim.setMainUp(true);
    await step(4_000);
    expect(result.current.link).toBe('connected');
    expect(env.sim.calls.filter((c) => c.method === 'listProjects').length).toBeGreaterThan(before);
    expect(result.current.projects.status).toBe('ready');
  });
});
