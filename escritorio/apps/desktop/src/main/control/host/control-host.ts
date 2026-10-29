// Utility-side runner: receives `init`, starts the ControlService, answers commands, forwards events and status.
// Transport-agnostic (`HostChannel`): the Electron entry wires a MessagePortMain, the integration harness wires the
// Node IPC channel of a child process. Every message received or sent is validated (port-protocol.ts); invalid input
// is dropped with a log code and never throws.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { PipeInUseError } from '../server/pipe-server.ts';
import {
  ControlServiceError,
  createControlService,
  type ControlService,
  type ControlServiceEvent,
  type ControlServiceOptions,
} from '../service/control-service.ts';
import { createJsonlLog, teeLogSinks, type JsonlLog } from '../service/jsonl-log.ts';
import type { AgentTarget, ControlLogSink } from '../shared/ports.ts';
import {
  COMMAND_RESULT_SCHEMAS,
  EXIT_FATAL,
  EXIT_INIT_INVALID,
  EXIT_OK,
  EXIT_PIPE_IN_USE,
  HostEventMessageSchema,
  HostResponseSchema,
  HostSnapshotMessageSchema,
  HostStatusSchema,
  parseHostCommand,
  parseHostInit,
  readCommandId,
  type CommandName,
  type HostCommand,
  type HostErrorCode,
  type HostInit,
} from './port-protocol.ts';

export interface HostChannel {
  post(message: unknown): void;
  onMessage(listener: (data: unknown) => void): void;
  /** The other side went away (port closed / IPC disconnected). */
  onClose(listener: () => void): void;
}

export interface ControlHostOptions {
  readonly channel: HostChannel;
  readonly exit: (code: number) => void;
  /** Extra log sink (tests); production writes only the JSONL file. */
  readonly log?: ControlLogSink | undefined;
  /** Install uncaughtException/unhandledRejection handlers (default true). */
  readonly processHandlers?: boolean | undefined;
  /** Overrides for tests (clock, collaborators). */
  readonly serviceOverrides?: Partial<Pick<ControlServiceOptions, 'now' | 'deps'>> | undefined;
}

export interface ControlHost {
  /** Resolves once the service is up (or the host exited). */
  readonly ready: Promise<void>;
}

const DOMAIN_ERRORS: ReadonlySet<string> = new Set([
  'text_empty',
  'text_too_long',
  'target_stopped',
  'queue_full',
  'block_too_large',
  'duration_invalid',
]);

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code;
    if (typeof code === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(code)) return code;
  }
  return 'error';
}

