import { ProblemSchema, uuidv7, type Problem, type Result } from '@escritorio/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createSessionHostApi, type SessionHostApi } from './api.ts';
import { createSessionHostManager, type SessionHostManager } from './manager.ts';
import {
  createFakeRuntime,
  createRecordingLogger,
  KEY_CANARY,
  SAMPLE_REQUEST_ID,
  validStartInput,
  waitFor,
  type FakeRuntime,
} from './test-support.ts';

const SHA = 'a'.repeat(64);

interface Rig {
  readonly api: SessionHostApi;
  readonly manager: SessionHostManager;
  readonly runtime: FakeRuntime;
  readonly getApiKey: ReturnType<typeof vi.fn<() => Promise<string | null>>>;
}

function rig(): Rig {
  const runtime = createFakeRuntime();
  const getApiKey = vi.fn<() => Promise<string | null>>(() => Promise.resolve(KEY_CANARY));
  const manager = createSessionHostManager({
    fork: runtime.fork,
    createChannel: runtime.createChannel,
    getApiKey,
    workerPath: 'C:\\app\\dist\\session-host\\index.mjs',
    env: { PATH: 'C:\\Windows' },
    now: Date.now,
    uuid: uuidv7,
    logger: createRecordingLogger().logger,
    ackTimeoutMs: 250,
    exitGraceMs: 80,
  });
  return { api: createSessionHostApi(manager), manager, runtime, getApiKey };
}

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`unexpected failure: ${result.error.code}`);
  return result.data;
}

function failure<T>(result: Result<T>): Problem {
  if (result.ok) throw new Error('unexpected success');
  expect(ProblemSchema.safeParse(result.error).success).toBe(true);
  return result.error;
}

async function started(r: Rig): Promise<{ hostedSessionId: string; sessionId: string }> {
  const { hostedSessionId } = unwrap(await r.api.start(validStartInput() as never));
  await waitFor(() => r.manager.list()[0]?.sessionId != null);
  return { hostedSessionId, sessionId: r.manager.list()[0]?.sessionId ?? '' };
}

