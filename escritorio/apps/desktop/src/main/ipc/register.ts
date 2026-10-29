// Public entry of the IPC layer (O2-BE-03c.1): `registerIpc(deps)` registers one `ipcMain.handle` per `invoke` method
// of IPC_CONTRACT and wires the pushes; `dispose()` removes all of it. The renderer is untrusted (XSS possible): every
// call goes through the same dispatcher, in this order, and nothing runs before the checks pass:
//   1. sender (SR-074)  2. input, strict zod (SR-075)  3. rate limit / one-at-a-time (SR-039)
//   4. handler (native confirmation inside, REC-13/SR-076)  5. output, validated with the contract
// Errors are RFC 9457 problems with `instance = urn:escritorio:request:<uuid>`, without stack, path or received value.
// The log gets only `{ method, code, durationMs }`.
import {
  EmptyInputSchema,
  IPC_CONTRACT,
  IPC_METHOD_NAMES,
  isHostedHookDuplicate,
  ipcChannel,
  resultSchema,
  toIngestErrorCode,
  type IngestErrorCode,
  type InvokeMethodName,
  type Problem,
  type Result,
} from '@escritorio/contracts';

import type { ControlApi, ControlApiEvent } from '../control/api/control-api.ts';
import type { HooksState } from '../hooks-config/ports.ts';
import type { SessionHostBridge } from '../session-host-bridge.ts';
import type { ManagerEvent } from '../../session-host/manager.ts';
import { createConfirm, createDialogGate } from './confirm.ts';
import {
  createLabels,
  createMessageStatusCache,
  type ConnectionState,
  type HostedMeta,
  type IpcContext,
} from './context.ts';
import { catalogProblem, fieldErrors, finalizeProblem } from './errors.ts';
import { createFolderTokens } from './folders.ts';
import { createHandlers } from './handlers.ts';
import { createInteractionRegistry } from './interactions.ts';
import { createLimiter, type LimitScope } from './limits.ts';
import { nodeFs } from './node-fs.ts';
import { createPusher } from './push.ts';
import { checkSender } from './sender.ts';
import { createSoundSettingsStore } from './sound-settings.ts';
import type {
  BrowserWindowLike,
  IpcDeps,
  IpcInvokeEventLike,
  IpcLogRecord,
  IpcRegistration,
} from './types.ts';

/** USO-09: the notice of an expired pause of a hosted agent (the same text as `NOTICE_MESSAGES.pause_auto_released`). */
export const PAUSE_AUTO_RELEASED_TEXT = 'Pausa encerrada: liberado automaticamente.';

export type { IpcDeps, IpcRegistration } from './types.ts';

export const DEFAULT_CONNECTION_POLL_MS = 2_000;
export const DEFAULT_HOOKS_REFRESH_MS = 5 * 60_000;
/** `onSessionsChanged` groups ids for this long. */
export const SESSIONS_CHANGED_DEBOUNCE_MS = 250;
const MAX_SESSION_IDS = 1_000;

/** The `invoke` methods of the contract, from the table itself (never a list by hand). */
export const INVOKE_METHODS: readonly InvokeMethodName[] = IPC_METHOD_NAMES.filter(
  (name): name is InvokeMethodName => IPC_CONTRACT[name].kind === 'invoke',
);

type AnyHandler = (input: unknown) => Promise<Result<unknown>>;

function unref(timer: ReturnType<typeof setTimeout>): void {
  (timer as { unref?: () => void }).unref?.();
}

