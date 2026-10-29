import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import {
  isSafeProblemText,
  isUuidV7,
  NormalizedEventSchema,
  uuidv7,
  type NormalizedEvent,
  type Problem,
} from '@escritorio/contracts';
import { registerKnownSecret, unregisterKnownSecret } from '@escritorio/core/redact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSessionHostApi, type StartApiInput } from '../api.ts';
import { createSessionHostManager, type ManagerEvent } from '../manager.ts';
import { parseHostMessage, type AckMessage, type HostMessage } from '../protocol.ts';
import {
  createRecordingLogger,
  KEY_CANARY,
  validStartCommand,
  validStartInput,
  waitFor,
} from '../test-support.ts';
import { createSessionHostWorker, type SessionHostWorkerDeps } from './host.ts';
import { DENY_MESSAGES } from './interactions.ts';
import {
  assistantToolUse,
  createFakeSdk,
  createInProcessRuntime,
  createMemoryPort,
  FAKE_CWD,
  FAKE_ENV,
  FAKE_EXE,
  FAKE_SESSION_ID,
  flush,
  initMessage,
  resultMessage,
  type FakeQuery,
  type FakeQueryConfig,
  type MemoryPort,
} from './test-fakes.ts';

const CUSTOM_EXE = 'C:\\Tools\\claude\\claude.exe';
const TU = 'toolu_01AAAAAAAAAAAAAAAAAAAAAA';

interface Setup {
  readonly port: MemoryPort;
  readonly sdk: ReturnType<typeof createFakeSdk>;
  readonly exit: ReturnType<typeof vi.fn<(code: number) => void>>;
  readonly worker: ReturnType<typeof createSessionHostWorker>;
  readonly registered: string[];
}

function setup(
  sdkConfig: Partial<FakeQueryConfig> = {},
  deps: Partial<SessionHostWorkerDeps> = {},
): Setup {
  const port = createMemoryPort();
  const sdk = createFakeSdk(sdkConfig);
  const exit = vi.fn<(code: number) => void>();
  const registered: string[] = [];
  const worker = createSessionHostWorker({
    port,
    query: sdk.queryFn,
    now: Date.now,
    uuid: uuidv7,
    randomUUID,
    exit,
    sourceEnv: FAKE_ENV,
    resolveBundled: () => FAKE_EXE,
    executableExists: (file) => file === FAKE_EXE || file === CUSTOM_EXE,
    registerSecret: (value) => registered.push(value),
    controlTimeoutMs: 200,
    sessionIdWaitMs: 200,
    closeWaitMs: 50,
    ...deps,
  });
  return { port, sdk, exit, worker, registered };
}

function command(type: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { v: 1, type, cmdId: randomUUID(), ...fields };
}

function ackOf(port: MemoryPort, cmdId: unknown): AckMessage | undefined {
  return port.of('ack').find((a) => a.cmdId === cmdId);
}

async function waitAck(port: MemoryPort, cmdId: unknown): Promise<AckMessage> {
  await waitFor(() => ackOf(port, cmdId) !== undefined);
  const ack = ackOf(port, cmdId);
  if (ack === undefined) throw new Error('no ack');
  return ack;
}

function errorOf(ack: AckMessage): Problem {
  if (ack.ok || ack.error === undefined) throw new Error('expected a failed ack');
  return ack.error;
}

/** Starts a session and feeds `system/init`. */
async function started(
  sdkConfig: Partial<FakeQueryConfig> = {},
  startOverrides: Record<string, unknown> = {},
  initOverrides: Record<string, unknown> = {},
): Promise<Setup & { q: FakeQuery }> {
  const s = setup(sdkConfig);
  const start = validStartCommand({ cwd: FAKE_CWD, ...startOverrides });
  s.port.deliver(start);
  const ack = await waitAck(s.port, start.cmdId);
  expect(ack.ok).toBe(true);
  const q = s.sdk.last();
  q.emit(initMessage(initOverrides));
  await waitFor(() => s.port.of('started').length === 1);
  return { ...s, q };
}

function expectAllValid(port: MemoryPort): void {
  for (const message of port.sent) expect(parseHostMessage(message).ok).toBe(true);
}

afterEach(() => {
  unregisterKnownSecret(KEY_CANARY);
  vi.useRealTimers();
});

// ------------------------------------------------------------------------------------------- start

