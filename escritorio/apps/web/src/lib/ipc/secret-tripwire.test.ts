// SEC-042 / SR-116: in development and tests, the data adapters raise an alarm when an unmasked secret reaches the renderer.
// The canaries below are the public documentation examples and synthetic strings, never real credentials.
import {
  IPC_METHOD_NAMES,
  type EscritorioApi,
  type Result,
  type SubscribeMethodName,
} from '@escritorio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { isInvokeMethod } from './no-input';
import { SecretTripwireError, armSecretTripwire, assertNoSecrets } from './secret-tripwire';
import { detectSecretRules } from './secret-detector';

const AWS_CANARY = 'AKIAIOSFODNN7EXAMPLE';
const GITHUB_CANARY = `ghp_${'a1B2c3D4e5F6g7H8i9J0'.repeat(2).slice(0, 36)}`;

type Listener = (payload: unknown) => void;

function stubApi(answers: Partial<Record<string, unknown>> = {}) {
  const listeners = new Map<string, Set<Listener>>();
  const api: Record<string, unknown> = {};
  for (const name of IPC_METHOD_NAMES) {
    api[name] = isInvokeMethod(name)
      ? () => Promise.resolve(answers[name] ?? { ok: true, data: {} })
      : (listener: Listener) => {
          const set = listeners.get(name) ?? new Set<Listener>();
          set.add(listener);
          listeners.set(name, set);
          return () => set.delete(listener);
        };
  }
  return {
    api: api as unknown as EscritorioApi,
    fire: (name: SubscribeMethodName, payload: unknown) => {
      for (const listener of [...(listeners.get(name) ?? [])]) listener(payload);
    },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('assertNoSecrets', () => {
  const detect = detectSecretRules;

  it('passes masked text, markers and ordinary content', () => {
    expect(() => {
      assertNoSecrets(
        {
          ok: true,
          data: {
            items: [
              { command: 'pnpm test', note: 'chave [REDACTED:aws_access_key] mascarada' },
              { n: 3, flag: true, nothing: null },
            ],
          },
        },
        'listSessions',
        detect,
      );
    }).not.toThrow();
  });

  it('throws with the rule and the path of the field, and never with the value', () => {
    const value = { ok: true, data: { items: [{ id: 1 }, { payload: { command: `export K=${AWS_CANARY}` } }] } };
    let caught: unknown;
    try {
      assertNoSecrets(value, 'getSessionTimeline', detect);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SecretTripwireError);
    const error = caught as SecretTripwireError;
    expect(error.path).toBe('getSessionTimeline.data.items[1].payload.command');
    expect(error.rules.length).toBeGreaterThan(0);
    expect(error.message).toContain('getSessionTimeline.data.items[1].payload.command');
    expect(error.message).not.toContain(AWS_CANARY);
    expect(JSON.stringify(error)).not.toContain(AWS_CANARY);
    expect(String(error.stack)).not.toContain(AWS_CANARY);
  });

  it('finds a secret that is an object key and does not copy the key into the path', () => {
    let caught: SecretTripwireError | undefined;
    try {
      assertNoSecrets({ data: { [GITHUB_CANARY]: 'x' } }, 'listProjects', detect);
    } catch (error) {
      caught = error as SecretTripwireError;
    }
    expect(caught?.path).toBe('listProjects.data.<chave>');
    expect(caught?.message).not.toContain(GITHUB_CANARY);
  });

  it('survives a very deep or very wide value', () => {
    let deep: unknown = 'texto';
    for (let i = 0; i < 5000; i += 1) deep = { next: deep };
    expect(() => {
      assertNoSecrets(deep, 'x', detect);
    }).not.toThrow();
    const wide = Array.from({ length: 50_000 }, (_, i) => `linha ${String(i)}`);
    expect(() => {
      assertNoSecrets(wide, 'x', detect);
    }).not.toThrow();
  });
});

describe('armSecretTripwire', () => {
  it('rejects an invoke whose answer has an unmasked secret, and lets a clean answer through', async () => {
    const clean = stubApi({ listProjects: { ok: true, data: { items: [] } } });
    const armed = armSecretTripwire(clean.api);
    expect(armed).not.toBe(clean.api);
    expect(await armed.listProjects({})).toEqual({ ok: true, data: { items: [] } });

    const leaking = stubApi({
      getSessionBoard: { ok: true, data: { text: `senha do banco: ${AWS_CANARY}` } },
    });
    const error = await armSecretTripwire(leaking.api)
      .getSessionBoard({ sessionId: 'x' })
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(SecretTripwireError);
    expect((error as SecretTripwireError).path).toBe('getSessionBoard.data.text');
    expect((error as SecretTripwireError).message).not.toContain(AWS_CANARY);
  });

  it('also inspects a Problem (the error answers are strings the main wrote)', async () => {
    const leaking = stubApi({
      getSession: { ok: false, error: { code: 'INTERNAL_ERROR', detail: `falhou com ${GITHUB_CANARY}` } },
    });
    const error = await armSecretTripwire(leaking.api)
      .getSession({ sessionId: 'x' })
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(SecretTripwireError);
  });

  it('does not deliver a push with a secret and raises the alarm; a clean push is delivered', () => {
    const raised: unknown[] = [];
    vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((callback) => {
      try {
        callback();
      } catch (error) {
        raised.push(error);
      }
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const stub = stubApi();
    const heard = vi.fn();
    armSecretTripwire(stub.api).onEvents(heard);

    stub.fire('onEvents', { events: [{ payload: { result: 'tudo certo' } }] });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(raised).toHaveLength(0);

    stub.fire('onEvents', { events: [{ payload: { result: `TOKEN=${GITHUB_CANARY}` } }] });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(raised).toHaveLength(1);
    const error = raised[0] as SecretTripwireError;
    expect(error).toBeInstanceOf(SecretTripwireError);
    expect(error.path).toBe('onEvents.events[0].payload.result');
    expect(log).toHaveBeenCalledWith(error.message);
    expect(error.message).not.toContain(GITHUB_CANARY);
  });

  it('unsubscribes through the wrapper', () => {
    const stub = stubApi();
    const heard = vi.fn();
    const off = armSecretTripwire(stub.api).onSessionsChanged(heard);
    stub.fire('onSessionsChanged', { sessionIds: ['abcdefgh-1'] });
    off();
    stub.fire('onSessionsChanged', { sessionIds: ['abcdefgh-2'] });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('is the identity in production unless the E2E asks for it, and can be turned off in development', () => {
    const { api } = stubApi();
    expect(armSecretTripwire(api)).not.toBe(api);

    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_TRIPWIRE', '0');
    expect(armSecretTripwire(api)).toBe(api);

    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_TRIPWIRE', '');
    vi.stubEnv('NODE_ENV', 'production');
    expect(armSecretTripwire(api)).toBe(api);

    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_TRIPWIRE', '1');
    expect(armSecretTripwire(api)).not.toBe(api);
  });

  it('keeps the contract: the wrapper has exactly the methods of the API', () => {
    const { api } = stubApi();
    expect(Object.keys(armSecretTripwire(api)).sort()).toEqual([...IPC_METHOD_NAMES].sort());
  });
});

describe('the fixtures are masked (SR-162, pipeline half)', () => {
  it('every answer of the fixture adapter passes the tripwire (the adapter is armed in tests)', async () => {
    const { createTestApi } = await import('@/lib/fixtures/testing');
    const { api } = createTestApi({});
    await api.fixture.ready();
    const results: Result<unknown>[] = [
      await api.listProjects({}),
      await api.listSessions({}),
      await api.getSoundSettings(),
    ];
    for (const result of results) expect(result.ok).toBe(true);
  });
});
