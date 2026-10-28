import {
  isUuidV7,
  NormalizedEventSchema,
  ProblemSchema,
  uuidv7,
  type NormalizedEvent,
  type Problem,
  type Result,
} from '@escritorio/contracts';
import { describe, expect, it, vi } from 'vitest';

import { buildUtilityEnv } from './env.ts';
import {
  createSessionHostManager,
  SERVICE_NAME,
  type ManagerEvent,
  type SessionHostManager,
  type SessionHostManagerDeps,
} from './manager.ts';
import { parseStartInput, type StartInput } from './protocol.ts';
import {
  createFakeRuntime,
  createRecordingLogger,
  KEY_CANARY,
  sampleEvent,
  sampleInteraction,
  SAMPLE_CWD,
  SAMPLE_MESSAGE_ID,
  SAMPLE_REQUEST_ID,
  sessionEndEvent,
  validStartInput,
  waitFor,
  type FakeHostOptions,
} from './test-support.ts';

const PROCESS_ENV = {
  PATH: 'C:\\Windows\\System32',
  SystemRoot: 'C:\\Windows',
  USERPROFILE: 'C:\\Users\\igord',
  ANTHROPIC_API_KEY: 'sk-ant-api03-DO-AMBIENTE-0000000000000000000000000000',
  AWS_SECRET_ACCESS_KEY: 'aws-secreto-0000000000000000000000',
};
const WORKER = 'C:\\app\\dist\\session-host\\index.mjs';

function input(overrides: Record<string, unknown> = {}): StartInput {
  const parsed = parseStartInput(validStartInput(overrides));
  if (!parsed.ok) throw new Error(`bad test input: ${JSON.stringify(parsed.error)}`);
  return parsed.data;
}

interface Setup {
  readonly manager: SessionHostManager;
  readonly runtime: ReturnType<typeof createFakeRuntime>;
  readonly events: ManagerEvent[];
  readonly logs: ReturnType<typeof createRecordingLogger>['entries'];
  readonly getApiKey: ReturnType<typeof vi.fn<() => Promise<string | null>>>;
}

function setup(
  host: Partial<FakeHostOptions> = {},
  deps: Partial<SessionHostManagerDeps> = {},
): Setup {
  const runtime = createFakeRuntime(host);
  const { logger, entries } = createRecordingLogger();
  const getApiKey = vi.fn<() => Promise<string | null>>(() => Promise.resolve(null));
  const manager = createSessionHostManager({
    fork: runtime.fork,
    createChannel: runtime.createChannel,
    getApiKey,
    workerPath: WORKER,
    env: PROCESS_ENV,
    now: Date.now,
    uuid: uuidv7,
    logger,
    ackTimeoutMs: 250,
    exitGraceMs: 80,
    ...deps,
  });
  const events: ManagerEvent[] = [];
  manager.subscribe((e) => events.push(e));
  return { manager, runtime, events, logs: entries, getApiKey };
}

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`unexpected failure: ${result.error.code}`);
  return result.data;
}

function failure<T>(result: Result<T>): Problem {
  if (result.ok) throw new Error('unexpected success');
  return result.error;
}

async function startSession(
  s: Setup,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; sessionId: string }> {
  const started = unwrap(await s.manager.start(input(overrides)));
  await waitFor(() =>
    s.manager
      .list()
      .some((x) => x.hostedSessionId === started.hostedSessionId && x.sessionId !== null),
  );
  const info = s.manager.list().find((x) => x.hostedSessionId === started.hostedSessionId);
  return { id: started.hostedSessionId, sessionId: info?.sessionId ?? '' };
}