describe('start', () => {
  it('builds the SDK options with the fixed safety settings and acks the executable', async () => {
    const s = setup();
    const start = validStartCommand({ cwd: FAKE_CWD });
    s.port.deliver(start);
    const ack = await waitAck(s.port, start.cmdId);
    expect(ack).toEqual({
      v: 1,
      type: 'ack',
      cmdId: start.cmdId,
      ok: true,
      data: { claudeExecutablePath: FAKE_EXE, claudeExecutableSource: 'bundled' },
    });
    const q = s.sdk.last();
    const o = q.options;
    expect(o.settingSources).toEqual(['user']);
    expect(o.strictMcpConfig).toBe(true);
    expect(o.permissionMode).toBe('default');
    expect(o.toolConfig).toEqual({ askUserQuestion: { previewFormat: 'markdown' } });
    expect('allowDangerouslySkipPermissions' in o).toBe(false);
    expect(o.pathToClaudeCodeExecutable).toBe(FAKE_EXE);
    expect(o.cwd).toBe(FAKE_CWD);
    expect(typeof o.canUseTool).toBe('function');
    expect(o.abortController).toBeInstanceOf(AbortController);
    expect(o.env?.ANTHROPIC_API_KEY).toBeUndefined();
    expect(o.env?.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(o.env?.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe('1');
    await waitFor(() => q.pulled.length === 1);
    expect(q.pulled[0]?.message.content).toBe('Olá, vamos começar um projeto.');
    expect(s.port.of('status').map((m) => m.state)).toEqual(['active']);
    expect(s.worker.state).toBe('running');
    expectAllValid(s.port);
  });

  it('reports started once, after the first system/init', async () => {
    const s = await started({}, {}, {});
    s.q.emit(initMessage({ uuid: 'f1c3a5dd-8a45-4724-aa20-cc9ed9d05032' }));
    s.q.emit(resultMessage());
    await waitFor(() => s.port.of('event').some((e) => e.event.kind === 'stop'));
    expect(s.port.of('started')).toEqual([
      {
        v: 1,
        type: 'started',
        sessionId: FAKE_SESSION_ID,
        permissionMode: 'default',
        model: 'claude-haiku-5-5',
        apiKeySource: 'none',
        cliVersion: '2.1.310',
        capabilities: ['interrupt_receipt_v1', 'interrupt_cancel_queued_v1'],
      },
    ]);
    // session_start deduplicated across turns.
    expect(s.port.of('event').filter((e) => e.event.kind === 'session_start')).toHaveLength(1);
    expect(s.port.of('status').at(-1)?.state).toBe('idle');
  });

  it('forwards normalized, masked, schema-valid events with UUIDv7 ids and usage', async () => {
    const s = await started();
    s.q.emit(assistantToolUse({ name: 'Bash', input: { command: 'echo ok' } }));
    await waitFor(() => s.port.of('event').some((e) => e.event.kind === 'usage'));
    for (const { event } of s.port.of('event')) {
      expect(NormalizedEventSchema.safeParse(event).success).toBe(true);
      expect(event.source).toBe('sdk');
      expect(isUuidV7(event.event_id)).toBe(true);
    }
    expect(
      s.port.of('event').find((e) => e.event.kind === 'usage')?.event.usage?.output_tokens,
    ).toBe(16);
  });

  it('refuses bypassPermissions and unconfirmed permissive modes without starting the SDK', async () => {
    for (const [overrides, code] of [
      [{ permissionMode: 'bypassPermissions' }, 'PERMISSION_MODE_NOT_ALLOWED'],
      [{ permissionMode: 'acceptEdits' }, 'PERMISSION_MODE_NOT_ALLOWED'],
      [
        { permissionMode: 'bypassPermissions', permissiveConfirmedByMain: true },
        'PERMISSION_MODE_NOT_ALLOWED',
      ],
      [{ permissionMode: 'yolo' }, 'VALIDATION_FAILED'],
      [{ allowDangerouslySkipPermissions: true }, 'VALIDATION_FAILED'],
    ] as const) {
      const s = setup();
      const start = validStartCommand({ cwd: FAKE_CWD, ...overrides });
      s.port.deliver(start);
      expect(errorOf(await waitAck(s.port, start.cmdId)).code).toBe(code);
      expect(s.sdk.queries).toHaveLength(0);
      expect(s.worker.state).toBe('idle');
    }
  });

  it('refuses a forbidden folder and an executable inside the folder', async () => {
    const root = setup();
    const a = validStartCommand({ cwd: 'C:\\' });
    root.port.deliver(a);
    expect(errorOf(await waitAck(root.port, a.cmdId)).code).toBe('FOLDER_NOT_ALLOWED');

    const inside = setup({}, { executableExists: () => true });
    const b = validStartCommand({ cwd: FAKE_CWD, claudeExecutablePath: `${FAKE_CWD}\\claude.exe` });
    inside.port.deliver(b);
    expect(errorOf(await waitAck(inside.port, b.cmdId)).code).toBe('VALIDATION_FAILED');

    const script = setup({}, { executableExists: () => true });
    const c = validStartCommand({ cwd: FAKE_CWD, claudeExecutablePath: 'C:\\Tools\\cli.js' });
    script.port.deliver(c);
    expect(errorOf(await waitAck(script.port, c.cmdId)).code).toBe('VALIDATION_FAILED');
    expect([root, inside, script].every((s) => s.sdk.queries.length === 0)).toBe(true);
  });

  it('accepts a custom absolute executable outside the folder', async () => {
    const s = setup();
    const start = validStartCommand({ cwd: FAKE_CWD, claudeExecutablePath: CUSTOM_EXE });
    s.port.deliver(start);
    const ack = await waitAck(s.port, start.cmdId);
    expect(ack.data).toEqual({
      claudeExecutablePath: CUSTOM_EXE,
      claudeExecutableSource: 'custom',
    });
  });

  it('a second start is a CONFLICT; a failing query() is HOST_UNAVAILABLE without details', async () => {
    const s = await started();
    const again = validStartCommand({ cwd: FAKE_CWD, cmdId: randomUUID() });
    s.port.deliver(again);
    expect(errorOf(await waitAck(s.port, again.cmdId)).code).toBe('CONFLICT');

    const broken = setup({ throwOnQuery: true });
    const start = validStartCommand({ cwd: FAKE_CWD });
    broken.port.deliver(start);
    const error = errorOf(await waitAck(broken.port, start.cmdId));
    expect(error.code).toBe('HOST_UNAVAILABLE');
    expect(JSON.stringify(error)).not.toContain('secret');
    expect(broken.worker.state).toBe('idle');
  });

  it('options for tests: model, maxTurns, tools, persistSession, project settings', async () => {
    const s = setup();
    const start = validStartCommand({
      cwd: FAKE_CWD,
      model: 'haiku',
      maxTurns: 3,
      tools: ['AskUserQuestion', 'Write'],
      persistSession: false,
      projectSettings: { load: true, confirmedByMain: true, settingsSha256: 'c'.repeat(64) },
    });
    s.port.deliver(start);
    await waitAck(s.port, start.cmdId);
    const o = s.sdk.last().options;
    expect(o).toMatchObject({
      model: 'haiku',
      maxTurns: 3,
      tools: ['AskUserQuestion', 'Write'],
      persistSession: false,
      settingSources: ['user', 'project'],
      strictMcpConfig: false,
    });
  });
});

// ---------------------------------------------------------------------------------- commands

describe('commands', () => {
  it('everything but start/stop before start is SESSION_NOT_ACTIVE', async () => {
    const s = setup();
    for (const cmd of [
      command('send', { messageId: uuidv7(), text: 'oi' }),
      command('interrupt', {}),
      command('set_permission_mode', { mode: 'plan' }),
    ]) {
      s.port.deliver(cmd);
      expect(errorOf(await waitAck(s.port, cmd.cmdId)).code).toBe('SESSION_NOT_ACTIVE');
    }
  });

  it('invalid commands: ack with VALIDATION_FAILED when there is a cmdId, a log otherwise', async () => {
    const s = setup();
    const bad = command('send', { messageId: 'x', text: 'oi', extra: KEY_CANARY });
    s.port.deliver(bad);
    const error = errorOf(await waitAck(s.port, bad.cmdId));
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(error)).not.toContain(KEY_CANARY);
    s.port.deliver({ v: 1, type: 'nada' });
    s.port.deliver('texto');
    await flush();
    expect(s.port.of('log').filter((l) => l.event === 'command_invalid')).toHaveLength(2);
  });

  it('send: queued ack, then message_status queued -> delivered, with the messageId as SDK uuid', async () => {
    const s = await started();
    const messageId = uuidv7();
    const cmd = command('send', { messageId, text: 'Continue.' });
    s.port.deliver(cmd);
    expect((await waitAck(s.port, cmd.cmdId)).data).toEqual({ messageId, status: 'queued' });
    await waitFor(() => s.q.pulled.length === 2);
    expect(s.q.pulled[1]?.uuid).toBe(messageId);
    expect(s.port.of('message_status').map((m) => [m.status.messageId, m.status.status])).toEqual([
      [messageId, 'queued'],
      [messageId, 'delivered'],
    ]);
  });

  it('interrupt with cancelQueued uses the capability and reports what the CLI cancelled', async () => {
    const s = await started({
      receipt: (cancelQueued, pulled) => ({
        still_queued: [],
        cancelled: cancelQueued ? pulled.slice(1) : [],
      }),
    });
    const messageId = uuidv7();
    s.port.deliver(command('send', { messageId, text: 'Na fila.' }));
    await waitFor(() => s.q.pulled.length === 2);
    const cmd = command('interrupt', { cancelQueued: true });
    s.port.deliver(cmd);
    expect((await waitAck(s.port, cmd.cmdId)).data).toEqual({
      interrupted: true,
      cancelledMessages: 1,
    });
    expect(s.q.interruptCalls).toEqual([{ cancelQueued: true }]);
    expect(s.port.of('message_status').at(-1)?.status).toMatchObject({
      messageId,
      status: 'failed',
      reason: 'cancelled',
    });
  });

  it('without the capability it degrades to a plain interrupt and logs it (no content)', async () => {
    const s = await started({}, {}, { capabilities: ['interrupt_receipt_v1'] });
    const cmd = command('interrupt', { cancelQueued: true });
    s.port.deliver(cmd);
    expect((await waitAck(s.port, cmd.cmdId)).ok).toBe(true);
    expect(s.q.interruptCalls).toEqual([undefined]);
    expect(s.port.of('log').some((l) => l.event === 'interrupt_cancel_queued_unsupported')).toBe(
      true,
    );
  });

  it('a plain interrupt never asks to cancel the queue', async () => {
    const s = await started();
    const cmd = command('interrupt', {});
    s.port.deliver(cmd);
    await waitAck(s.port, cmd.cmdId);
    expect(s.q.interruptCalls).toEqual([undefined]);
  });

  it('an interrupt the CLI never answers is bounded (HOST_UNAVAILABLE)', async () => {
    const s = await started({ interrupt: 'hang' });
    const cmd = command('interrupt', {});
    s.port.deliver(cmd);
    expect(errorOf(await waitAck(s.port, cmd.cmdId)).code).toBe('HOST_UNAVAILABLE');
  });

  it('set_permission_mode repeats the elevation check against the CURRENT mode', async () => {
    // USO-10: `plan` is applied once before the first prompt (the CLI reports it in its init).
    const s = await started({}, { permissionMode: 'plan' }, { permissionMode: 'plan' });
    const up = command('set_permission_mode', { mode: 'default' }); // plan -> default: elevation
    s.port.deliver(up);
    expect(errorOf(await waitAck(s.port, up.cmdId)).code).toBe('PERMISSION_MODE_NOT_ALLOWED');
    expect(s.q.modeCalls).toEqual(['plan']);

    const confirmed = command('set_permission_mode', {
      mode: 'default',
      permissiveConfirmedByMain: true,
    });
    s.port.deliver(confirmed);
    expect((await waitAck(s.port, confirmed.cmdId)).data).toEqual({ mode: 'default' });

    const down = command('set_permission_mode', { mode: 'plan' });
    s.port.deliver(down);
    expect((await waitAck(s.port, down.cmdId)).data).toEqual({ mode: 'plan' });

    const permissive = command('set_permission_mode', { mode: 'acceptEdits' });
    s.port.deliver(permissive);
    expect(errorOf(await waitAck(s.port, permissive.cmdId)).code).toBe(
      'PERMISSION_MODE_NOT_ALLOWED',
    );

    const bypass = command('set_permission_mode', {
      mode: 'bypassPermissions',
      permissiveConfirmedByMain: true,
    });
    s.port.deliver(bypass);
    expect(errorOf(await waitAck(s.port, bypass.cmdId)).code).toBe('PERMISSION_MODE_NOT_ALLOWED');
    expect(s.q.modeCalls).toEqual(['plan', 'default', 'plan']);
  });

  it('a setPermissionMode the CLI rejects leaves the mode unchanged', async () => {
    const s = await started({ setPermissionMode: 'throw' });
    const cmd = command('set_permission_mode', { mode: 'plan' });
    s.port.deliver(cmd);
    expect(errorOf(await waitAck(s.port, cmd.cmdId)).code).toBe('HOST_UNAVAILABLE');
    // Still `default`: going up to `default` needs no confirmation.
    const again = command('set_permission_mode', { mode: 'default' });
    s.port.deliver(again);
    expect(errorOf(await waitAck(s.port, again.cmdId)).code).toBe('HOST_UNAVAILABLE');
  });
});

// ------------------------------------------------------------------------------ interactions

describe('interactions through the port', () => {
  it('permission card -> answer_permission -> the SDK gets the original input', async () => {
    const s = await started();
    const input = { file_path: `${FAKE_CWD}\\a.txt`, content: 'oi' };
    const asked = s.q.ask('Write', input);
    await waitFor(() => s.port.of('interaction').length === 1);
    const card = s.port.of('interaction')[0]?.interaction;
    if (card === undefined) throw new Error('no card');
    expect(s.port.of('status').at(-1)?.state).toBe('waiting_user');
    expect(s.port.of('event').some((e) => e.event.kind === 'permission_request')).toBe(true);
    const answer = command('answer_permission', {
      requestId: card.requestId,
      toolUseId: card.toolUseId,
      inputSha256: card.inputSha256,
      decision: 'allow_once',
    });
    s.port.deliver(answer);
    expect((await waitAck(s.port, answer.cmdId)).data).toEqual({ outcome: 'applied' });
    await expect(asked.result).resolves.toEqual({ behavior: 'allow', updatedInput: input });
    expect(s.port.of('interaction_resolved')[0]?.resolved.outcome).toBe('answered');
    expect(s.port.of('status').at(-1)?.state).toBe('active');
    const dup = command('answer_permission', {
      requestId: card.requestId,
      toolUseId: card.toolUseId,
      inputSha256: card.inputSha256,
      decision: 'allow_once',
    });
    s.port.deliver(dup);
    expect(errorOf(await waitAck(s.port, dup.cmdId)).code).toBe('REQUEST_ALREADY_ANSWERED');
  });

  it('allow_session without sessionRuleConfirmedByMain never reaches the broker', async () => {
    const s = await started();
    void s.q.ask('Bash', { command: 'npm test' }).result;
    await waitFor(() => s.port.of('interaction').length === 1);
    const card = s.port.of('interaction')[0]?.interaction;
    if (card === undefined) throw new Error('no card');
    const cmd = command('answer_permission', {
      requestId: card.requestId,
      toolUseId: card.toolUseId,
      inputSha256: card.inputSha256,
      decision: 'allow_session',
    });
    s.port.deliver(cmd);
    expect(errorOf(await waitAck(s.port, cmd.cmdId)).code).toBe('VALIDATION_FAILED');
    expect(s.port.of('interaction_resolved')).toHaveLength(0);
  });

  it('question card -> answer_question -> original questions + answers', async () => {
    const s = await started();
    const input = {
      questions: [
        {
          question: 'Prefere A ou B?',
          header: 'Escolha',
          multiSelect: false,
          options: [
            { label: 'A', description: 'Opção A' },
            { label: 'B', description: 'Opção B' },
          ],
        },
      ],
    };
    const asked = s.q.ask('AskUserQuestion', input);
    await waitFor(() => s.port.of('interaction').length === 1);
    const card = s.port.of('interaction')[0]?.interaction;
    if (card === undefined) throw new Error('no card');
    expect(card.kind).toBe('question');
    const cmd = command('answer_question', {
      requestId: card.requestId,
      toolUseId: card.toolUseId,
      inputSha256: card.inputSha256,
      answers: { 'Prefere A ou B?': 'B' },
    });
    s.port.deliver(cmd);
    expect((await waitAck(s.port, cmd.cmdId)).data).toEqual({ outcome: 'answered' });
    await expect(asked.result).resolves.toEqual({
      behavior: 'allow',
      updatedInput: { ...input, answers: { 'Prefere A ou B?': 'B' } },
    });
  });

  it('a card times out with interactionTimeoutMs (deny + expired)', async () => {
    const s = await started({}, { interactionTimeoutMs: 30 });
    const asked = s.q.ask('Bash', { command: 'ls' });
    await expect(asked.result).resolves.toEqual({
      behavior: 'deny',
      message: DENY_MESSAGES.expired,
    });
    expect(s.port.of('interaction_resolved')[0]?.resolved.outcome).toBe('expired');
  });

  it('a canUseTool before system/init waits for the session id', async () => {
    const s = setup();
    const start = validStartCommand({ cwd: FAKE_CWD });
    s.port.deliver(start);
    await waitAck(s.port, start.cmdId);
    const q = s.sdk.last();
    const asked = q.ask('Bash', { command: 'ls' });
    await flush();
    expect(s.port.of('interaction')).toHaveLength(0);
    q.emit(initMessage());
    await waitFor(() => s.port.of('interaction').length === 1);
    expect(s.port.of('interaction')[0]?.interaction.sessionId).toBe(FAKE_SESSION_ID);
    void asked.result;
  });
});

// ---------------------------------------------------------------------------------------- stop

describe('stop', () => {
  it('acks stopping, denies pending cards, drops the queue, interrupts, and reports stopped only after the iterator ended', async () => {
    const s = await started();
    const asked = s.q.ask('Bash', { command: 'ls' }, { toolUseID: TU });
    await waitFor(() => s.port.of('interaction').length === 1);
    let iteratorDoneAtStopped: boolean | undefined;
    const post = s.port.postMessage.bind(s.port);
    s.port.postMessage = (message) => {
      const m = message as HostMessage;
      if (m.type === 'status' && m.state === 'stopped') iteratorDoneAtStopped = s.q.finished;
      post(message);
    };
    const stop = command('stop');
    s.port.deliver(stop);
    // The ack is immediate.
    expect(ackOf(s.port, stop.cmdId)?.data).toEqual({ outcome: 'stopping' });
    await expect(asked.result).resolves.toEqual({
      behavior: 'deny',
      message: DENY_MESSAGES.sessionClosed,
    });
    expect(s.port.of('interaction_resolved')[0]?.resolved.outcome).toBe('session_closed');
    await expect(s.worker.finished).resolves.toBe(0);
    expect(s.q.interruptCalls).toEqual([{ cancelQueued: true }]);
    expect(s.q.inputEnded).toBe(true);
    expect(s.q.closeCalls).toBeGreaterThanOrEqual(1);
    expect(iteratorDoneAtStopped).toBe(true);
    const states = s.port.of('status').map((m) => m.state);
    expect(states.slice(-2)).toEqual(['stopping', 'stopped']);
    expect(s.port.sent.at(-1)).toEqual({ v: 1, type: 'exited', code: 0 });
    expect(s.exit).toHaveBeenCalledWith(0);
    expect(s.worker.state).toBe('stopped');
    expectAllValid(s.port);
  });

  it('a stuck SDK (ignores interrupt end and close) is forced: ended + Problem, never stopped', async () => {
    const s = await started({ endOnInputEnd: false, endOnClose: false }, { stopGraceMs: 60 });
    s.port.deliver(command('stop'));
    await expect(s.worker.finished).resolves.toBe(0);
    const states = s.port.of('status');
    expect(states.map((m) => m.state)).not.toContain('stopped');
    expect(states.at(-1)?.state).toBe('ended');
    expect(states.at(-1)?.error?.code).toBe('HOST_UNAVAILABLE');
    expect(s.q.closeCalls).toBeGreaterThanOrEqual(1);
    expect(s.q.options.abortController?.signal.aborted).toBe(true);
    expect(s.exit).toHaveBeenCalledWith(0);
  });

  it('an interrupt that never answers does not block the stop', async () => {
    const s = await started({ interrupt: 'hang' }, { stopGraceMs: 300 });
    s.port.deliver(command('stop'));
    await expect(s.worker.finished).resolves.toBe(0);
    expect(s.port.of('status').at(-1)?.state).toBe('stopped');
  });

  it('stop is idempotent; commands after stop are refused', async () => {
    const s = await started({ endOnInputEnd: false }, { stopGraceMs: 200 });
    const first = command('stop');
    const second = command('stop');
    s.port.deliver(first);
    s.port.deliver(second);
    expect(ackOf(s.port, second.cmdId)?.data).toEqual({ outcome: 'stopping' });
    const send = command('send', { messageId: uuidv7(), text: 'tarde' });
    s.port.deliver(send);
    expect(errorOf(await waitAck(s.port, send.cmdId)).code).toBe('SESSION_NOT_ACTIVE');
    await s.worker.finished;
  });

  it('stop before start ends the host at once', async () => {
    const s = setup();
    const stop = command('stop');
    s.port.deliver(stop);
    expect((await waitAck(s.port, stop.cmdId)).data).toEqual({ outcome: 'stopped' });
    await expect(s.worker.finished).resolves.toBe(0);
    expect(s.port.of('status').map((m) => m.state)).toEqual(['stopped']);
  });

  it('leaves no timer behind', async () => {
    const timers: unknown[] = [];
    const realSetTimeout = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      const timer = realSetTimeout(fn, ms, ...args);
      timers.push(timer);
      return timer;
    }) as unknown as typeof setTimeout);
    try {
      const s = await started({}, { interactionTimeoutMs: 600_000 });
      void s.q.ask('Bash', { command: 'ls' }).result;
      await waitFor(() => s.port.of('interaction').length === 1);
      s.port.deliver(command('stop'));
      await s.worker.finished;
      await flush();
    } finally {
      spy.mockRestore();
    }
    // A Node timer that fired or was cleared is destroyed; nothing may keep the process alive.
    const alive = timers.filter((t) => (t as { _destroyed?: boolean })._destroyed !== true);
    expect(timers.length).toBeGreaterThan(0);
    expect(alive).toHaveLength(0);
  });
});

