// Test support for worker/ (NOT part of the bundle: only *.test.ts files import it). A fake Agent SDK `query()` that
// behaves like 0.3.310 where the host depends on it (spike g4/g5/g6): it pulls the streaming input eagerly, emits
// messages the test pushes, answers `interrupt()` with a receipt, calls `canUseTool` on demand, and ends its
// iterator when the input ends (the CLI exits once stdin closes) or when `close()` is called.
import { MessageChannel, type MessagePort } from 'node:worker_threads';

import type { Options, PermissionResult, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

import type { ForkFn, ForkOptions, HostChannel, HostChild, HostPort } from '../manager.ts';
import type { AttachMessage, HostMessage } from '../protocol.ts';
import { attachWorker, type WorkerMessagePort } from './entry.ts';
import type { SessionHostWorker } from './host.ts';
import type { QueryFn, QueryLike } from './sdk-adapter.ts';

export const FAKE_SESSION_ID = '314c7ee5-f671-4ff8-a384-eaeca39559e0';
export const FAKE_EXE = 'C:\\app\\node_modules\\claude-agent-sdk-win32-x64\\claude.exe';
export const FAKE_CWD = 'C:\\Users\\tester\\Projetos\\sandbox';
export const FAKE_ENV = {
  PATH: 'C:\\Windows\\System32',
  SystemRoot: 'C:\\Windows',
  USERPROFILE: 'C:\\Users\\tester',
  APPDATA: 'C:\\Users\\tester\\AppData\\Roaming',
  ANTHROPIC_API_KEY: 'sk-ant-api03-DO-AMBIENTE-000000000000000000000000000000',
  ANTHROPIC_AUTH_TOKEN: 'token-do-ambiente-000000000000000000',
};

export interface FakeQueryConfig {
  /** `interrupt()` resolves with this receipt (`undefined` = older CLI), never resolves (`hang`) or rejects. */
  interrupt: 'receipt' | 'hang' | 'throw';
  receipt: (cancelQueued: boolean, pulledUuids: string[]) => unknown;
  /** The iterator ends when the input ends (CLI exits on stdin EOF). `false` = the SDK ignores it (hangs). */
  endOnInputEnd: boolean;
  /** `close()` ends the iterator. `false` = a stuck SDK that ignores close. */
  endOnClose: boolean;
  /** `setPermissionMode()` behaviour. */
  setPermissionMode: 'ok' | 'hang' | 'throw';
  /** `query()` itself throws. */
  throwOnQuery: boolean;
}

export function defaultFakeQueryConfig(): FakeQueryConfig {
  return {
    interrupt: 'receipt',
    receipt: (cancelQueued) =>
      cancelQueued ? { still_queued: [], cancelled: [] } : { still_queued: [] },
    endOnInputEnd: true,
    endOnClose: true,
    setPermissionMode: 'ok',
    throwOnQuery: false,
  };
}

type Next = { kind: 'message'; value: unknown } | { kind: 'end' } | { kind: 'error'; error: Error };

export class FakeQuery implements QueryLike {
  readonly options: Options;
  readonly config: FakeQueryConfig;
  /** User messages the "SDK" pulled from the streaming input, in order. */
  readonly pulled: SDKUserMessage[] = [];
  readonly interruptCalls: ({ readonly cancelQueued?: boolean } | undefined)[] = [];
  readonly modeCalls: string[] = [];
  closeCalls = 0;
  inputEnded = false;
  /** The output iterator has finished (done or thrown). */
  finished = false;
  private readonly queue: Next[] = [];
  private wake: (() => void) | undefined;
  private terminal = false;

  constructor(prompt: AsyncIterable<SDKUserMessage>, options: Options, config: FakeQueryConfig) {
    this.options = options;
    this.config = config;
    void this.pump(prompt);
  }

  private async pump(prompt: AsyncIterable<SDKUserMessage>): Promise<void> {
    try {
      for await (const message of prompt) this.pulled.push(message);
    } catch {
      // ignore
    }
    this.inputEnded = true;
    if (this.config.endOnInputEnd) this.end();
  }

  private push(item: Next): void {
    if (this.terminal) return;
    if (item.kind !== 'message') this.terminal = true;
    this.queue.push(item);
    const w = this.wake;
    this.wake = undefined;
    w?.();
  }

  /** The "CLI" writes a message to the stream. */
  emit(message: unknown): void {
    this.push({ kind: 'message', value: message });
  }

  end(): void {
    this.push({ kind: 'end' });
  }

  fail(error: Error): void {
    this.push({ kind: 'error', error });
  }

  /** Calls the host's `canUseTool` as the SDK would, with its own AbortController. */
  ask(
    toolName: string,
    input: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ): { result: Promise<PermissionResult | null>; abort: () => void } {
    const controller = new AbortController();
    const canUseTool = this.options.canUseTool;
    if (canUseTool === undefined) throw new Error('no canUseTool');
    const result = canUseTool(toolName, input, {
      signal: controller.signal,
      toolUseID: 'toolu_01AAAAAAAAAAAAAAAAAAAAAA',
      requestId: '5b3c8e1a-6c0e-4f6b-9a67-0d1e2f3a4b5c',
      ...extra,
    });
    return {
      result,
      abort: () => {
        controller.abort();
      },
    };
  }

  interrupt(options?: { readonly cancelQueued?: boolean }): Promise<unknown> {
    this.interruptCalls.push(options);
    switch (this.config.interrupt) {
      case 'hang':
        return new Promise(() => undefined);
      case 'throw':
        return Promise.reject(new Error('interrupt failed'));
      case 'receipt':
        return Promise.resolve(
          this.config.receipt(
            options?.cancelQueued === true,
            this.pulled.flatMap((m) => (m.uuid === undefined ? [] : [m.uuid])),
          ),
        );
    }
  }

  setPermissionMode(mode: NonNullable<Options['permissionMode']>): Promise<void> {
    this.modeCalls.push(mode);
    switch (this.config.setPermissionMode) {
      case 'hang':
        return new Promise(() => undefined);
      case 'throw':
        return Promise.reject(new Error('mode failed'));
      case 'ok':
        return Promise.resolve();
    }
  }

  close(): void {
    this.closeCalls += 1;
    if (this.config.endOnClose) this.end();
  }

  [Symbol.asyncIterator](): AsyncIterator<unknown> {
    return {
      next: async () => {
        for (;;) {
          const item = this.queue.shift();
          if (item !== undefined) {
            if (item.kind === 'message') return { done: false, value: item.value };
            this.finished = true;
            if (item.kind === 'error') throw item.error;
            return { done: true, value: undefined };
          }
          await new Promise<void>((resolve) => {
            this.wake = resolve;
          });
        }
      },
    };
  }
}

export interface FakeSdk {
  readonly queryFn: QueryFn;
  readonly queries: FakeQuery[];
  readonly config: FakeQueryConfig;
  /** The single query of a test. */
  last(): FakeQuery;
}

export function createFakeSdk(overrides: Partial<FakeQueryConfig> = {}): FakeSdk {
  const config: FakeQueryConfig = { ...defaultFakeQueryConfig(), ...overrides };
  const queries: FakeQuery[] = [];
  return {
    config,
    queries,
    queryFn: ({ prompt, options }) => {
      if (config.throwOnQuery) throw new Error('spawn failed C:\\secret\\path');
      const q = new FakeQuery(prompt, options, config);
      queries.push(q);
      return q;
    },
    last: () => {
      const q = queries.at(-1);
      if (q === undefined) throw new Error('no query yet');
      return q;
    },
  };
}

// ----------------------------------------------------------------------------------- SDK messages

export function initMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'system',
    subtype: 'init',
    session_id: FAKE_SESSION_ID,
    apiKeySource: 'none',
    model: 'claude-haiku-5-5',
    claude_code_version: '2.1.310',
    permissionMode: 'default',
    cwd: FAKE_CWD,
    tools: ['AskUserQuestion', 'Write'],
    mcp_servers: [],
    capabilities: ['interrupt_receipt_v1', 'interrupt_cancel_queued_v1'],
    uuid: 'a1c3a5dd-8a45-4724-aa20-cc9ed9d05032',
    ...overrides,
  };
}