describe('start', () => {
  it('forks one utility process with an explicit allowlisted env, then sends start', async () => {
    const s = setup();
    const result = unwrap(await s.manager.start(input()));
    expect(result.hostedSessionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(result.claudeExecutablePath).toBe('C:\\fake\\claude.exe');

    expect(s.runtime.forkCalls).toHaveLength(1);
    const fork = s.runtime.forkCalls[0];
    expect(fork?.workerPath).toBe(WORKER);
    expect(fork?.serviceName).toBe(SERVICE_NAME);
    expect(fork?.env).toEqual(buildUtilityEnv(PROCESS_ENV));
    expect(JSON.stringify(fork?.env)).not.toContain('DO-AMBIENTE');
    expect(fork?.env).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');

    const sent = s.runtime.hosts()[0]?.received[0] as Record<string, unknown>;
    expect(sent).toMatchObject({
      v: 1,
      type: 'start',
      hostedSessionId: result.hostedSessionId,
      access: 'claude-login',
      permissionMode: 'default',
      projectSettings: { load: false },
    });
    expect(sent).not.toHaveProperty('apiKey');
    expect(s.getApiKey).not.toHaveBeenCalled();
  });

  it('exposes the Claude session id after started and addresses commands by either id', async () => {
    const s = setup();
    const { id, sessionId } = await startSession(s);
    expect(sessionId).toMatch(/^sess_/);
    expect(s.manager.list()).toEqual([
      expect.objectContaining({
        hostedSessionId: id,
        sessionId,
        state: 'running',
        access: 'claude-login',
      }),
    ]);
    const byClaudeId = await s.manager.send({ sessionId }, { text: 'oi' });
    expect(byClaudeId.ok).toBe(true);
    const byOurId = await s.manager.send({ hostedSessionId: id }, { text: 'oi' });
    expect(byOurId.ok).toBe(true);
  });

  it('api-key: fetches the key after the host is ready and sends it once, only in start', async () => {
    const s = setup({ readyDelayMs: 40 });
    const before: { received: number; at: number }[] = [];
    s.getApiKey.mockImplementation(() => {
      before.push({ received: s.runtime.hosts()[0]?.received.length ?? -1, at: Date.now() });
      return Promise.resolve(KEY_CANARY);
    });
    const t0 = Date.now();
    unwrap(await s.manager.start(input({ access: 'api-key' })));

    expect(s.getApiKey).toHaveBeenCalledTimes(1);
    expect(before[0]?.received).toBe(0);
    expect((before[0]?.at ?? 0) - t0).toBeGreaterThanOrEqual(30);
    const received = s.runtime.hosts()[0]?.received ?? [];
    const withKey = received.filter((m) => JSON.stringify(m).includes(KEY_CANARY));
    expect(withKey).toHaveLength(1);
    expect((withKey[0] as { type: string }).type).toBe('start');
  });

  it('api-key: never leaks the key to logs, events, results, problems or the fork env', async () => {
    const s = setup();
    s.getApiKey.mockResolvedValue(KEY_CANARY);
    const started = unwrap(await s.manager.start(input({ access: 'api-key' })));
    await waitFor(() => s.manager.list()[0]?.sessionId != null);
    await s.manager.send({ hostedSessionId: started.hostedSessionId }, { text: 'oi' });
    // Problems along many paths.
    const problems = [
      failure(await s.manager.send({ hostedSessionId: uuidv7() }, { text: 'x' })),
      failure(
        await s.manager.setPermissionMode(
          { hostedSessionId: started.hostedSessionId },
          { mode: 'auto' },
        ),
      ),
      failure(await s.manager.start(input({ cwd: 'C:\\', access: 'api-key' }))),
    ];
    // A host that echoes the key in an error detail is masked before it reaches the caller.
    s.runtime.options.startAck = 'error';
    s.runtime.options.startError = {
      ...ProblemSchema.parse({
        type: 'urn:escritorio:problem:internal-error',
        title: 'Erro interno',
        status: 500,
        code: 'INTERNAL_ERROR',
      }),
      detail: `falha com ${KEY_CANARY}`,
    };
    problems.push(failure(await s.manager.start(input({ access: 'api-key' }))));
    // A host that logs the key in a record.
    s.runtime.hosts()[0]?.send({
      v: 1,
      type: 'log',
      level: 'warn',
      event: 'host_trouble',
      fields: { code: `oops ${KEY_CANARY}` },
    });
    await waitFor(() => s.logs.some((l) => l.event === 'host_trouble'));
    await s.manager.stop({ hostedSessionId: started.hostedSessionId });

    const everything = JSON.stringify({
      logs: s.logs,
      events: s.events,
      problems,
      started,
      list: s.manager.list(),
      env: s.runtime.forkCalls.map((f) => f.env),
    });
    expect(everything).not.toContain('CANARIO');
    expect(everything).not.toContain(KEY_CANARY);
  });

  it('api-key without a configured key: API_KEY_NOT_CONFIGURED, the process is killed, nothing is published', async () => {
    const s = setup();
    const error = failure(await s.manager.start(input({ access: 'api-key' })));
    expect(error.code).toBe('API_KEY_NOT_CONFIGURED');
    expect(error.status).toBe(412);
    await waitFor(() => s.runtime.children[0]?.exited === true);
    expect(s.runtime.children[0]?.killCount).toBeGreaterThanOrEqual(1);
    expect(s.events).toHaveLength(0);
    expect(s.manager.list()).toHaveLength(0);
    expect(s.runtime.hosts()[0]?.received).toHaveLength(0);
  });

  it('api-key: a failing or malformed key lookup is API_KEY_NOT_CONFIGURED without the details', async () => {
    const s = setup();
    s.getApiKey.mockRejectedValueOnce(new Error(`decrypt failed for ${KEY_CANARY}`));
    const first = failure(await s.manager.start(input({ access: 'api-key' })));
    expect(first.code).toBe('API_KEY_NOT_CONFIGURED');
    s.getApiKey.mockResolvedValueOnce('curta');
    const second = failure(await s.manager.start(input({ access: 'api-key' })));
    expect(second.code).toBe('API_KEY_NOT_CONFIGURED');
    s.getApiKey.mockResolvedValueOnce('');
    expect(failure(await s.manager.start(input({ access: 'api-key' }))).code).toBe(
      'API_KEY_NOT_CONFIGURED',
    );
    expect(JSON.stringify([first, second, s.logs])).not.toContain('CANARIO');
  });

  it('refuses a forbidden folder before forking anything', async () => {
    const s = setup();
    for (const cwd of ['C:\\', 'C:\\Users\\igord', 'rel\\path', '\\\\srv\\share', 'C:\\Windows']) {
      expect(failure(await s.manager.start(input({ cwd }))).code).toBe('FOLDER_NOT_ALLOWED');
    }
    expect(s.runtime.forkCalls).toHaveLength(0);
  });

  it('fails with HOST_UNAVAILABLE when the host never becomes ready, and kills it', async () => {
    const s = setup({ neverReady: true }, { ackTimeoutMs: 60 });
    expect(failure(await s.manager.start(input())).code).toBe('HOST_UNAVAILABLE');
    await waitFor(() => s.runtime.children[0]?.exited === true);
    expect(s.manager.list()).toHaveLength(0);
  });

  it('fails with HOST_UNAVAILABLE on ack timeout of start, and kills the process', async () => {
    const s = setup({ startAck: 'silent' }, { ackTimeoutMs: 60 });
    expect(failure(await s.manager.start(input())).code).toBe('HOST_UNAVAILABLE');
    await waitFor(() => s.runtime.children[0]?.exited === true);
    expect(s.runtime.children[0]?.killCount).toBe(1);
    expect(s.manager.list()).toHaveLength(0);
    expect(s.events).toHaveLength(0);
  });

  it('passes the problem of a refused start through and drops what the host sent meanwhile', async () => {
    const s = setup({ startAck: 'error', startedBeforeAck: true });
    const error = failure(await s.manager.start(input()));
    expect(error.code).toBe('FOLDER_NOT_ALLOWED');
    expect(ProblemSchema.safeParse(error).success).toBe(true);
    expect(s.events).toHaveLength(0);
    expect(s.manager.list()).toHaveLength(0);
  });

  it('publishes what the host sent before the ack only after start succeeded, in order', async () => {
    const s = setup({ startedBeforeAck: true });
    const seenAtResolve: string[] = [];
    const result = await s.manager.start(input());
    seenAtResolve.push(...s.events.map((e) => e.message.type));
    expect(result.ok).toBe(true);
    expect(seenAtResolve).toEqual(['started']);
    expect(s.events[0]?.hostedSessionId).toBe(unwrap(result).hostedSessionId);
    expect(s.manager.list()[0]?.sessionId).toMatch(/^sess_/);
  });

  it('fails with HOST_UNAVAILABLE when the process dies before it is ready', async () => {
    const s = setup({ neverReady: true });
    const pending = s.manager.start(input());
    await waitFor(() => s.runtime.children.length === 1);
    s.runtime.children[0]?.exit(9);
    expect(failure(await pending).code).toBe('HOST_UNAVAILABLE');
  });

  it('fails with HOST_UNAVAILABLE when fork throws', async () => {
    const s = setup();
    const closed = vi.fn();
    const manager = createSessionHostManager({
      fork: () => {
        throw new Error(`cannot fork ${KEY_CANARY}`);
      },
      createChannel: () => {
        const channel = s.runtime.createChannel();
        return {
          port1: {
            postMessage: (m) => {
              channel.port1.postMessage(m);
            },
            on: (e, l) => {
              channel.port1.on(e, l);
            },
            close: () => {
              closed();
              channel.port1.close();
            },
          },
          port2: channel.port2,
        };
      },
      getApiKey: s.getApiKey,
      workerPath: WORKER,
      env: PROCESS_ENV,
      now: Date.now,
      uuid: uuidv7,
      logger: createRecordingLogger().logger,
    });
    const error = failure(await manager.start(input()));
    expect(error.code).toBe('HOST_UNAVAILABLE');
    expect(JSON.stringify(error)).not.toContain('CANARIO');
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('limits simultaneous sessions and frees the slot when one ends', async () => {
    const s = setup({}, { maxSessions: 2 });
    const a = await startSession(s);
    await startSession(s);
    const refused = failure(await s.manager.start(input()));
    expect(refused.code).toBe('CONFLICT');
    expect(s.runtime.forkCalls).toHaveLength(2);
    unwrap(await s.manager.stop({ hostedSessionId: a.id }));
    expect(unwrap(await s.manager.start(input())).hostedSessionId).toBeDefined();
  });

  it('does not exceed the limit when starts race', async () => {
    const s = setup({}, { maxSessions: 2 });
    const results = await Promise.all([1, 2, 3, 4].map(() => s.manager.start(input())));
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(results.flatMap((r) => (r.ok ? [] : [r.error.code]))).toEqual(['CONFLICT', 'CONFLICT']);
  });

  it('keeps sessions independent: one process each, ids distinct', async () => {
    const s = setup();
    const a = await startSession(s);
    const b = await startSession(s);
    expect(a.id).not.toBe(b.id);
    expect(s.runtime.children).toHaveLength(2);
    expect(s.runtime.hosts()[0]?.received).toHaveLength(1);
    s.runtime.children[0]?.exit(1);
    await waitFor(
      () => s.manager.list().find((x) => x.hostedSessionId === a.id)?.state === 'ended',
    );
    expect(s.manager.list().find((x) => x.hostedSessionId === b.id)?.state).toBe('running');
    expect((await s.manager.send({ hostedSessionId: b.id }, { text: 'ainda vivo' })).ok).toBe(true);
  });
});

describe('session commands', () => {
  it('correlates acks by cmdId, including concurrent commands', async () => {
    const s = setup();
    const { id } = await startSession(s);
    const ref = { hostedSessionId: id };
    const [send, interrupt, answer, permission] = await Promise.all([
      s.manager.send(ref, { text: 'a' }),
      s.manager.interrupt(ref, { cancelQueued: true }),
      s.manager.answerQuestion(ref, {
        requestId: SAMPLE_REQUEST_ID,
        toolUseId: 'toolu_01',
        inputSha256: 'a'.repeat(64),
        answers: { 'Prefere A ou B?': 'B' },
      }),
      s.manager.answerPermission(ref, {
        requestId: SAMPLE_REQUEST_ID,
        toolUseId: 'toolu_01',
        inputSha256: 'a'.repeat(64),
        decision: 'deny',
        message: 'não',
      }),
    ]);
    expect(unwrap(send).status).toBe('queued');
    expect(unwrap(send).messageId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(unwrap(interrupt)).toEqual({ interrupted: true, cancelledMessages: 1 });
    expect(unwrap(answer)).toEqual({ outcome: 'answered' });
    expect(unwrap(permission)).toEqual({ outcome: 'applied' });
    const types = (s.runtime.hosts()[0]?.received ?? []).map((m) => (m as { type: string }).type);
    expect(types).toEqual(['start', 'send', 'interrupt', 'answer_question', 'answer_permission']);
  });

  it('refuses allow_session without the main confirmation, locally', async () => {
    const s = setup();
    const { id } = await startSession(s);
    const error = failure(
      await s.manager.answerPermission(
        { hostedSessionId: id },
        {
          requestId: SAMPLE_REQUEST_ID,
          toolUseId: 'toolu_01',
          inputSha256: 'a'.repeat(64),
          decision: 'allow_session',
        },
      ),
    );
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(s.runtime.hosts()[0]?.received).toHaveLength(1);
  });

  it('set_permission_mode: elevation needs the confirmation; lowering does not; bypass never', async () => {
    const s = setup();
    const { id } = await startSession(s);
    const ref = { hostedSessionId: id };
    const received = (): number => s.runtime.hosts()[0]?.received.length ?? 0;

    expect(failure(await s.manager.setPermissionMode(ref, { mode: 'auto' })).code).toBe(
      'PERMISSION_MODE_NOT_ALLOWED',
    );
    expect(
      failure(
        await s.manager.setPermissionMode(ref, {
          mode: 'bypassPermissions' as unknown as 'auto',
          permissiveConfirmedByMain: true,
        }),
      ).code,
    ).toBe('PERMISSION_MODE_NOT_ALLOWED');
    expect(received()).toBe(1);

    expect(
      unwrap(
        await s.manager.setPermissionMode(ref, {
          mode: 'acceptEdits',
          permissiveConfirmedByMain: true,
        }),
      ),
    ).toEqual({ mode: 'acceptEdits' });
    expect(s.manager.list()[0]?.permissionMode).toBe('acceptEdits');
    // auto is more open than acceptEdits: elevation again.
    expect(failure(await s.manager.setPermissionMode(ref, { mode: 'auto' })).code).toBe(
      'PERMISSION_MODE_NOT_ALLOWED',
    );
    // Going back down is free.
    expect(unwrap(await s.manager.setPermissionMode(ref, { mode: 'default' }))).toEqual({
      mode: 'default',
    });
    // And default -> plan -> default is an elevation at the second step.
    unwrap(await s.manager.setPermissionMode(ref, { mode: 'plan' }));
    expect(failure(await s.manager.setPermissionMode(ref, { mode: 'default' })).code).toBe(
      'PERMISSION_MODE_NOT_ALLOWED',
    );
    expect(received()).toBe(4);
  });

  it('SESSION_NOT_FOUND for an unknown session, by either id', async () => {
    const s = setup();
    expect(failure(await s.manager.send({ hostedSessionId: uuidv7() }, { text: 'x' })).code).toBe(
      'SESSION_NOT_FOUND',
    );
    expect(
      failure(await s.manager.send({ sessionId: 'sess_inexistente1' }, { text: 'x' })).code,
    ).toBe('SESSION_NOT_FOUND');
    expect(failure(await s.manager.send({}, { text: 'x' })).code).toBe('SESSION_NOT_FOUND');
    expect(failure(await s.manager.stop({ hostedSessionId: uuidv7() })).code).toBe(
      'SESSION_NOT_FOUND',
    );
  });

  it('SESSION_NOT_ACTIVE for a session that has ended', async () => {
    const s = setup();
    const { id } = await startSession(s);
    unwrap(await s.manager.stop({ hostedSessionId: id }));
    const results: Result<unknown>[] = [
      await s.manager.send({ hostedSessionId: id }, { text: 'x' }),
      await s.manager.interrupt({ hostedSessionId: id }, {}),
      await s.manager.setPermissionMode({ hostedSessionId: id }, { mode: 'plan' }),
    ];
    for (const result of results) {
      expect(failure(result).code).toBe('SESSION_NOT_ACTIVE');
    }
    expect(failure(await s.manager.stop({ hostedSessionId: id })).code).toBe('SESSION_NOT_ACTIVE');
  });

  it('HOST_UNAVAILABLE when the host does not ack in time; a late ack is ignored', async () => {
    const s = setup({ ackCommands: false }, { ackTimeoutMs: 150 });
    const { id } = await startSession(s);
    const error = failure(await s.manager.send({ hostedSessionId: id }, { text: 'x' }));
    expect(error.code).toBe('HOST_UNAVAILABLE');
    expect(error.status).toBe(503);
    const sent = s.runtime.hosts()[0]?.received[1] as { cmdId: string };
    s.runtime.hosts()[0]?.send({ v: 1, type: 'ack', cmdId: sent.cmdId, ok: true, data: {} });
    await waitFor(() => s.logs.some((l) => l.event === 'ack_unexpected'));
    // The session is still usable.
    s.runtime.options.ackCommands = true;
    expect((await s.manager.send({ hostedSessionId: id }, { text: 'y' })).ok).toBe(true);
  });

  it('rejects an ack whose data does not match the command', async () => {
    const s = setup({ ackCommands: false });
    const { id } = await startSession(s);
    const pending = s.manager.interrupt({ hostedSessionId: id }, {});
    await waitFor(() => (s.runtime.hosts()[0]?.received.length ?? 0) === 2);
    const sent = s.runtime.hosts()[0]?.received[1] as { cmdId: string };
    s.runtime
      .hosts()[0]
      ?.send({ v: 1, type: 'ack', cmdId: sent.cmdId, ok: true, data: { wrong: 1 } });
    expect(failure(await pending).code).toBe('HOST_UNAVAILABLE');
  });

  it('passes the problem of a refused command through', async () => {
    const s = setup({ ackCommands: false });
    const { id } = await startSession(s);
    const pending = s.manager.answerQuestion(
      { hostedSessionId: id },
      {
        requestId: SAMPLE_REQUEST_ID,
        toolUseId: 'toolu_01',
        inputSha256: 'a'.repeat(64),
        answers: { q: 'a' },
      },
    );
    await waitFor(() => (s.runtime.hosts()[0]?.received.length ?? 0) === 2);
    const sent = s.runtime.hosts()[0]?.received[1] as { cmdId: string };
    s.runtime.hosts()[0]?.send({
      v: 1,
      type: 'ack',
      cmdId: sent.cmdId,
      ok: false,
      error: {
        type: 'urn:escritorio:problem:request-not-found',
        title: 'Pedido não encontrado',
        status: 404,
        code: 'REQUEST_NOT_FOUND',
      },
    });
    expect(failure(await pending).code).toBe('REQUEST_NOT_FOUND');
  });
});

describe('events from the host', () => {
  it('republishes events, interactions, statuses and message statuses with the hosted id', async () => {
    const s = setup();
    const { id, sessionId } = await startSession(s);
    const host = s.runtime.hosts()[0];
    host?.send({ v: 1, type: 'event', event: sampleEvent({ session_id: sessionId }) });
    host?.send({ v: 1, type: 'interaction', interaction: sampleInteraction({ sessionId }) });
    host?.send({ v: 1, type: 'status', state: 'waiting_user' });
    host?.send({
      v: 1,
      type: 'message_status',
      status: {
        messageId: SAMPLE_MESSAGE_ID,
        status: 'delivered',
        updatedAt: '2026-10-28T12:00:01.000Z',
      },
    });
    await waitFor(() => s.events.length >= 5);
    expect(s.events.map((e) => e.message.type)).toEqual([
      'started',
      'event',
      'interaction',
      'status',
      'message_status',
    ]);
    expect(s.events.every((e) => e.hostedSessionId === id)).toBe(true);
  });

  it('forwards host logs to the injected logger, sanitised', async () => {
    const s = setup();
    const { id } = await startSession(s);
    s.runtime.hosts()[0]?.send({
      v: 1,
      type: 'log',
      level: 'warn',
      event: 'custom_event',
      fields: { code: `x ${KEY_CANARY}`, count: 2 },
    });
    await waitFor(() => s.logs.some((l) => l.event === 'custom_event'));
    const entry = s.logs.find((l) => l.event === 'custom_event');
    expect(entry?.level).toBe('warn');
    expect(entry?.fields.hostedSessionId).toBe(id);
    expect(entry?.fields.count).toBe(2);
    expect(JSON.stringify(entry)).not.toContain('CANARIO');
  });

  it('ignores invalid messages from the host and logs them without their content', async () => {
    const s = setup();
    await startSession(s);
    const host = s.runtime.hosts()[0];
    host?.send({ v: 1, type: 'status', state: KEY_CANARY });
    host?.send({ v: 1, type: 'exec', cmd: KEY_CANARY });
    host?.send({ garbage: KEY_CANARY });
    await waitFor(() => s.logs.filter((l) => l.event === 'host_message_invalid').length === 3);
    expect(s.events.map((e) => e.message.type)).toEqual(['started']);
    expect(JSON.stringify(s.logs)).not.toContain('CANARIO');
  });

  it('keeps going when a subscriber throws, and stops delivering after unsubscribe', async () => {
    const s = setup();
    const second: ManagerEvent[] = [];
    s.manager.subscribe(() => {
      throw new Error('subscriber bug');
    });
    const off = s.manager.subscribe((e) => second.push(e));
    const { id } = await startSession(s);
    expect(second.map((e) => e.message.type)).toEqual(['started']);
    expect(s.logs.some((l) => l.event === 'listener_failed')).toBe(true);
    expect(s.events.map((e) => e.message.type)).toEqual(['started']);
    off();
    s.runtime.hosts()[0]?.send({ v: 1, type: 'status', state: 'idle' });
    await waitFor(() => s.events.length === 2);
    expect(second).toHaveLength(1);
    expect(unwrap(await s.manager.stop({ hostedSessionId: id }))).toEqual({ outcome: 'stopped' });
  });
});

describe('unexpected exit of the host process', () => {
  it('reports fatal + ended with a safe problem, closes pending cards and fails pending commands', async () => {
    const s = setup({ ackCommands: false });
    const { id, sessionId } = await startSession(s);
    s.runtime
      .hosts()[0]
      ?.send({ v: 1, type: 'interaction', interaction: sampleInteraction({ sessionId }) });
    await waitFor(() => s.events.some((e) => e.message.type === 'interaction'));
    const pendingSend = s.manager.send({ hostedSessionId: id }, { text: 'x' });
    await waitFor(() => (s.runtime.hosts()[0]?.received.length ?? 0) === 2);

    s.runtime.children[0]?.exit(3);

    expect(failure(await pendingSend).code).toBe('HOST_UNAVAILABLE');
    const tail = s.events.slice(2).map((e) => e.message);
    expect(tail.map((m) => m.type)).toEqual(['interaction_resolved', 'event', 'fatal', 'status']);
    expect(tail[0]).toMatchObject({
      resolved: { requestId: SAMPLE_REQUEST_ID, sessionId, outcome: 'session_closed' },
    });
    expect(tail[1]).toMatchObject({
      type: 'event',
      event: { kind: 'session_end', session_id: sessionId, payload: { reason: 'host_exited' } },
    });
    const fatal = tail[2] as { error: Problem };
    expect(fatal.error.code).toBe('HOST_UNAVAILABLE');
    expect(ProblemSchema.safeParse(fatal.error).success).toBe(true);
    expect(JSON.stringify(fatal)).not.toMatch(/\bat\b.*\(|[A-Za-z]:\\/);
    expect(tail[3]).toMatchObject({ type: 'status', state: 'ended' });
    expect(s.manager.list()[0]?.state).toBe('ended');
    expect(failure(await s.manager.send({ hostedSessionId: id }, { text: 'y' })).code).toBe(
      'SESSION_NOT_ACTIVE',
    );
  });

  it('is quiet when the exit follows the session_end and the status the host already reported', async () => {
    const s = setup();
    const { id, sessionId } = await startSession(s);
    s.runtime.hosts()[0]?.send({ v: 1, type: 'event', event: sessionEndEvent(sessionId, 'ended') });
    s.runtime.hosts()[0]?.send({ v: 1, type: 'status', state: 'ended' });
    await waitFor(() => s.events.some((e) => e.message.type === 'status'));
    s.runtime.children[0]?.exit(0);
    await waitFor(() => s.manager.list()[0]?.state === 'ended');
    expect(s.events.map((e) => e.message.type)).toEqual(['started', 'event', 'status']);
    expect(failure(await s.manager.stop({ hostedSessionId: id })).code).toBe('SESSION_NOT_ACTIVE');
  });

  it('kills a host that reports fatal but stays alive', async () => {
    const s = setup();
    await startSession(s);
    s.runtime.hosts()[0]?.send({
      v: 1,
      type: 'fatal',
      error: {
        type: 'urn:escritorio:problem:internal-error',
        title: 'Erro interno',
        status: 500,
        code: 'INTERNAL_ERROR',
      },
    });
    await waitFor(() => s.runtime.children[0]?.exited === true);
    expect(s.runtime.children[0]?.killCount).toBe(1);
    const types = s.events.map((e) => e.message.type);
    expect(types.filter((t) => t === 'fatal')).toHaveLength(1);
    expect(types.at(-1)).toBe('status');
  });
});

// ------------------------------------------------------------------- session_end fallback (P-7)

function sessionEnds(s: Setup): NormalizedEvent[] {
  return s.events.flatMap((e) =>
    e.message.type === 'event' && e.message.event.kind === 'session_end' ? [e.message.event] : [],
  );
}

describe('session_end fallback (O2-BE-03e.2, P-7)', () => {
  it('an abrupt exit without session_end publishes one host_exited session_end before fatal/status', async () => {
    const s = setup();
    const { id, sessionId } = await startSession(s);
    s.runtime.children[0]?.exit(9);
    await waitFor(() => s.manager.list()[0]?.state === 'ended');
    const ends = sessionEnds(s);
    expect(ends).toHaveLength(1);
    const end = ends[0];
    expect(NormalizedEventSchema.safeParse(end).success).toBe(true);
    expect(end).toMatchObject({
      source: 'sdk',
      kind: 'session_end',
      session_id: sessionId,
      project_dir: SAMPLE_CWD,
      payload: { reason: 'host_exited' },
    });
    expect(end?.agent_id).toBeUndefined();
    expect(isUuidV7(end?.event_id ?? '')).toBe(true);
    expect(Object.keys(end?.payload ?? {})).toEqual(['reason']);
    expect(s.events.map((e) => e.message.type)).toEqual(['started', 'event', 'fatal', 'status']);
    expect(s.events.every((e) => e.hostedSessionId === id)).toBe(true);
    expect(s.logs.some((l) => l.event === 'session_end_fallback')).toBe(true);
    // A late exit notification changes nothing.
    s.runtime.children[0]?.exit(1);
    expect(sessionEnds(s)).toHaveLength(1);
  });

  it('a session_end already sent by the host is not duplicated by the exit', async () => {
    const s = setup();
    const { sessionId } = await startSession(s);
    s.runtime.hosts()[0]?.send({ v: 1, type: 'event', event: sessionEndEvent(sessionId, 'ended') });
    await waitFor(() => sessionEnds(s).length === 1);
    s.runtime.children[0]?.exit(1);
    await waitFor(() => s.manager.list()[0]?.state === 'ended');
    expect(sessionEnds(s)).toHaveLength(1);
    expect(sessionEnds(s)[0]?.payload).toEqual({ reason: 'ended' });
    expect(s.logs.some((l) => l.event === 'session_end_fallback')).toBe(false);
  });

  it('a normal stop: the host session_end arrives once, the manager adds nothing', async () => {
    const s = setup({ exitDelayMs: 10 });
    const { id } = await startSession(s);
    unwrap(await s.manager.stop({ hostedSessionId: id }));
    expect(sessionEnds(s).map((e) => e.payload)).toEqual([{ reason: 'stopped' }]);
    expect(s.events.map((e) => e.message.type)).toEqual(['started', 'event', 'status']);
  });

  it('a host killed by the stop (never answers) gets the fallback once, before the stopped status', async () => {
    const s = setup({ stopBehavior: 'silent' }, { ackTimeoutMs: 150 });
    const { id } = await startSession(s, { stopGraceMs: 30 });
    unwrap(await s.manager.stop({ hostedSessionId: id }));
    expect(s.runtime.children[0]?.killCount).toBe(1);
    expect(sessionEnds(s).map((e) => e.payload)).toEqual([{ reason: 'host_exited' }]);
    expect(s.events.map((e) => e.message.type)).toEqual(['started', 'event', 'status']);
  });

  it('dispose killing hosts that do not stop: one fallback per session', async () => {
    const s = setup({ stopBehavior: 'silent' }, { disposeTimeoutMs: 100 });
    for (let i = 0; i < 2; i += 1) await startSession(s, { stopGraceMs: 5000 });
    await s.manager.dispose();
    const ends = sessionEnds(s);
    expect(ends).toHaveLength(2);
    expect(new Set(ends.map((e) => e.session_id)).size).toBe(2);
    expect(ends.every((e) => e.payload.reason === 'host_exited')).toBe(true);
  });

  it('no session id known (the host never reported started): no session_end', async () => {
    const s = setup({ emitStarted: false });
    const started = unwrap(await s.manager.start(input()));
    expect(started.sessionId).toBeNull();
    s.runtime.children[0]?.exit(1);
    await waitFor(() => s.manager.list()[0]?.state === 'ended');
    expect(sessionEnds(s)).toHaveLength(0);
    expect(s.events.map((e) => e.message.type)).toEqual(['fatal', 'status']);
  });
});

describe('stop (REC-11, SR-095/096)', () => {
  it('sends stop, waits for stopped and the exit, and does not need to kill', async () => {
    const s = setup({ exitDelayMs: 20 });
    const { id } = await startSession(s);
    expect(unwrap(await s.manager.stop({ hostedSessionId: id }))).toEqual({ outcome: 'stopped' });
    expect(s.runtime.children[0]?.exited).toBe(true);
    expect(s.runtime.children[0]?.killCount).toBe(0);
    const types = (s.runtime.hosts()[0]?.received ?? []).map((m) => (m as { type: string }).type);
    expect(types).toEqual(['start', 'stop']);
    const states = s.events.flatMap((e) => (e.message.type === 'status' ? [e.message.state] : []));
    expect(states).toEqual(['stopped']);
    expect(s.manager.list()[0]?.state).toBe('ended');
  });

  it('kills the process when it does not leave within exitGraceMs after stopped', async () => {
    const s = setup({ stopBehavior: 'hang' });
    const { id } = await startSession(s);
    const t0 = Date.now();
    expect(unwrap(await s.manager.stop({ hostedSessionId: id }))).toEqual({ outcome: 'stopped' });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(70);
    expect(s.runtime.children[0]?.killCount).toBe(1);
    expect(s.runtime.children[0]?.exited).toBe(true);
    expect(s.logs.some((l) => l.event === 'stop_kill')).toBe(true);
  });

  it('kills the process when the host never answers stop', async () => {
    const s = setup({ stopBehavior: 'silent' }, { ackTimeoutMs: 150 });
    const { id } = await startSession(s, { stopGraceMs: 30 });
    unwrap(await s.manager.stop({ hostedSessionId: id }));
    expect(s.runtime.children[0]?.killCount).toBe(1);
    expect(s.runtime.children[0]?.exited).toBe(true);
    const states = s.events.flatMap((e) => (e.message.type === 'status' ? [e.message.state] : []));
    expect(states).toEqual(['stopped']);
    expect(s.logs.some((l) => l.event === 'stop_timeout')).toBe(true);
  });

  it('is idempotent: concurrent stops share one command', async () => {
    const s = setup({ exitDelayMs: 30 });
    const { id } = await startSession(s);
    const [a, b] = await Promise.all([
      s.manager.stop({ hostedSessionId: id }),
      s.manager.stop({ sessionId: s.manager.list()[0]?.sessionId ?? '' }),
    ]);
    expect(a).toEqual(b);
    expect(a.ok).toBe(true);
    const stops = (s.runtime.hosts()[0]?.received ?? []).filter(
      (m) => (m as { type: string }).type === 'stop',
    );
    expect(stops).toHaveLength(1);
  });

  it('commands arriving while stopping are refused as not active', async () => {
    const s = setup({ exitDelayMs: 60 });
    const { id } = await startSession(s);
    const stopping = s.manager.stop({ hostedSessionId: id });
    expect(failure(await s.manager.send({ hostedSessionId: id }, { text: 'tarde' })).code).toBe(
      'SESSION_NOT_ACTIVE',
    );
    await stopping;
  });
});

describe('dispose (SR-095)', () => {
  it('stops every session in parallel and refuses new work', async () => {
    const s = setup({ exitDelayMs: 60 }, { exitGraceMs: 150 });
    for (let i = 0; i < 3; i += 1) await startSession(s);
    const t0 = Date.now();
    await s.manager.dispose();
    const elapsed = Date.now() - t0;
    // Three sequential stops would take at least 3 x 60 ms.
    expect(elapsed).toBeLessThan(170);
    expect(s.runtime.children.every((c) => c.exited)).toBe(true);
    expect(s.runtime.children.every((c) => c.killCount === 0)).toBe(true);
    const stops = s.runtime
      .hosts()
      .map((h) => h.received.filter((m) => (m as { type: string }).type === 'stop').length);
    expect(stops).toEqual([1, 1, 1]);
    expect(failure(await s.manager.start(input())).code).toBe('HOST_UNAVAILABLE');
  });

  it('kills what does not stop within the total time limit', async () => {
    const s = setup({ stopBehavior: 'silent' }, { disposeTimeoutMs: 100 });
    for (let i = 0; i < 2; i += 1) await startSession(s, { stopGraceMs: 5000 });
    const t0 = Date.now();
    await s.manager.dispose();
    expect(Date.now() - t0).toBeLessThan(1500);
    await waitFor(() => s.runtime.children.every((c) => c.exited));
    expect(s.runtime.children.every((c) => c.killCount >= 1)).toBe(true);
    expect(s.logs.some((l) => l.event === 'dispose_timeout')).toBe(true);
    expect(s.manager.list().every((x) => x.state === 'ended')).toBe(true);
  });

  it('is safe to call twice and with no sessions', async () => {
    const s = setup();
    await s.manager.dispose();
    await s.manager.dispose();
    const t = setup();
    await startSession(t);
    await Promise.all([t.manager.dispose(), t.manager.dispose()]);
    expect(t.runtime.children[0]?.exited).toBe(true);
  });

  it('delivers the final events to subscribers before it detaches them', async () => {
    const s = setup();
    await startSession(s);
    await s.manager.dispose();
    expect(s.events.map((e) => e.message.type)).toEqual(['started', 'event', 'status']);
  });

  it('does not leave a half-started session behind', async () => {
    const s = setup({ readyDelayMs: 100 });
    const starting = s.manager.start(input());
    await waitFor(() => s.runtime.children.length === 1);
    await s.manager.dispose();
    expect(failure(await starting).code).toBe('HOST_UNAVAILABLE');
    await waitFor(() => s.runtime.children[0]?.exited === true);
  });
});