// ------------------------------------------------------------------------- unexpected ends

describe('unexpected end of the SDK', () => {
  it('an SDK error -> fatal + status ended with a Problem without details, pending denied, exit 1', async () => {
    const s = await started();
    const asked = s.q.ask('Bash', { command: 'ls' });
    await waitFor(() => s.port.of('interaction').length === 1);
    s.q.fail(new Error(`Claude Code process exited: ${KEY_CANARY} at C:\\Users\\tester\\x.js`));
    await expect(s.worker.finished).resolves.toBe(1);
    await expect(asked.result).resolves.toMatchObject({ behavior: 'deny' });
    const fatal = s.port.of('fatal')[0]?.error;
    expect(fatal?.code).toBe('HOST_UNAVAILABLE');
    expect(isSafeProblemText(JSON.stringify(fatal))).toBe(true);
    expect(JSON.stringify(s.port.sent)).not.toContain(KEY_CANARY);
    expect(s.port.of('status').at(-1)).toMatchObject({
      state: 'ended',
      error: { code: 'HOST_UNAVAILABLE' },
    });
    expect(s.port.of('interaction_resolved')[0]?.resolved.outcome).toBe('session_closed');
    expect(s.exit).toHaveBeenCalledWith(1);
  });

  it('a clean end of the iterator -> status ended, exit 0', async () => {
    const s = await started();
    s.q.end();
    await expect(s.worker.finished).resolves.toBe(0);
    expect(s.port.of('fatal')).toHaveLength(0);
    expect(s.port.of('status').at(-1)?.state).toBe('ended');
  });

  it('crash() reports fatal INTERNAL_ERROR and closes the SDK', async () => {
    const s = await started();
    s.worker.crash();
    await expect(s.worker.finished).resolves.toBe(1);
    expect(s.port.of('fatal')[0]?.error.code).toBe('INTERNAL_ERROR');
    expect(s.q.closeCalls).toBe(1);
  });
});

