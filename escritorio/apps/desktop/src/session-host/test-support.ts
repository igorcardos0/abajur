// Test support for the session host (NOT part of the production bundle: only *.test.ts files import it).
// A fake host obeys the real protocol (`parseCommand` / `ackOk` / `ackFail`) over `node:worker_threads` ports in
// a single process, so the manager is exercised end to end without Electron and without the SDK.
import { MessageChannel, type MessagePort } from 'node:worker_threads';

import { problem, uuidv7, type Problem } from '@escritorio/contracts';

import type { LogEntry, Logger } from './logger.ts';
import type { ForkFn, ForkOptions, HostChannel, HostChild } from './manager.ts';
import {
  ackFail,
  ackOk,
  extractCmdId,
  parseCommand,
  type Command,
  type HostMessage,
} from './protocol.ts';

export interface FakeHostOptions {
  /** Never send `ready` (tests the handshake timeout). */
  neverReady: boolean;
  readyDelayMs: number;
  /** What `start` gets: a good ack, an error ack, or silence (tests the ack timeout). */
  startAck: 'ok' | 'error' | 'silent';
  startError: Problem;
  /** Send `started` after the `start` ack. */
  emitStarted: boolean;
  /**
   * `exit`: ack, `status: stopped`, process exit. `hang`: ack and `stopped` but the process stays alive (the
   * manager must `kill()` it). `silent`: no answer at all.
   */
  stopBehavior: 'exit' | 'hang' | 'silent';
  exitDelayMs: number;
  /** The process ignores `kill()` (the manager must still give up and report). */
  ignoreKill: boolean;
  /** Send `started` before the `start` ack (tests the buffering of messages during start). */
  startedBeforeAck: boolean;
  /** Answer commands other than `start`/`stop` with an `ack` (false tests the ack timeout). */
  ackCommands: boolean;
  /** On `stop`, send the `session_end` event before `status: stopped`, like the real host (O2-BE-03e.2). */
  emitSessionEnd: boolean;
}

export function defaultFakeHostOptions(): FakeHostOptions {
  return {
    neverReady: false,
    readyDelayMs: 0,
    startAck: 'ok',
    startError: problem('FOLDER_NOT_ALLOWED'),
    emitStarted: true,
    stopBehavior: 'exit',
    exitDelayMs: 0,
    ignoreKill: false,
    ackCommands: true,
    startedBeforeAck: false,
    emitSessionEnd: true,
  };
}

export const FAKE_EXECUTABLE = 'C:\\fake\\claude.exe';

export class FakeHost {
  /** Every raw message the host received on the port (commands as sent by the manager). */
  readonly received: unknown[] = [];
  sessionId: string | null = null;
  private closed = false;
  private readonly port: MessagePort;
  private readonly child: FakeChild;
  private readonly options: FakeHostOptions;

  constructor(port: MessagePort, child: FakeChild, options: FakeHostOptions) {
    this.port = port;
    this.child = child;
    this.options = options;
    port.on('message', (raw: unknown) => {
      this.handle(raw);
    });
    port.unref();
    if (!options.neverReady) {
      setTimeout(() => {
        this.send({ v: 1, type: 'ready' });
      }, options.readyDelayMs);
    }
  }