export function registerIpc<W extends BrowserWindowLike>(depsIn: IpcDeps<W>): IpcRegistration {
  const deps: IpcDeps = depsIn;
  const now = deps.now;
  const counters = new Map<string, number>();
  const count = (code: string): void => {
    counters.set(code, (counters.get(code) ?? 0) + 1);
  };
  const warn =
    deps.warn ??
    ((code: string) => {
      console.warn(`[ipc] ${code}`);
    });
  const log =
    deps.log ??
    ((r: IpcLogRecord) => {
      if (r.code !== 'OK') console.warn(`[ipc] ${r.method} ${r.code} ${String(r.durationMs)}ms`);
    });
  const fs = deps.fs ?? nodeFs;
  const gate = createDialogGate();
  const pusher = createPusher({ getMainWindow: deps.getMainWindow, count });
  const hosted = new Map<string, HostedMeta>();
  const hostedSession = (sessionId: string) =>
    deps
      .sessionHost()
      ?.list()
      .find((s) => s.sessionId === sessionId);

  let disposed = false;
  let hooksState: HooksState = 'not_installed';
  let lastConnection: string | null = null;

  function connectionState(): ConnectionState {
    let ingest: ConnectionState['ingest'] = 'stopped';
    let lastEventAt: string | null = null;
    let pendingEvents = 0;
    let lastErrorCode: IngestErrorCode | null = null;
    try {
      const s = deps.ingest.getState();
      ingest = s.ingest;
      lastEventAt = s.lastEventAt;
      pendingEvents = Number.isFinite(s.pendingEvents)
        ? Math.max(0, Math.floor(s.pendingEvents))
        : 0;
      // v1.3: closed list only (AUT-R1-i2); a code the contract does not know crosses as `null`.
      lastErrorCode = toIngestErrorCode(s.lastErrorCode);
      if (lastErrorCode === null && s.lastErrorCode !== null) count('ingest_error_code_unknown');
    } catch {
      count('ingest_state_failed');
    }
    let server: string | undefined;
    try {
      server = deps.control()?.getState().server;
    } catch {
      count('control_state_failed');
    }
    return {
      ingest,
      controlServer: server === 'up' ? 'up' : 'down',
      hooks: hooksState,
      lastEventAt,
      pendingEvents,
      electronSupport: deps.electronSupport,
      lastErrorCode,
    };
  }

  function checkConnection(): void {
    if (disposed) return;
    const state = connectionState();
    const key = JSON.stringify(state);
    if (key === lastConnection) return;
    const first = lastConnection === null;
    lastConnection = key;
    if (!first) pusher.push('onConnectionState', state);
  }

  async function refreshHooks(): Promise<void> {
    try {
      const r = await deps.hooks.status();
      if (r.ok) hooksState = r.data.state;
      else count('hooks_status_failed');
    } catch {
      count('hooks_status_failed');
    }
    checkConnection();
  }

  const ctx: IpcContext = {
    deps,
    now,
    newId: deps.newId,
    warn,
    env: deps.env ?? process.env,
    fs,
    gate,
    confirm: createConfirm({
      dialog: deps.electron.dialog,
      getMainWindow: deps.getMainWindow,
      gate,
      warn,
    }),
    limiter: createLimiter(now),
    interactions: createInteractionRegistry(now),
    folderTokens: createFolderTokens(now, deps.newId),
    sound: createSoundSettingsStore({ fs, dir: deps.settingsDir, newId: deps.newId, warn }),
    hosted,
    pusher,
    audit: deps.audit,
    ...createMessageStatusCache(),
    hooksState: () => hooksState,
    setHooksState: (state) => {
      hooksState = state;
      checkConnection();
    },
    refreshHooks,
    connectionState,
    checkConnection,
    count,
    hostedSession,
    ...createLabels(deps, hosted, hostedSession),
  };

  const handlers = createHandlers(ctx);

  // ------------------------------------------------------------------------------------ dispatcher

  async function dispatch(
    method: InvokeMethodName,
    event: IpcInvokeEventLike,
    raw: unknown,
  ): Promise<unknown> {
    const started = now();
    const requestId = deps.newId();
    let code = 'OK';
    const reject = (p: Problem): Result<never> => {
      code = p.code;
      return { ok: false, error: p };
    };
    try {
      if (disposed) return reject(catalogProblem('HOST_UNAVAILABLE', requestId));
      const verdict = checkSender(event, deps.getMainWindow(), deps.allowedOrigins);
      if (verdict !== 'ok') {
        count(`sender_${verdict}`);
        return reject(catalogProblem('SENDER_REJECTED', requestId));
      }
      const spec = IPC_CONTRACT[method];
      const input = raw === undefined && spec.input === EmptyInputSchema ? {} : raw;
      let parsed: ReturnType<typeof spec.input.safeParse> | null;
      try {
        parsed = spec.input.safeParse(input);
      } catch {
        parsed = null;
      }
      if (parsed === null) return reject(catalogProblem('VALIDATION_FAILED', requestId));
      if (!parsed.success) {
        return reject(
          catalogProblem('VALIDATION_FAILED', requestId, { errors: fieldErrors(parsed.error) }),
        );
      }
      const ticket = ctx.limiter.acquire(spec.rateLimit, parsed.data as LimitScope);
      if (ticket.verdict === 'rate_limited')
        return reject(catalogProblem('RATE_LIMITED', requestId));
      if (ticket.verdict === 'in_progress')
        return reject(catalogProblem('OPERATION_IN_PROGRESS', requestId));
      let result: Result<unknown>;
      try {
        result = await (handlers[method] as AnyHandler)(parsed.data);
      } finally {
        ticket.release();
      }
      if (!result.ok) return reject(finalizeProblem(result.error, requestId));
      const out = resultSchema(spec.output).safeParse(result);
      if (!out.success) {
        count(`output_invalid:${method}`);
        return reject(catalogProblem('INTERNAL_ERROR', requestId));
      }
      return out.data;
    } catch {
      count('handler_threw');
      return reject(catalogProblem('INTERNAL_ERROR', requestId));
    } finally {
      count(code);
      try {
        log({ method, code, durationMs: Math.max(0, now() - started) });
      } catch {
        // a failing log sink never breaks a call
      }
    }
  }

  const { ipcMain } = deps.electron;
  const channels: string[] = [];
  for (const method of INVOKE_METHODS) {
    const channel = ipcChannel(method);
    ipcMain.handle(channel, (event, ...args) => dispatch(method, event, args[0]));
    channels.push(channel);
  }

  // ------------------------------------------------------------------------------------ pushes

  const unsubscribes: (() => void)[] = [];
  const pendingSessions = new Set<string>();
  let sessionsTimer: ReturnType<typeof setTimeout> | null = null;

  function flushSessions(): void {
    sessionsTimer = null;
    if (disposed || pendingSessions.size === 0) return;
    const ids = [...pendingSessions];
    pendingSessions.clear();
    for (let i = 0; i < ids.length; i += MAX_SESSION_IDS) {
      pusher.push('onSessionsChanged', { sessionIds: ids.slice(i, i + MAX_SESSION_IDS) });
    }
  }

  function sessionsChanged(ids: readonly string[]): void {
    for (const id of ids) pendingSessions.add(id);
    if (sessionsTimer === null && pendingSessions.size > 0) {
      sessionsTimer = setTimeout(flushSessions, SESSIONS_CHANGED_DEBOUNCE_MS);
      unref(sessionsTimer);
    }
  }

  function guard<A extends unknown[]>(
    code: string,
    fn: (...args: A) => void,
  ): (...args: A) => void {
    return (...args) => {
      if (disposed) return;
      try {
        fn(...args);
      } catch {
        count(code);
        warn(code);
      }
    };
  }

  unsubscribes.push(
    deps.ingest.onIngested(
      guard('ingested_listener_failed', (batch) => {
        // R29: the hook copies of the main-thread lifecycle of a hosted session stay out of the live push (the
        // database hides them on read too): the SDK stream already brought them.
        pusher.pushEvents(
          batch.events.filter(
            (e) => !(isHostedHookDuplicate(e) && ctx.hostedSession(e.session_id) !== undefined),
          ),
        );
        sessionsChanged(batch.sessionIds);
        checkConnection();
      }),
    ),
    deps.ingest.onState(
      guard('ingest_state_listener_failed', () => {
        checkConnection();
      }),
    ),
    deps.notifier.onNotification(
      guard('notification_listener_failed', (n) => {
        pusher.pushUntrusted('onNotification', { ...n });
      }),
    ),
    deps.notifier.onOpenSession(
      guard('open_session_listener_failed', (sessionId) => {
        pusher.push('onOpenSession', { sessionId });
      }),
    ),
  );

  const onControlEvent = guard('control_listener_failed', (e: ControlApiEvent) => {
    switch (e.type) {
      case 'notice':
        pusher.pushUntrusted('onControlNotice', e.notice);
        if (e.notice.kind === 'pause_auto_released') {
          pusher.push('onControlState', {
            sessionId: e.notice.target.sessionId,
            agentId: e.notice.target.agentId,
            state: 'running',
            pausedUntil: null,
          });
        }
        checkConnection();
        return;
      case 'message_status':
        ctx.rememberStatus(e.payload);
        pusher.push('onMessageStatus', e.payload);
        return;
      case 'user_action':
        // Forwarded to the ingestor by the runtime composition (front .3), not here. R29: the stop of a whole session
        // lifted (the "Retomar" or a new prompt of the user) shows at once in the renderer.
        if (
          e.event.action === 'resume' &&
          e.event.outcome === 'applied' &&
          e.event.agent_id === undefined &&
          (e.event.payload as { scope?: unknown }).scope === 'session'
        ) {
          pusher.push('onControlState', {
            sessionId: e.event.session_id,
            agentId: null,
            state: 'running',
            pausedUntil: null,
          });
        }
        return;
    }
  });

  function closeHostedInteractions(hostedSessionId: string): void {
    for (const entry of ctx.interactions.dropSession(hostedSessionId)) {
      pusher.push('onInteractionResolved', {
        requestId: entry.interaction.requestId,
        sessionId: entry.interaction.sessionId,
        outcome: 'session_closed',
      });
    }
  }

  const onHostEvent = guard('host_listener_failed', (e: ManagerEvent) => {
    const m = e.message;
    switch (m.type) {
      case 'interaction':
        if (
          ctx.interactions.add({
            interaction: m.interaction,
            hostedSessionId: e.hostedSessionId,
            receivedAt: now(),
          })
        ) {
          pusher.push('onInteractionRequest', m.interaction);
        } else {
          count('interaction_ignored');
        }
        return;
      case 'interaction_resolved': {
        const answered = m.resolved.outcome === 'answered' || m.resolved.outcome === 'denied';
        ctx.interactions.resolve(m.resolved.requestId, answered ? 'answered' : 'closed');
        pusher.push('onInteractionResolved', m.resolved);
        return;
      }
      case 'message_status':
        ctx.rememberStatus(m.status);
        pusher.push('onMessageStatus', m.status);
        return;
      case 'control_released': {
        // USO-09: the pause of a hosted agent ran out in its host; the same notice and state as the control channel.
        const sessionId = attachedHost
          ?.list()
          .find((s) => s.hostedSessionId === e.hostedSessionId)?.sessionId;
        if (sessionId === undefined || sessionId === null) {
          count('control_released_unknown_session');
          return;
        }
        const target = { sessionId, agentId: m.agentId };
        pusher.pushUntrusted('onControlNotice', {
          kind: 'pause_auto_released',
          target,
          at: m.at,
          message: PAUSE_AUTO_RELEASED_TEXT,
        });
        pusher.push('onControlState', { ...target, state: 'running', pausedUntil: null });
        return;
      }
      case 'started':
        sessionsChanged([m.sessionId]);
        return;
      case 'status':
        if (m.state === 'ended' || m.state === 'stopped')
          closeHostedInteractions(e.hostedSessionId);
        return;
      case 'exited':
      case 'fatal':
        closeHostedInteractions(e.hostedSessionId);
        return;
      default:
        return;
    }
  });

  // The control API and the session host may appear after registration (async init): attach when they do.
  let attachedControl: ControlApi | undefined;
  let attachedHost: SessionHostBridge | undefined;
  function attach(): void {
    if (disposed) return;
    const control = deps.control();
    if (control !== undefined && control !== attachedControl) {
      attachedControl = control;
      unsubscribes.push(control.onEvent(onControlEvent));
    }
    const host = deps.sessionHost();
    if (host !== undefined && host !== attachedHost) {
      attachedHost = host;
      unsubscribes.push(host.subscribe(onHostEvent));
    }
  }

  attach();
  checkConnection();
  void refreshHooks();

  const pollTimer = setInterval(() => {
    attach();
    checkConnection();
  }, deps.connectionPollMs ?? DEFAULT_CONNECTION_POLL_MS);
  unref(pollTimer);
  const hooksTimer = setInterval(() => {
    void refreshHooks();
  }, deps.hooksRefreshMs ?? DEFAULT_HOOKS_REFRESH_MS);
  unref(hooksTimer);

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(pollTimer);
      clearInterval(hooksTimer);
      if (sessionsTimer !== null) clearTimeout(sessionsTimer);
      for (const channel of channels) {
        try {
          ipcMain.removeHandler(channel);
        } catch {
          count('remove_handler_failed');
        }
      }
      for (const off of unsubscribes.splice(0)) {
        try {
          off();
        } catch {
          count('unsubscribe_failed');
        }
      }
    },
    stats() {
      return Object.freeze(Object.fromEntries(counters));
    },
    notifySessionsChanged(sessionIds) {
      if (disposed) return;
      sessionsChanged(sessionIds);
    },
  };
}