// ------------------------------------------------------------------- session_end (P-7)

/** The `session_end` events the host sent. */
function sessionEnds(port: MemoryPort): NormalizedEvent[] {
  return port.of('event').flatMap((m) => (m.event.kind === 'session_end' ? [m.event] : []));
}

/** Index in `port.sent` of the first message matching `match`. */
function indexOf(port: MemoryPort, match: (m: HostMessage) => boolean): number {
  return port.sent.findIndex(match);
}

/** Exactly one `session_end` with `reason`, before the terminal `status` (`terminal`) and before `exited`. */
function expectOneEndBeforeTerminal(
  port: MemoryPort,
  reason: string,
  terminal: 'stopped' | 'ended',
): void {
  const ends = sessionEnds(port);
  expect(ends).toHaveLength(1);
  expect(ends[0]).toMatchObject({
    source: 'sdk',
    kind: 'session_end',
    session_id: FAKE_SESSION_ID,
    project_dir: FAKE_CWD,
    payload: { reason },
  });
  expect(ends[0]?.agent_id).toBeUndefined();
  expect(Object.keys(ends[0]?.payload ?? {})).toEqual(['reason']);
  expect(NormalizedEventSchema.safeParse(ends[0]).success).toBe(true);
  const end = indexOf(port, (m) => m.type === 'event' && m.event.kind === 'session_end');
  const status = indexOf(port, (m) => m.type === 'status' && m.state === terminal);
  const exited = indexOf(port, (m) => m.type === 'exited');
  expect(end).toBeGreaterThanOrEqual(0);
  expect(status).toBeGreaterThan(end);
  expect(exited).toBeGreaterThan(status);
  const fatal = indexOf(port, (m) => m.type === 'fatal');
  if (fatal >= 0) expect(fatal).toBeGreaterThan(end);
}