export function assistantToolUse(
  opts: {
    toolUseId?: string;
    name?: string;
    input?: Record<string, unknown>;
    messageId?: string;
    agentId?: string;
    parentToolUseId?: string | null;
    text?: string;
  } = {},
): Record<string, unknown> {
  const content: unknown[] = [];
  if (opts.text !== undefined) content.push({ type: 'text', text: opts.text });
  if (opts.name !== undefined || opts.toolUseId !== undefined) {
    content.push({
      type: 'tool_use',
      id: opts.toolUseId ?? 'toolu_01AAAAAAAAAAAAAAAAAAAAAA',
      name: opts.name ?? 'Bash',
      input: opts.input ?? { command: 'echo ok' },
    });
  }
  const message: Record<string, unknown> = {
    type: 'assistant',
    session_id: FAKE_SESSION_ID,
    parent_tool_use_id: opts.parentToolUseId ?? null,
    uuid: 'b1c3a5dd-8a45-4724-aa20-cc9ed9d05032',
    message: {
      id: opts.messageId ?? 'msg_01AAAAAAAAAAAAAAAAAAAAAA',
      model: 'claude-haiku-5-5',
      role: 'assistant',
      content,
      usage: {
        input_tokens: 2,
        output_tokens: 16,
        cache_creation_input_tokens: 5282,
        cache_read_input_tokens: 0,
      },
    },
  };
  if (opts.agentId !== undefined) message.agent_id = opts.agentId;
  return message;
}