  send(message: HostMessage | Record<string, unknown>): void {
    if (this.closed) return;
    try {
      this.port.postMessage(message);
    } catch {
      // closed
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.port.close();
  }

  private handle(raw: unknown): void {
    this.received.push(raw);
    const parsed = parseCommand(raw);
    if (!parsed.ok) {
      const cmdId = extractCmdId(raw);
      if (cmdId !== undefined) this.send(ackFail(cmdId, parsed.error));
      return;
    }
    this.onCommand(parsed.data);
  }

  private onCommand(cmd: Command): void {
    switch (cmd.type) {
      case 'start': {
        if (this.options.startAck === 'silent') return;
        const started = (): void => {
          this.sessionId = `sess_${cmd.hostedSessionId.replaceAll('-', '')}`;
          this.send({
            v: 1,
            type: 'started',
            sessionId: this.sessionId,
            permissionMode: cmd.permissionMode,
            model: 'claude-haiku-5-5',
          });
        };
        if (this.options.startedBeforeAck && this.options.emitStarted) started();
        if (this.options.startAck === 'error') {
          this.send(ackFail(cmd.cmdId, this.options.startError));
          return;
        }
        this.send(
          ackOk(cmd.cmdId, {
            claudeExecutablePath: FAKE_EXECUTABLE,
            claudeExecutableSource: 'bundled',
          }),
        );
        if (this.options.emitStarted && !this.options.startedBeforeAck) started();
        return;
      }
      case 'send':
        if (!this.options.ackCommands) return;
        this.send(ackOk(cmd.cmdId, { messageId: cmd.messageId, status: 'queued' }));
        return;
      case 'interrupt':
        if (!this.options.ackCommands) return;
        this.send(
          ackOk(cmd.cmdId, {
            interrupted: true,
            cancelledMessages: cmd.cancelQueued === true ? 1 : 0,
          }),
        );
        return;
      case 'answer_question':
        if (!this.options.ackCommands) return;
        this.send(ackOk(cmd.cmdId, { outcome: 'answered' }));
        return;
      case 'answer_permission':
        if (!this.options.ackCommands) return;
        this.send(ackOk(cmd.cmdId, { outcome: 'applied' }));
        return;
      case 'set_permission_mode':
        if (!this.options.ackCommands) return;
        this.send(ackOk(cmd.cmdId, { mode: cmd.mode }));
        return;
      case 'stop': {
        if (this.options.stopBehavior === 'silent') return;
        this.send(ackOk(cmd.cmdId, { outcome: 'stopping' }));
        if (this.options.emitSessionEnd && this.sessionId !== null) {
          this.send({
            v: 1,
            type: 'event',
            event: sessionEndEvent(this.sessionId),
          });
        }
        this.send({ v: 1, type: 'status', state: 'stopped' });
        if (this.options.stopBehavior === 'exit') {
          setTimeout(() => {
            this.child.exit(0);
          }, this.options.exitDelayMs);
        }
      }
    }
  }
}

export class FakeChild implements HostChild {
  host: FakeHost | undefined;
  killCount = 0;
  exited = false;
  private readonly exitListeners: ((code: number) => void)[] = [];
  private readonly options: FakeHostOptions;

  constructor(options: FakeHostOptions) {
    this.options = options;
  }

  postMessage(message: unknown, transfer?: unknown[]): void {
    const attach = message as { type?: unknown };
    if (attach.type === 'attach' && transfer?.[0] !== undefined) {
      this.host = new FakeHost(transfer[0] as MessagePort, this, this.options);
    }
  }

  kill(): boolean {
    this.killCount += 1;
    if (!this.options.ignoreKill) {
      setTimeout(() => {
        this.exit(1);
      }, 0);
    }
    return true;
  }

  on(_event: 'exit', listener: (code: number) => void): void {
    this.exitListeners.push(listener);
  }