describe('session_end (O2-BE-03e.2, P-7)', () => {
  it('a normal stop emits exactly one session_end (stopped) before status stopped and exited', async () => {
    const s = await started();
    s.port.deliver(command('stop'));
    await expect(s.worker.finished).resolves.toBe(0);
    expectOneEndBeforeTerminal(s.port, 'stopped', 'stopped');
    expectAllValid(s.port);
  });

  it('a forced stop emits exactly one session_end (forced) before status ended and exited', async () => {
    const s = await started({ endOnInputEnd: false, endOnClose: false }, { stopGraceMs: 60 });
    s.port.deliver(command('stop'));
    await expect(s.worker.finished).resolves.toBe(0);
    expectOneEndBeforeTerminal(s.port, 'forced', 'ended');
  });

  it('a clean end of the iterator emits exactly one session_end (ended)', async () => {
    const s = await started();
    s.q.end();
    await expect(s.worker.finished).resolves.toBe(0);
    expectOneEndBeforeTerminal(s.port, 'ended', 'ended');
  });

  it('an SDK error emits exactly one session_end (ended) before fatal, status ended and exited', async () => {
    const s = await started();
    s.q.fail(new Error(`boom ${KEY_CANARY}`));
    await expect(s.worker.finished).resolves.toBe(1);
    expectOneEndBeforeTerminal(s.port, 'ended', 'ended');
    expect(JSON.stringify(sessionEnds(s.port))).not.toContain(KEY_CANARY);
  });

  it('crash() emits exactly one session_end (ended) before fatal and exited', async () => {
    const s = await started();
    s.worker.crash();
    s.worker.crash();
    await expect(s.worker.finished).resolves.toBe(1);
    expectOneEndBeforeTerminal(s.port, 'ended', 'ended');
  });

  it('stop twice (and the iterator ending meanwhile) does not duplicate it', async () => {
    const s = await started({ endOnInputEnd: false }, { stopGraceMs: 200 });
    s.port.deliver(command('stop'));
    s.port.deliver(command('stop'));
    s.q.end();
    await s.worker.finished;
    s.port.deliver(command('stop'));
    await flush();
    expect(sessionEnds(s.port)).toHaveLength(1);
    expect(sessionEnds(s.port)[0]?.payload).toEqual({ reason: 'stopped' });
  });

  it('stop in idle (never started) emits no session_end', async () => {
    const s = setup();
    s.port.deliver(command('stop'));
    await s.worker.finished;
    expect(s.port.of('event')).toHaveLength(0);
  });

  it('a session that ends before system/init (id unknown) emits no session_end', async () => {
    const s = setup();
    const start = validStartCommand({ cwd: FAKE_CWD });
    s.port.deliver(start);
    await waitAck(s.port, start.cmdId);
    s.sdk.last().end();
    await s.worker.finished;
    expect(sessionEnds(s.port)).toHaveLength(0);
    expect(s.port.of('status').at(-1)?.state).toBe('ended');
  });
});

