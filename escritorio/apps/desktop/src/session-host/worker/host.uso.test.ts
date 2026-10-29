// The hosted-session fixes of 2026-10-28 in the host core, with the fake SDK: USO-10 (the mode is applied before the
// first prompt), USO-04 (prompt events), USO-08 (no login ends the session with AUTH_REQUIRED), USO-09 (pause /
// resume / stop of an agent through the PreToolUse callback and canUseTool), C-17 (`host_session` on the first
// `session_start`) and C-18 (the Agent call linked to its subagent).
import { randomUUID } from 'node:crypto';

import type { HookCallback } from '@anthropic-ai/claude-agent-sdk';
import { uuidv7, type NormalizedEvent } from '@escritorio/contracts';
import { registerKnownSecret, unregisterKnownSecret } from '@escritorio/core/redact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseHostMessage, type AckMessage } from '../protocol.ts';
import { KEY_CANARY, validStartCommand, waitFor } from '../test-support.ts';
import { AUTH_REQUIRED_DETAIL, createSessionHostWorker } from './host.ts';
import { STOPPED_BY_USER } from './interactions.ts';
import {
  assistantToolUse,
  createFakeSdk,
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

const SUB = 'a1b2c3d4e5f60718';

function setup(sdkConfig: Partial<FakeQueryConfig> = {}) {
  const port = createMemoryPort();
  const sdk = createFakeSdk(sdkConfig);
  const exit = vi.fn<(code: number) => void>();
  const worker = createSessionHostWorker({
    port,
    query: sdk.queryFn,
    now: Date.now,
    uuid: uuidv7,
    randomUUID,
    exit,
    sourceEnv: FAKE_ENV,
    resolveBundled: () => FAKE_EXE,
    executableExists: (file) => file === FAKE_EXE,
    registerSecret: () => undefined,
    controlTimeoutMs: 200,
    sessionIdWaitMs: 200,
    closeWaitMs: 50,
  });
  return { port, sdk, exit, worker };
}

function command(type: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { v: 1, type, cmdId: randomUUID(), ...fields };
}

async function waitAck(port: MemoryPort, cmdId: unknown): Promise<AckMessage> {
  await waitFor(() => port.of('ack').some((a) => a.cmdId === cmdId));
  const ack = port.of('ack').find((a) => a.cmdId === cmdId);
  if (ack === undefined) throw new Error('no ack');
  return ack;
}

async function start(
  port: MemoryPort,
  fields: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const cmd = validStartCommand({ cwd: FAKE_CWD, ...fields });
  port.deliver(cmd);
  expect((await waitAck(port, cmd.cmdId)).ok).toBe(true);
  return cmd;
}

function events(port: MemoryPort): NormalizedEvent[] {
  return port.of('event').map((m) => m.event);
}

/** The PreToolUse callback the host registered with the SDK. */
function preToolUse(q: FakeQuery): HookCallback {
  const hook = q.options.hooks?.PreToolUse?.[0]?.hooks[0];
  if (hook === undefined) throw new Error('no PreToolUse hook');
  return hook;
}

function callHook(q: FakeQuery, agentId?: string) {
  const controller = new AbortController();
  const result = preToolUse(q)(
    {
      hook_event_name: 'PreToolUse',
      session_id: FAKE_SESSION_ID,
      transcript_path: '',
      cwd: FAKE_CWD,
      tool_name: 'Bash',
      tool_input: { command: 'npm test' },
      tool_use_id: 'toolu_01AAAAAAAAAAAAAAAAAAAAAA',
      ...(agentId === undefined ? {} : { agent_id: agentId, agent_type: 'lead-qa' }),
    },
    'toolu_01AAAAAAAAAAAAAAAAAAAAAA',
    { signal: controller.signal },
  );
  return { result, controller };
}

afterEach(() => {
  unregisterKnownSecret(KEY_CANARY);
  vi.useRealTimers();
});

// ------------------------------------------------------------------------------------------- USO-10

describe('USO-10: the mode asked is applied before the first prompt', () => {
  it.each(['acceptEdits', 'plan', 'dontAsk', 'auto'] as const)(
    '%s: setPermissionMode first, the prompt only after it',
    async (mode) => {
      const s = setup();
      await start(s.port, {
        permissionMode: mode,
        ...(mode === 'acceptEdits' || mode === 'auto' ? { permissiveConfirmedByMain: true } : {}),
      });
      const q = s.sdk.last();
      await waitFor(() => q.pulled.length === 1);
      expect(q.modeCalls).toEqual([mode]);
      // The CLI starts with the scrub flag on (it forced `default`): the host kept it.
      expect(q.options.permissionMode).toBe(mode);
      expect(q.options.env?.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB).toBe('1');
      // The init reports the applied mode: nothing applied again.
      q.emit(initMessage({ permissionMode: mode }));
      await waitFor(() => s.port.of('started').length === 1);
      await flush();
      expect(q.modeCalls).toEqual([mode]);
    },
  );

  it('the prompt is NOT pulled before the mode is applied (a slow control request holds it)', async () => {
    const s = setup({ setPermissionMode: 'hang' });
    await start(s.port, { permissionMode: 'plan' });
    const q = s.sdk.last();
    await flush();
    expect(q.modeCalls).toEqual(['plan']);
    expect(q.pulled).toHaveLength(0);
    // After the control timeout (200 ms here) the session goes on anyway.
    await waitFor(() => q.pulled.length === 1, 2_000);
  });

  it('when the init still reports another mode, the host applies it once more', async () => {
    const s = setup();
    await start(s.port, { permissionMode: 'acceptEdits', permissiveConfirmedByMain: true });
    const q = s.sdk.last();
    await waitFor(() => q.pulled.length === 1);
    q.emit(initMessage({ permissionMode: 'default' }));
    await waitFor(() => q.modeCalls.length === 2);
    expect(q.modeCalls).toEqual(['acceptEdits', 'acceptEdits']);
    // Only once: the init of the next turn does not apply it again.
    q.emit(initMessage({ permissionMode: 'default' }));
    await flush();
    expect(q.modeCalls).toHaveLength(2);
  });

  it('default: no setPermissionMode at all, the prompt goes at once', async () => {
    const s = setup();
    await start(s.port, { permissionMode: 'default' });
    const q = s.sdk.last();
    await waitFor(() => q.pulled.length === 1);
    expect(q.modeCalls).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------- USO-04

describe('USO-04: the prompts become prompt events of the main thread, masked', () => {
  it('the initial /techlead prompt comes right after the session_start, then the messages', async () => {
    const s = setup();
    await start(s.port, { initialPrompt: '/techlead Quero uma loja de bolos' });
    const q = s.sdk.last();
    await waitFor(() => q.pulled.length === 1);
    // Before system/init there is no session id: no event yet.
    expect(events(s.port).filter((e) => e.kind === 'prompt')).toHaveLength(0);
    q.emit(initMessage());
    q.emit(assistantToolUse({ name: 'Read', input: { file_path: 'C:\\x.md' } }));
    await waitFor(() => events(s.port).some((e) => e.kind === 'tool_start'));
    const kinds = events(s.port).map((e) => e.kind);
    expect(kinds.slice(0, 2)).toEqual(['session_start', 'prompt']);
    const prompt = events(s.port).find((e) => e.kind === 'prompt');
    expect(prompt).toMatchObject({
      source: 'sdk',
      session_id: FAKE_SESSION_ID,
      project_dir: FAKE_CWD,
      payload: { prompt: '/techlead Quero uma loja de bolos' },
    });
    expect(prompt?.agent_id).toBeUndefined();

    const send = command('send', { messageId: uuidv7(), text: 'Use bolos de chocolate' });
    s.port.deliver(send);
    await waitAck(s.port, send.cmdId);
    await waitFor(() => events(s.port).filter((e) => e.kind === 'prompt').length === 2);
    expect(
      events(s.port)
        .filter((e) => e.kind === 'prompt')
        .map((e) => e.payload.prompt),
    ).toEqual(['/techlead Quero uma loja de bolos', 'Use bolos de chocolate']);
    for (const m of s.port.sent) expect(parseHostMessage(m).ok).toBe(true);
  });

  it('a secret in the prompt is masked by the pipeline (never leaves the host)', async () => {
    registerKnownSecret(KEY_CANARY);
    const s = setup();
    await start(s.port, { initialPrompt: `/techlead use a chave ${KEY_CANARY}` });
    const q = s.sdk.last();
    await waitFor(() => q.pulled.length === 1);
    // The SDK gets the text as typed (the agent needs it)...
    expect(JSON.stringify(q.pulled[0])).toContain(KEY_CANARY);
    q.emit(initMessage());
    await waitFor(() => events(s.port).some((e) => e.kind === 'prompt'));
    // ...the event does not.
    expect(JSON.stringify(s.port.sent)).not.toContain(KEY_CANARY);
  });
});

// ------------------------------------------------------------------------------------------- USO-08

describe('USO-08: no login ends the session with AUTH_REQUIRED', () => {
  it('the CLI login notice is not a speech: session_end with error_code, status ended, exit', async () => {
    const s = setup();
    await start(s.port);
    const q = s.sdk.last();
    q.emit(initMessage());
    await waitFor(() => s.port.of('started').length === 1);
    q.emit({
      type: 'assistant',
      session_id: FAKE_SESSION_ID,
      parent_tool_use_id: null,
      uuid: 'd1c3a5dd-8a45-4724-aa20-cc9ed9d05032',
      error: 'authentication_failed',
      message: {
        id: 'msg_01SYNTHETIC00000000000000',
        model: '<synthetic>',
        role: 'assistant',
        content: [{ type: 'text', text: 'Not logged in · Please run /login' }],
      },
    });
    q.emit(resultMessage({ is_error: true, result: 'Not logged in · Please run /login' }));
    await waitFor(() => s.port.of('exited').length === 1);
    expect(s.exit).toHaveBeenCalledWith(0);
    const all = events(s.port);
    // No `stop` with the English notice, nothing after the notice.
    expect(all.some((e) => e.kind === 'stop')).toBe(false);
    expect(JSON.stringify(all)).not.toContain('Not logged in');
    const end = all.find((e) => e.kind === 'session_end');
    expect(end?.payload).toEqual({ reason: 'ended', error_code: 'AUTH_REQUIRED' });
    const status = s.port.of('status').at(-1);
    expect(status?.state).toBe('ended');
    expect(status?.error?.code).toBe('AUTH_REQUIRED');
    expect(status?.error?.detail).toBe(AUTH_REQUIRED_DETAIL['claude-login']);
    expect(q.closeCalls).toBeGreaterThan(0);
  });

  it('an ordinary error result (not a login) keeps the session going', async () => {
    const s = setup();
    await start(s.port);
    const q = s.sdk.last();
    q.emit(initMessage());
    q.emit({
      type: 'assistant',
      session_id: FAKE_SESSION_ID,
      parent_tool_use_id: null,
      uuid: 'e1c3a5dd-8a45-4724-aa20-cc9ed9d05032',
      error: 'rate_limit',
      message: { id: 'msg_01X', model: '<synthetic>', role: 'assistant', content: [] },
    });
    await flush();
    expect(s.port.of('exited')).toHaveLength(0);
    expect(s.worker.state).toBe('running');
  });
});

// ------------------------------------------------------------------------------------------- USO-09

describe('USO-09: pause, resume and stop of a hosted agent', () => {
  async function running() {
    const s = setup();
    await start(s.port);
    const q = s.sdk.last();
    q.emit(initMessage());
    await waitFor(() => s.port.of('started').length === 1);
    return { ...s, q };
  }

  it('registers the PreToolUse callback; without a pause it lets every call go on', async () => {
    const s = await running();
    await expect(callHook(s.q).result).resolves.toEqual({});
  });

  it('pause holds the next call of the main thread until resume', async () => {
    const s = await running();
    const pause = command('pause_agent', { agentId: null });
    s.port.deliver(pause);
    const ack = await waitAck(s.port, pause.cmdId);
    expect(ack.ok).toBe(true);
    expect(ack.data).toMatchObject({ status: 'paused', maxPauseMs: 565_000 });
    let done = false;
    const { result } = callHook(s.q);
    void result.then(() => (done = true));
    // A subagent is not held by the pause of the main thread.
    await expect(callHook(s.q, SUB).result).resolves.toEqual({});
    await flush();
    expect(done).toBe(false);
    const resume = command('resume_agent', { agentId: null });
    s.port.deliver(resume);
    expect((await waitAck(s.port, resume.cmdId)).data).toEqual({
      status: 'running',
      wasPaused: true,
    });
    await expect(result).resolves.toEqual({});
  });

  it('a paused agent also waits in canUseTool (a call that skipped the hook)', async () => {
    const s = await running();
    const pause = command('pause_agent', { agentId: SUB });
    s.port.deliver(pause);
    await waitAck(s.port, pause.cmdId);
    void s.q.ask('Bash', { command: 'npm test' }, { agentID: SUB }).result;
    await flush();
    expect(s.port.of('interaction')).toHaveLength(0);
    const resume = command('resume_agent', { agentId: SUB });
    s.port.deliver(resume);
    await waitAck(s.port, resume.cmdId);
    await waitFor(() => s.port.of('interaction').length === 1);
  });

  it('the pause ends by itself: the call goes on and the main gets control_released', async () => {
    const s = await running();
    // Fake timers only now: the pause timer is created by the command below.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pause = command('pause_agent', { agentId: SUB, durationMs: 1_000 });
    s.port.deliver(pause);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.port.of('ack').some((a) => a.cmdId === pause.cmdId)).toBe(true);
    const { result } = callHook(s.q, SUB);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toEqual({});
    const released = s.port.of('control_released');
    expect(released).toHaveLength(1);
    expect(released[0]).toMatchObject({ agentId: SUB, reason: 'pause_expired' });
  });

  it('stop of a subagent: the held call, its pending card and every later call are denied', async () => {
    const s = await running();
    const pause = command('pause_agent', { agentId: SUB });
    s.port.deliver(pause);
    await waitAck(s.port, pause.cmdId);
    const held = callHook(s.q, SUB).result;
    const resume = command('resume_agent', { agentId: SUB });
    // A card of the subagent that is already pending.
    s.port.deliver(resume);
    await waitAck(s.port, resume.cmdId);
    await held;
    const card = s.q.ask('Bash', { command: 'npm test' }, { agentID: SUB });
    await waitFor(() => s.port.of('interaction').length === 1);
    const stop = command('stop_agent', { agentId: SUB });
    s.port.deliver(stop);
    const ack = await waitAck(s.port, stop.cmdId);
    expect(ack.data).toEqual({ outcome: 'stopped', denied: 1 });
    await expect(card.result).resolves.toEqual({ behavior: 'deny', message: STOPPED_BY_USER });
    await expect(callHook(s.q, SUB).result).resolves.toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason:
          'Parado pelo usuário no Abajur. Não tente de novo: encerre o turno e espere ele retomar.',
      },
    });
    // The main thread goes on.
    await expect(callHook(s.q).result).resolves.toEqual({});
    // A stopped agent cannot be paused again.
    const again = command('pause_agent', { agentId: SUB });
    s.port.deliver(again);
    expect((await waitAck(s.port, again.cmdId)).ok).toBe(false);
  });

  it('stop of the main thread: interrupt with the queue cancelled, not sticky', async () => {
    const s = await running();
    const stop = command('stop_agent', { agentId: null });
    s.port.deliver(stop);
    const ack = await waitAck(s.port, stop.cmdId);
    expect(ack.ok).toBe(true);
    expect(s.q.interruptCalls).toEqual([{ cancelQueued: true }]);
    await expect(callHook(s.q).result).resolves.toEqual({});
  });

  it('the stop of the session releases what is held with a deny', async () => {
    const s = await running();
    const pause = command('pause_agent', { agentId: null });
    s.port.deliver(pause);
    await waitAck(s.port, pause.cmdId);
    const held = callHook(s.q).result;
    s.port.deliver(command('stop'));
    await expect(held).resolves.toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });
  });

  it('commands of a session that is not running are refused', async () => {
    const s = setup();
    const pause = command('pause_agent', { agentId: null });
    s.port.deliver(pause);
    expect((await waitAck(s.port, pause.cmdId)).error?.code).toBe('SESSION_NOT_ACTIVE');
  });
});