  /** The process ends (on its own, crashed or killed). */
  exit(code: number): void {
    if (this.exited) return;
    this.exited = true;
    this.host?.close();
    for (const listener of this.exitListeners) listener(code);
  }
}

export interface FakeRuntime {
  readonly options: FakeHostOptions;
  readonly fork: ForkFn;
  readonly createChannel: () => HostChannel;
  readonly children: FakeChild[];
  readonly forkCalls: ForkOptions[];
  /** Hosts in creation order. */
  hosts(): FakeHost[];
}

export function createFakeRuntime(overrides: Partial<FakeHostOptions> = {}): FakeRuntime {
  const options: FakeHostOptions = { ...defaultFakeHostOptions(), ...overrides };
  const children: FakeChild[] = [];
  const forkCalls: ForkOptions[] = [];
  return {
    options,
    children,
    forkCalls,
    fork: (forkOptions) => {
      forkCalls.push(forkOptions);
      const child = new FakeChild(options);
      children.push(child);
      return child;
    },
    createChannel: () => {
      const { port1, port2 } = new MessageChannel();
      return {
        port1: {
          postMessage: (message) => {
            port1.postMessage(message);
          },
          on: (_event, listener) => {
            port1.on('message', listener);
            port1.unref();
          },
          close: () => {
            port1.close();
          },
        },
        port2,
      };
    },
    hosts: () => children.flatMap((c) => (c.host === undefined ? [] : [c.host])),
  };
}

/** Records everything the manager logs, for leak assertions. */
export function createRecordingLogger(): { logger: Logger; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  const record =
    (level: LogEntry['level']) =>
    (event: string, fields: LogEntry['fields'] = {}): void => {
      entries.push({ level, event, fields });
    };
  return {
    entries,
    logger: {
      debug: record('debug'),
      info: record('info'),
      warn: record('warn'),
      error: record('error'),
    },
  };
}

/** Polls until `condition` holds (real timers, short intervals); rejects after `timeoutMs`. */
export async function waitFor(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

// ------------------------------------------------------------------------------------- samples

/** Fake API key shaped like a real one (matched by the redaction rules); must never show up anywhere. */
export const KEY_CANARY = 'sk-ant-api03-CANARIO-0000000000000000000000000000000000000AA';

export const SAMPLE_CMD_ID = '0190a6b0-7c1e-7a3e-8b4d-2f6a1c9d5e10';
export const SAMPLE_HOSTED_ID = '0190a6b0-7c1e-7a3e-8b4d-2f6a1c9d5e11';
export const SAMPLE_SESSION_ID = 'sess_0190a6b07c1e7a3e8b4d2f6a1c9d5e11';
export const SAMPLE_REQUEST_ID = '5b3c8e1a-6c0e-4f6b-9a67-0d1e2f3a4b5c';
export const SAMPLE_MESSAGE_ID = '0190a6b0-7c1e-7a3e-8b4d-2f6a1c9d5e12';
export const SAMPLE_SHA = 'a'.repeat(64);
export const SAMPLE_CWD = String.raw`C:\Users\igord\Projetos\sandbox`;

export function validStartCommand(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    v: 1,
    type: 'start',
    cmdId: SAMPLE_CMD_ID,
    hostedSessionId: SAMPLE_HOSTED_ID,
    cwd: SAMPLE_CWD,
    access: 'claude-login',
    permissionMode: 'default',
    projectSettings: { load: false },
    initialPrompt: 'Olá, vamos começar um projeto.',
    ...overrides,
  };
}

export function validStartInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    cwd: SAMPLE_CWD,
    access: 'claude-login',
    permissionMode: 'default',
    projectSettings: { load: false },
    initialPrompt: 'Olá, vamos começar um projeto.',
    ...overrides,
  };
}

/** One valid sample of every command, keyed by `type`. */
export function validCommands(): Record<Command['type'], Record<string, unknown>> {
  const base = { v: 1, cmdId: SAMPLE_CMD_ID };
  return {
    start: validStartCommand(),
    send: { ...base, type: 'send', messageId: SAMPLE_MESSAGE_ID, text: 'Continue, por favor.' },
    interrupt: { ...base, type: 'interrupt', cancelQueued: true },
    answer_question: {
      ...base,
      type: 'answer_question',
      requestId: SAMPLE_REQUEST_ID,
      toolUseId: 'toolu_01KUZy6upMWhaxEwptuuHQk8',
      inputSha256: SAMPLE_SHA,
      answers: { 'Prefere A ou B?': 'B' },
    },
    answer_permission: {
      ...base,
      type: 'answer_permission',
      requestId: SAMPLE_REQUEST_ID,
      toolUseId: 'toolu_01KUZy6upMWhaxEwptuuHQk8',
      inputSha256: SAMPLE_SHA,
      decision: 'allow_once',
    },
    set_permission_mode: { ...base, type: 'set_permission_mode', mode: 'plan' },
    stop: { ...base, type: 'stop' },
    pause_agent: { ...base, type: 'pause_agent', agentId: null },
    resume_agent: { ...base, type: 'resume_agent', agentId: 'a1b2c3d4e5f60718' },
    stop_agent: { ...base, type: 'stop_agent', agentId: 'a1b2c3d4e5f60718' },
  };
}