// --------------------------------------------------------------------------------- API key

describe('API key (canary)', () => {
  it('goes only to options.env; no message or log ever carries it, even when the SDK echoes it', async () => {
    const s = setup({}, { registerSecret: registerKnownSecret });
    const start = validStartCommand({ cwd: FAKE_CWD, access: 'api-key', apiKey: KEY_CANARY });
    s.port.deliver(start);
    expect((await waitAck(s.port, start.cmdId)).ok).toBe(true);
    const q = s.sdk.last();
    expect(q.options.env?.ANTHROPIC_API_KEY).toBe(KEY_CANARY);
    // The SDK echoes the key everywhere it can.
    q.emit(initMessage({ apiKeySource: 'ANTHROPIC_API_KEY' }));
    await waitFor(() => s.port.of('started').length === 1);
    q.emit(
      assistantToolUse({
        name: 'Bash',
        input: { command: `echo ${KEY_CANARY}` },
        text: `chave=${KEY_CANARY}`,
      }),
    );
    q.options.stderr?.(`ANTHROPIC_API_KEY=${KEY_CANARY}\n`);
    const asked = q.ask('Bash', {
      command: `curl -H "x-api-key: ${KEY_CANARY}" https://api.example.com`,
    });
    await waitFor(() => s.port.of('interaction').length === 1);
    const bad = command('send', { messageId: uuidv7(), text: KEY_CANARY, extra: KEY_CANARY });
    s.port.deliver(bad);
    await waitAck(s.port, bad.cmdId);
    q.fail(new Error(`401 invalid x-api-key ${KEY_CANARY}`));
    await s.worker.finished;
    await expect(asked.result).resolves.toMatchObject({ behavior: 'deny' });

    const everything = JSON.stringify(s.port.sent);
    const encodings = [
      KEY_CANARY,
      Buffer.from(KEY_CANARY).toString('base64'),
      Buffer.from(KEY_CANARY).toString('base64url'),
      JSON.stringify(KEY_CANARY).slice(1, -1),
      encodeURIComponent(KEY_CANARY),
    ];
    for (const encoded of encodings) expect(everything).not.toContain(encoded);
    expect(s.port.of('log').length).toBeGreaterThan(0);
    expect(s.port.of('started')[0]?.apiKeySource).toBe('ANTHROPIC_API_KEY');
    expect(JSON.stringify(s.worker)).not.toContain(KEY_CANARY);
    expectAllValid(s.port);
  });

  it('registers the key as a known secret', async () => {
    const s = setup();
    const start = validStartCommand({ cwd: FAKE_CWD, access: 'api-key', apiKey: KEY_CANARY });
    s.port.deliver(start);
    await waitAck(s.port, start.cmdId);
    expect(s.registered).toEqual([KEY_CANARY]);
  });

  it('a failed start in api-key mode leaks nothing either', async () => {
    const s = setup({}, { registerSecret: registerKnownSecret });
    const start = validStartCommand({ cwd: 'C:\\', access: 'api-key', apiKey: KEY_CANARY });
    s.port.deliver(start);
    await waitAck(s.port, start.cmdId);
    expect(JSON.stringify(s.port.sent)).not.toContain(KEY_CANARY);
  });
});