// ------------------------------------------------------------------------------------------- C-17 / C-18

describe('C-17: the first session_start says how the session was started', () => {
  it('carries host_session with the hosted id, access, mode and project settings', async () => {
    const s = setup();
    const cmd = await start(s.port, { permissionMode: 'plan' });
    const q = s.sdk.last();
    q.emit(initMessage({ permissionMode: 'plan' }));
    q.emit(initMessage({ permissionMode: 'plan' }));
    await waitFor(() => events(s.port).some((e) => e.kind === 'session_start'));
    await flush();
    const starts = events(s.port).filter((e) => e.kind === 'session_start');
    expect(starts).toHaveLength(1);
    expect(starts[0]?.payload.host_session).toEqual({
      hosted_session_id: cmd.hostedSessionId,
      access: 'claude-login',
      permission_mode: 'plan',
      project_settings_loaded: false,
    });
  });
});

describe('C-18: the Agent call is linked to the subagent it launched', () => {
  it('tool_start has the tool_input; the result of the call gets spawned_agent_id', async () => {
    const s = setup();
    await start(s.port);
    const q = s.sdk.last();
    q.emit(initMessage());
    q.emit(
      assistantToolUse({
        toolUseId: 'toolu_01AGENTCALL0000000000000',
        name: 'Agent',
        input: {
          subagent_type: 'lead-qa',
          description: 'O0-QA-01 — estratégia de testes',
          prompt: 'Leia docs/techlead/tarefas/O0-QA-01-lead-qa.md e faça a estratégia.',
        },
      }),
    );
    q.emit({
      type: 'system',
      subtype: 'task_started',
      session_id: FAKE_SESSION_ID,
      task_id: SUB,
      tool_use_id: 'toolu_01AGENTCALL0000000000000',
      description: 'O0-QA-01 — estratégia de testes',
      subagent_type: 'lead-qa',
      task_type: 'local_agent',
      uuid: 'f1c3a5dd-8a45-4724-aa20-cc9ed9d05032',
    });
    q.emit({
      type: 'user',
      session_id: FAKE_SESSION_ID,
      parent_tool_use_id: null,
      uuid: 'f2c3a5dd-8a45-4724-aa20-cc9ed9d05032',
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_01AGENTCALL0000000000000', content: 'feito' },
        ],
      },
    });
    await waitFor(() => events(s.port).some((e) => e.kind === 'tool_end'));
    const call = events(s.port).find((e) => e.kind === 'tool_start' && e.tool === 'Agent');
    expect(call?.payload.tool_input).toEqual({
      subagent_type: 'lead-qa',
      description: 'O0-QA-01 — estratégia de testes',
      prompt: 'Leia docs/techlead/tarefas/O0-QA-01-lead-qa.md e faça a estratégia.',
    });
    expect((call?.payload.block as Record<string, unknown> | undefined)?.input).toBeUndefined();
    expect(events(s.port).find((e) => e.kind === 'agent_start')?.agent_id).toBe(SUB);
    expect(events(s.port).find((e) => e.kind === 'tool_end')?.spawned_agent_id).toBe(SUB);
  });
});