export function resultMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'result',
    subtype: 'success',
    session_id: FAKE_SESSION_ID,
    is_error: false,
    num_turns: 1,
    duration_ms: 1200,
    result: 'ok',
    total_cost_usd: 0.0003,
    uuid: 'c1c3a5dd-8a45-4724-aa20-cc9ed9d05032',
    ...overrides,
  };
}

// ------------------------------------------------------------------------------------- port

export interface MemoryPort extends HostPort {
  /** What the host sent, as the other side would receive it (structured clone). */
  readonly sent: HostMessage[];
  /** Delivers a raw command to the host. */
  deliver(raw: unknown): void;
  closed: boolean;
  /** Messages of one type. */
  of<T extends HostMessage['type']>(type: T): Extract<HostMessage, { type: T }>[];
}

export function createMemoryPort(): MemoryPort {
  const listeners: ((data: unknown) => void)[] = [];
  const sent: HostMessage[] = [];
  const port: MemoryPort = {
    sent,
    closed: false,
    postMessage: (message) => {
      sent.push(structuredClone(message) as HostMessage);
    },
    on: (_event, listener) => {
      listeners.push(listener);
    },
    close: () => {
      port.closed = true;
    },
    deliver: (raw) => {
      for (const listener of listeners) listener(structuredClone(raw));
    },
    of: <T extends HostMessage['type']>(type: T) =>
      sent.filter((m): m is Extract<HostMessage, { type: T }> => m.type === type),
  };
  return port;
}

/** Lets pending promise callbacks and zero-delay timers run. */
export async function flush(times = 5): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

// ----------------------------------------------------------------------------- in-process runtime

/** A `node:worker_threads` port seen as Electron's `MessagePortMain` (`{ data }` events). */
function asMainPort(port: MessagePort): WorkerMessagePort {
  return {
    postMessage: (message) => {
      port.postMessage(message);
    },
    on: (_event, listener) => {
      port.on('message', (data: unknown) => {
        listener({ data });
      });
      port.unref();
    },
    start: () => {
      port.start();
    },
    close: () => {
      port.close();
    },
  };
}

export interface InProcessChild extends HostChild {
  exitCode: number | undefined;
  worker: SessionHostWorker | undefined;
  killed: boolean;
}

export interface InProcessRuntime {
  readonly fork: ForkFn;
  readonly createChannel: () => HostChannel;
  readonly children: InProcessChild[];
  readonly forkCalls: ForkOptions[];
}

/**
 * Manager-facing runtime where each "utilityProcess" is the REAL host core (through the real `attachWorker` of
 * entry.ts) running in this process over `node:worker_threads` ports. `build(port, exit, attach)` creates the core
 * (`attach` is the validated attach message, e.g. with the main's `testSdk`); the core's `exit(code)` ends the fake
 * child.
 */
export function createInProcessRuntime(
  build: (port: HostPort, exit: (code: number) => void, attach: AttachMessage) => SessionHostWorker,
): InProcessRuntime {
  const children: InProcessChild[] = [];
  const forkCalls: ForkOptions[] = [];
  return {
    children,
    forkCalls,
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
    fork: (options) => {
      forkCalls.push(options);
      const exitListeners: ((code: number) => void)[] = [];
      const parentListeners: ((event: { data: unknown; ports: readonly unknown[] }) => void)[] = [];
      let port2: MessagePort | undefined;
      const child: InProcessChild = {
        exitCode: undefined,
        worker: undefined,
        killed: false,
        postMessage: (message, transfer) => {
          const raw = transfer?.[0] as MessagePort | undefined;
          port2 = raw;
          const ports = raw === undefined ? [] : [asMainPort(raw)];
          for (const l of parentListeners) l({ data: structuredClone(message), ports });
        },
        kill: () => {
          child.killed = true;
          emitExit(1);
          child.worker?.crash();
          return true;
        },
        on: (_event, listener) => {
          exitListeners.push(listener);
        },
      };
      const emitExit = (code: number): void => {
        if (child.exitCode !== undefined) return;
        child.exitCode = code;
        // Give the last messages time to cross the channel, as a real process exit does after its flush.
        setTimeout(() => {
          try {
            port2?.close();
          } catch {
            // closed
          }
          for (const l of exitListeners) l(code);
        }, 20);
      };
      void attachWorker({
        parentPort: { on: (_event, listener) => parentListeners.push(listener) },
        createWorker: (port, attach) => build(port, emitExit, attach),
      }).then((worker) => {
        child.worker = worker;
      });
      children.push(child);
      return child;
    },
  };
}