// ---------------------------------------------------------------------------------- isolation

describe('isolation', () => {
  it('nothing in worker/ imports electron', () => {
    const dir = import.meta.dirname;
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const source = readFileSync(path.join(dir, file), 'utf8');
      expect(source, file).not.toMatch(/from\s+['"]electron['"]/);
      expect(source, file).not.toMatch(/import\(\s*['"]electron['"]\s*\)/);
      expect(source, file).not.toMatch(/require\(\s*['"]electron['"]\s*\)/);
    }
  });
});

// ---------------------------------------------------------------- with the real manager and API

describe('host core + real manager + real API (fake SDK, in process)', () => {
  it('start -> started -> card -> deny via API -> stop -> stopped -> process exit', async () => {
    const sdk = createFakeSdk();
    const runtime = createInProcessRuntime((port, exit) =>
      createSessionHostWorker({
        port,
        query: sdk.queryFn,
        now: Date.now,
        uuid: uuidv7,
        exit,
        sourceEnv: FAKE_ENV,
        resolveBundled: () => FAKE_EXE,
        executableExists: (f) => f === FAKE_EXE,
      }),
    );
    const { logger, entries } = createRecordingLogger();
    const manager = createSessionHostManager({
      fork: runtime.fork,
      createChannel: runtime.createChannel,
      getApiKey: () => Promise.resolve(null),
      workerPath: 'C:\\app\\dist\\session-host\\index.mjs',
      env: FAKE_ENV,
      now: Date.now,
      uuid: uuidv7,
      logger,
    });
    const api = createSessionHostApi(manager);
    const events: ManagerEvent[] = [];
    manager.subscribe((e) => events.push(e));

    const startPromise = api.start(
      validStartInput({ cwd: FAKE_CWD, persistSession: false }) as StartApiInput,
    );
    await waitFor(() => sdk.queries.length === 1);
    sdk.last().emit(initMessage());
    const result = await startPromise;
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const hostedSessionId = result.data.hostedSessionId;
    await waitFor(() => events.some((e) => e.message.type === 'started'));

    const asked = sdk.last().ask('Write', { file_path: `${FAKE_CWD}\\x.txt`, content: 'x' });
    await waitFor(() => events.some((e) => e.message.type === 'interaction'));
    const card = events.flatMap((e) =>
      e.message.type === 'interaction' ? [e.message.interaction] : [],
    )[0];
    if (card === undefined) throw new Error('no card');
    const denied = await api.answerPermission({
      hostedSessionId,
      requestId: card.requestId,
      toolUseId: card.toolUseId,
      inputSha256: card.inputSha256,
      decision: 'deny',
    });
    expect(denied).toEqual({ ok: true, data: { outcome: 'applied' } });
    await expect(asked.result).resolves.toEqual({ behavior: 'deny', message: DENY_MESSAGES.user });

    const forged = await api.answerPermission({
      hostedSessionId,
      requestId: card.requestId,
      toolUseId: card.toolUseId,
      inputSha256: 'f'.repeat(64),
      decision: 'allow_once',
    });
    expect(forged.ok).toBe(false);

    const stopped = await api.stop({ hostedSessionId });
    expect(stopped).toEqual({ ok: true, data: { outcome: 'stopped' } });
    const statuses = events.flatMap((e) => (e.message.type === 'status' ? [e.message.state] : []));
    expect(statuses).toContain('stopped');
    expect(statuses).not.toContain('ended');
    expect(runtime.children[0]?.exitCode).toBe(0);
    expect(runtime.children[0]?.killed).toBe(false);
    expect(manager.list()[0]?.state).toBe('ended');
    expect(entries.some((e) => e.event === 'host_message_invalid')).toBe(false);
    await manager.dispose();
  });
});