/** Starts a host on an `init` message already received by the entry. */
export function startControlHost(rawInit: unknown, opts: ControlHostOptions): ControlHost {
  const { channel } = opts;
  let fileLog: JsonlLog | undefined;
  let service: ControlService | undefined;
  let exiting = false;
  /** Read through a function: `exiting` changes while the startup awaits. */
  const isExiting = (): boolean => exiting;

  const logRef: { sink: ControlLogSink } = { sink: teeLogSinks(opts.log) };
  const log = (status: string, code?: string): void => {
    logRef.sink({ ts: new Date().toISOString(), status, ...(code === undefined ? {} : { code }) });
  };

  /** Validates and posts; a message that fails its own schema is dropped (a bug here must not leak data). */
  function post(schema: { safeParse(v: unknown): { success: boolean } }, message: unknown): void {
    if (!schema.safeParse(message).success) {
      log('host-outgoing-invalid');
      return;
    }
    try {
      channel.post(message);
    } catch {
      log('host-post-failed');
    }
  }

  async function exit(code: number): Promise<void> {
    if (exiting) return;
    exiting = true;
    try {
      await service?.close();
    } catch {
      // ignore: exiting anyway
    }
    try {
      await fileLog?.close();
    } catch {
      // ignore
    }
    opts.exit(code);
  }

  if (opts.processHandlers ?? true) {
    process.on('uncaughtException', (error) => {
      log('uncaught-exception', errorCode(error));
      void exit(EXIT_FATAL);
    });
    process.on('unhandledRejection', (error) => {
      log('unhandled-rejection', errorCode(error));
      void exit(EXIT_FATAL);
    });
  }

  const init: HostInit | null = parseHostInit(rawInit);
  if (init === null) {
    log('init-invalid');
    post(HostStatusSchema, { type: 'status', server: 'failed', code: 'init_invalid' });
    void exit(EXIT_INIT_INVALID);
    return { ready: Promise.resolve() };
  }

  // ------------------------------------------------------------------ snapshot pushes (coalesced)
  let snapshotQueued = false;
  function pushSnapshot(): void {
    if (service === undefined) return;
    try {
      post(HostSnapshotMessageSchema, { type: 'snapshot', snapshot: service.snapshot() });
    } catch {
      log('snapshot-failed');
    }
  }
  function onChange(): void {
    if (snapshotQueued) return;
    snapshotQueued = true;
    setImmediate(() => {
      snapshotQueued = false;
      pushSnapshot();
    });
  }
  function onEvent(event: ControlServiceEvent): void {
    post(HostEventMessageSchema, { type: 'event', event });
  }

  // ------------------------------------------------------------------ commands
  function respondOk(id: number, cmd: CommandName, value: unknown): void {
    if (!COMMAND_RESULT_SCHEMAS[cmd].safeParse(value).success) {
      log('host-result-invalid');
      respondError(id, 'internal');
      return;
    }
    post(HostResponseSchema, { type: 'response', id, ok: true, value });
  }
  function respondError(id: number, error: HostErrorCode): void {
    post(HostResponseSchema, { type: 'response', id, ok: false, error });
  }

  async function run(command: HostCommand, svc: ControlService): Promise<void> {
    const { id } = command;
    const target = (args: {
      target: { sessionId: string; agentId: string | null };
    }): AgentTarget => ({
      sessionId: args.target.sessionId,
      agentId: args.target.agentId,
    });
    switch (command.cmd) {
      case 'enqueueMessage': {
        const r = await svc.enqueueMessage(target(command.args), command.args.text);
        if (r.ok)
          respondOk(id, 'enqueueMessage', {
            messageId: r.value.messageId,
            contentSha256: r.value.contentSha256,
          });
        else respondError(id, DOMAIN_ERRORS.has(r.error) ? r.error : 'internal');
        return;
      }
      case 'pause': {
        const r = await svc.pause(target(command.args), command.args.durationMs);
        if (r.ok) respondOk(id, 'pause', { endsAt: r.value.endsAt });
        else respondError(id, DOMAIN_ERRORS.has(r.error) ? r.error : 'internal');
        return;
      }
      case 'resume': {
        const r = await svc.resume(target(command.args));
        respondOk(id, 'resume', { wasPaused: r.wasPaused, released: r.released });
        return;
      }
      case 'stop': {
        const r = await svc.stop(target(command.args));
        respondOk(id, 'stop', {
          alreadyStopped: r.alreadyStopped,
          cancelledMessageIds: [...r.cancelledMessageIds],
        });
        return;
      }
      case 'stopSession': {
        const r = await svc.stopSession(command.args.sessionId);
        respondOk(id, 'stopSession', {
          alreadyStopped: r.alreadyStopped,
          cancelledMessageIds: [...r.cancelledMessageIds],
        });
        return;
      }
      case 'resumeSession': {
        const r = await svc.resumeSession(command.args.sessionId);
        respondOk(id, 'resumeSession', { wasStopped: r.wasStopped });
        return;
      }
      case 'targetEnded': {
        const r = await svc.targetEnded(target(command.args));
        respondOk(id, 'targetEnded', { failedMessageIds: [...r.failedMessageIds] });
        return;
      }
      case 'snapshot':
        respondOk(id, 'snapshot', svc.snapshot());
        return;
      case 'shutdown':
        respondOk(id, 'shutdown', {});
        await exit(EXIT_OK);
        return;
    }
  }

  function onMessage(data: unknown): void {
    const command = parseHostCommand(data);
    if (command === null) {
      log('command-invalid');
      const id = readCommandId(data);
      if (id !== null) respondError(id, 'invalid_command');
      return;
    }
    const svc = service;
    if (svc === undefined || exiting) {
      if (command.cmd === 'shutdown') {
        void exit(EXIT_OK);
        return;
      }
      respondError(command.id, 'shutting_down');
      return;
    }
    run(command, svc).catch((error: unknown) => {
      const code =
        error instanceof ControlServiceError && error.code === 'persist_failed'
          ? 'persist_failed'
          : error instanceof ControlServiceError && error.code === 'closed'
            ? 'shutting_down'
            : 'internal';
      log('command-failed', errorCode(error));
      respondError(command.id, code);
    });
  }

  channel.onMessage(onMessage);
  channel.onClose(() => {
    log('channel-closed');
    void exit(EXIT_OK);
  });

  // ------------------------------------------------------------------ start
  const ready = (async () => {
    const stateDir = path.join(init.dataDir, 'control');
    try {
      await mkdir(stateDir, { recursive: true });
      if (init.options.fileLog ?? true) {
        await mkdir(path.join(init.dataDir, 'logs'), { recursive: true });
        fileLog = createJsonlLog({ file: path.join(init.dataDir, 'logs', 'control.jsonl') });
        logRef.sink = teeLogSinks(fileLog.sink, opts.log);
      }
    } catch (error) {
      log('data-dir-failed', errorCode(error));
    }
    try {
      service = await createControlService({
        pipeName: init.pipeName,
        key: init.key,
        stateDir,
        onEvent,
        onChange,
        log: logRef.sink,
        userSid: init.options.userSid,
        restrictAcl: init.options.restrictAcl,
        maxPauseMs: init.options.maxPauseMs,
        clientMaxWaitMs: init.options.clientMaxWaitMs,
        releaseMarginMs: init.options.releaseMarginMs,
        ...(opts.serviceOverrides ?? {}),
      });
    } catch (error) {
      if (error instanceof PipeInUseError) {
        log('pipe-in-use');
        post(HostStatusSchema, { type: 'status', server: 'pipe_in_use', pipeName: init.pipeName });
        await exit(EXIT_PIPE_IN_USE);
      } else {
        log('service-start-failed', errorCode(error));
        post(HostStatusSchema, { type: 'status', server: 'failed', code: errorCode(error) });
        await exit(EXIT_FATAL);
      }
      return;
    }
    // The pipe server keeps its own copy of the key: wipe the one that came in `init`.
    init.key.fill(0);
    if (isExiting()) {
      await service.close();
      return;
    }
    const status = service.status;
    post(HostStatusSchema, {
      type: 'status',
      server: 'up',
      pipeName: status.pipeName,
      aclApplied: status.aclApplied,
      maxPauseMs: status.maxPauseMs,
    });
    pushSnapshot();
  })();

  return { ready };
}