export function sampleEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    event_id: '0190a6b0-7c1e-7a3e-8b4d-2f6a1c9d5e20',
    schema_version: 1,
    source: 'sdk',
    session_id: SAMPLE_SESSION_ID,
    project_dir: SAMPLE_CWD,
    kind: 'tool_start',
    tool_use_id: 'toolu_01KUZy6upMWhaxEwptuuHQk8',
    tool: 'Bash',
    target: 'echo ok',
    ts: '2026-10-28T12:00:00.000Z',
    redact_version: 'r1',
    payload: { command: 'echo ok' },
    ...overrides,
  };
}

/** A `session_end` event as the host emits it (O2-BE-03e.2): main thread, payload `{ reason }` only. */
export function sessionEndEvent(sessionId: string, reason = 'stopped'): Record<string, unknown> {
  return {
    event_id: uuidv7(),
    schema_version: 1,
    source: 'sdk',
    session_id: sessionId,
    project_dir: SAMPLE_CWD,
    kind: 'session_end',
    ts: new Date().toISOString(),
    redact_version: 'r1',
    payload: { reason },
  };
}

export function sampleInteraction(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    requestId: SAMPLE_REQUEST_ID,
    toolUseId: 'toolu_01KUZy6upMWhaxEwptuuHQk8',
    sessionId: SAMPLE_SESSION_ID,
    agentId: null,
    kind: 'permission',
    toolName: 'Bash',
    input: { command: 'echo ok' },
    inputSha256: SAMPLE_SHA,
    createdAt: '2026-10-28T12:00:00.000Z',
    expiresAt: '2026-10-28T12:30:00.000Z',
    ...overrides,
  };
}

/** One valid sample of every host message, keyed by `type`. */
export function validHostMessages(): Record<HostMessage['type'], Record<string, unknown>> {
  return {
    ready: { v: 1, type: 'ready' },
    ack: { v: 1, type: 'ack', cmdId: SAMPLE_CMD_ID, ok: true, data: { outcome: 'answered' } },
    started: {
      v: 1,
      type: 'started',
      sessionId: SAMPLE_SESSION_ID,
      permissionMode: 'default',
      model: 'claude-haiku-5-5',
      capabilities: ['interrupt_cancel_queued_v1'],
    },
    status: { v: 1, type: 'status', state: 'active' },
    event: { v: 1, type: 'event', event: sampleEvent() },
    interaction: { v: 1, type: 'interaction', interaction: sampleInteraction() },
    interaction_resolved: {
      v: 1,
      type: 'interaction_resolved',
      resolved: { requestId: SAMPLE_REQUEST_ID, sessionId: SAMPLE_SESSION_ID, outcome: 'answered' },
    },
    message_status: {
      v: 1,
      type: 'message_status',
      status: {
        messageId: SAMPLE_MESSAGE_ID,
        status: 'delivered',
        updatedAt: '2026-10-28T12:00:01.000Z',
      },
    },
    control_released: {
      v: 1,
      type: 'control_released',
      agentId: null,
      reason: 'pause_expired',
      at: '2026-10-28T12:09:25.000Z',
    },
    log: {
      v: 1,
      type: 'log',
      level: 'info',
      event: 'session_started',
      fields: { hostedSessionId: SAMPLE_HOSTED_ID, count: 1 },
    },
    fatal: { v: 1, type: 'fatal', error: problem('INTERNAL_ERROR') },
    exited: { v: 1, type: 'exited', code: 0 },
  };
}