describe('SessionHostApi: happy paths', () => {
  it('start, send, interrupt, answerQuestion, answerPermission, setPermissionMode and stop', async () => {
    const r = rig();
    const { hostedSessionId, sessionId } = await started(r);

    expect(unwrap(await r.api.send({ hostedSessionId, text: 'olá' })).status).toBe('queued');
    expect(unwrap(await r.api.interrupt({ sessionId, cancelQueued: true }))).toEqual({
      interrupted: true,
      cancelledMessages: 1,
    });
    expect(
      unwrap(
        await r.api.answerQuestion({
          hostedSessionId,
          requestId: SAMPLE_REQUEST_ID,
          toolUseId: 'toolu_01',
          inputSha256: SHA,
          answers: { 'Prefere A ou B?': 'B' },
          annotations: { 'Prefere A ou B?': { notes: 'por causa do prazo' } },
        }),
      ),
    ).toEqual({ outcome: 'answered' });
    expect(
      unwrap(
        await r.api.answerPermission({
          hostedSessionId,
          requestId: SAMPLE_REQUEST_ID,
          toolUseId: 'toolu_01',
          inputSha256: SHA,
          decision: 'allow_session',
          sessionRuleConfirmedByMain: true,
        }),
      ),
    ).toEqual({ outcome: 'applied' });
    expect(unwrap(await r.api.setPermissionMode({ hostedSessionId, mode: 'plan' }))).toEqual({
      outcome: 'applied',
      mode: 'plan',
    });
    expect(unwrap(await r.api.stop({ hostedSessionId }))).toEqual({ outcome: 'stopped' });
  });

  it('start returns our id first and the Claude session id once known (null before)', async () => {
    const r = rig();
    const result = unwrap(await r.api.start(validStartInput() as never));
    expect(result.hostedSessionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(result.sessionId === null || result.sessionId.startsWith('sess_')).toBe(true);
  });

  it('api-key start fetches the key and the key never appears in a result', async () => {
    const r = rig();
    const result = await r.api.start(validStartInput({ access: 'api-key' }) as never);
    expect(result.ok).toBe(true);
    expect(r.getApiKey).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain('CANARIO');
  });
});

describe('SessionHostApi: input validation', () => {
  it('rejects extra fields and a key in start', async () => {
    const r = rig();
    for (const extra of [{ apiKey: KEY_CANARY }, { hostedSessionId: uuidv7() }, { unknown: 1 }]) {
      const error = failure(await r.api.start(validStartInput(extra) as never));
      expect(error.code).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(error)).not.toContain('CANARIO');
    }
    expect(r.runtime.forkCalls).toHaveLength(0);
  });

  it('refuses bypassPermissions and unconfirmed permissive modes in start before forking', async () => {
    const r = rig();
    expect(
      failure(await r.api.start(validStartInput({ permissionMode: 'bypassPermissions' }) as never))
        .code,
    ).toBe('PERMISSION_MODE_NOT_ALLOWED');
    expect(
      failure(await r.api.start(validStartInput({ permissionMode: 'acceptEdits' }) as never)).code,
    ).toBe('PERMISSION_MODE_NOT_ALLOWED');
    expect(
      failure(
        await r.api.start(
          validStartInput({ projectSettings: { load: true, settingsSha256: SHA } }) as never,
        ),
      ).code,
    ).toBe('VALIDATION_FAILED');
    expect(r.runtime.forkCalls).toHaveLength(0);
  });

  it('refuses bypassPermissions in setPermissionMode, confirmed or not', async () => {
    const r = rig();
    const { hostedSessionId } = await started(r);
    for (const permissiveConfirmedByMain of [undefined, true]) {
      const error = failure(
        await r.api.setPermissionMode({
          hostedSessionId,
          mode: 'bypassPermissions' as never,
          ...(permissiveConfirmedByMain === undefined ? {} : { permissiveConfirmedByMain }),
        }),
      );
      expect(error.code).toBe('PERMISSION_MODE_NOT_ALLOWED');
    }
    expect(failure(await r.api.setPermissionMode({ hostedSessionId, mode: 'auto' })).code).toBe(
      'PERMISSION_MODE_NOT_ALLOWED',
    );
    expect(
      unwrap(
        await r.api.setPermissionMode({
          hostedSessionId,
          mode: 'auto',
          permissiveConfirmedByMain: true,
        }),
      ).mode,
    ).toBe('auto');
  });

  it('requires exactly one of hostedSessionId / sessionId', async () => {
    const r = rig();
    const { hostedSessionId, sessionId } = await started(r);
    expect(failure(await r.api.send({ text: 'x' })).code).toBe('VALIDATION_FAILED');
    expect(failure(await r.api.send({ hostedSessionId, sessionId, text: 'x' })).code).toBe(
      'VALIDATION_FAILED',
    );
    expect(failure(await r.api.stop({})).code).toBe('VALIDATION_FAILED');
    expect(failure(await r.api.send({ hostedSessionId: 'nope', text: 'x' })).code).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('rejects unknown fields, wrong types and oversized content in every method', async () => {
    const r = rig();
    const { hostedSessionId } = await started(r);
    const base = {
      hostedSessionId,
      requestId: SAMPLE_REQUEST_ID,
      toolUseId: 'toolu_01',
      inputSha256: SHA,
    };
    const cases: Promise<Result<unknown>>[] = [
      r.api.send({ hostedSessionId, text: 'x', extra: 1 } as never),
      r.api.send({ hostedSessionId, text: '' }),
      r.api.send({ hostedSessionId, text: 'a'.repeat(8001) }),
      r.api.send({ hostedSessionId, text: 5 } as never),
      r.api.interrupt({ hostedSessionId, cancelQueued: 'yes' } as never),
      r.api.answerQuestion({ ...base, answers: {} }),
      r.api.answerQuestion({ ...base, answers: { q: 'a'.repeat(4097) } }),
      r.api.answerQuestion({ ...base, answers: { q: 'a' }, updatedInput: {} } as never),
      r.api.answerPermission({ ...base, decision: 'allow_forever' } as never),
      r.api.answerPermission({ ...base, decision: 'deny', updatedPermissions: [] } as never),
      r.api.answerPermission({ ...base, decision: 'allow_session' }),
      r.api.answerPermission({ ...base, inputSha256: 'short', decision: 'deny' }),
      r.api.stop({ hostedSessionId, force: true } as never),
    ];
    for (const result of await Promise.all(cases)) {
      expect(failure(result).code).toBe('VALIDATION_FAILED');
    }
  });

  it('errors never echo what was received', async () => {
    const r = rig();
    const results = await Promise.all([
      r.api.send({ hostedSessionId: KEY_CANARY, text: KEY_CANARY.repeat(500) }),
      r.api.answerQuestion({ [KEY_CANARY]: KEY_CANARY } as never),
      r.api.start({ [KEY_CANARY]: 1, cwd: KEY_CANARY } as never),
    ]);
    expect(JSON.stringify(results)).not.toContain('CANARIO');
  });
});

describe('SessionHostApi: error mapping', () => {
  it('SESSION_NOT_FOUND for an unknown session', async () => {
    const r = rig();
    const ghost = uuidv7();
    expect(failure(await r.api.send({ hostedSessionId: ghost, text: 'x' })).code).toBe(
      'SESSION_NOT_FOUND',
    );
    expect(failure(await r.api.stop({ hostedSessionId: ghost })).code).toBe('SESSION_NOT_FOUND');
    expect(failure(await r.api.interrupt({ sessionId: 'sess_desconhecida1' })).code).toBe(
      'SESSION_NOT_FOUND',
    );
  });

  it('SESSION_NOT_ACTIVE for a stopped session', async () => {
    const r = rig();
    const { hostedSessionId } = await started(r);
    unwrap(await r.api.stop({ hostedSessionId }));
    expect(failure(await r.api.send({ hostedSessionId, text: 'x' })).code).toBe(
      'SESSION_NOT_ACTIVE',
    );
    expect(failure(await r.api.stop({ hostedSessionId })).code).toBe('SESSION_NOT_ACTIVE');
  });

  it('HOST_UNAVAILABLE when the host process died', async () => {
    const r = rig();
    const { hostedSessionId } = await started(r);
    r.runtime.options.ackCommands = false;
    const pending = r.api.send({ hostedSessionId, text: 'x' });
    await waitFor(() => (r.runtime.hosts()[0]?.received.length ?? 0) === 2);
    r.runtime.children[0]?.exit(5);
    expect(failure(await pending).code).toBe('HOST_UNAVAILABLE');
  });

  it('HOST_UNAVAILABLE when the host never acks', async () => {
    const runtime = createFakeRuntime({ ackCommands: false });
    const manager = createSessionHostManager({
      fork: runtime.fork,
      createChannel: runtime.createChannel,
      getApiKey: () => Promise.resolve(null),
      workerPath: 'C:\\app\\w.mjs',
      env: {},
      now: Date.now,
      uuid: uuidv7,
      logger: createRecordingLogger().logger,
      ackTimeoutMs: 150,
      exitGraceMs: 50,
    });
    const api = createSessionHostApi(manager);
    const { hostedSessionId } = unwrap(await api.start(validStartInput() as never));
    expect(failure(await api.send({ hostedSessionId, text: 'x' })).code).toBe('HOST_UNAVAILABLE');
  });

  it('turns a throwing manager into INTERNAL_ERROR without leaking the message', async () => {
    const boom = (): never => {
      throw new Error(`falhou com ${KEY_CANARY}`);
    };
    const manager: SessionHostManager = {
      start: () => Promise.reject(new Error(`falhou com ${KEY_CANARY}`)),
      send: boom,
      interrupt: boom,
      answerQuestion: boom,
      answerPermission: boom,
      setPermissionMode: boom,
      pauseAgent: boom,
      resumeAgent: boom,
      stopAgent: boom,
      stop: () => Promise.reject(new Error('x')),
      list: () => [],
      subscribe: () => () => undefined,
      dispose: () => Promise.resolve(),
    };
    const api = createSessionHostApi(manager);
    const ghost = uuidv7();
    const results: Result<unknown>[] = await Promise.all([
      api.start(validStartInput() as never),
      api.send({ hostedSessionId: ghost, text: 'x' }),
      api.interrupt({ hostedSessionId: ghost }),
      api.stop({ hostedSessionId: ghost }),
    ]);
    for (const result of results) expect(failure(result).code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(results)).not.toContain('CANARIO');
  });

  it('never rejects, whatever it is given', async () => {
    const r = rig();
    const garbage = [undefined, null, 5, 'x', [], {}, { text: 'x' }];
    for (const input of garbage) {
      const calls: ((i: never) => Promise<Result<unknown>>)[] = [
        (i) => r.api.start(i),
        (i) => r.api.send(i),
        (i) => r.api.interrupt(i),
        (i) => r.api.answerQuestion(i),
        (i) => r.api.answerPermission(i),
        (i) => r.api.setPermissionMode(i),
        (i) => r.api.stop(i),
      ];
      for (const call of calls) {
        const result = await call(input as never);
        expect(result.ok).toBe(false);
      }
    }
  });
});
