// Fakes for the IPC tests: Electron slices, the data/control/host ports and a `setup()` that registers the IPC layer
// against them. Nothing here touches Electron, the real `~/.claude`, the real `%LOCALAPPDATA%` or the network.
import {
  createUuidV7Generator,
  ipcChannel,
  problem,
  type InvokeMethodName,
  type NormalizedEvent,
  type Result,
  type SubscribeMethodName,
  type UserActionEvent,
} from '@escritorio/contracts';
import { vi } from 'vitest';

import type { ControlApi, ControlApiEvent, ControlStateView } from '../control/api/control-api.ts';
import type { HooksConfig } from '../hooks-config/ports.ts';
import type { DataQueries, IngestedBatch, IngestStateView, SessionRow } from '../ingest/ports.ts';
import type { AppNotification, Notifier } from '../notifications/ports.ts';
import type { ApiKeyStore } from '../secrets/ports.ts';
import type { SessionHostBridge } from '../session-host-bridge.ts';
import type { SessionHostApi } from '../../session-host/api.ts';
import type { ManagerEvent, SessionInfo } from '../../session-host/manager.ts';
import type { SessionDocuments } from '../transcripts/ports.ts';
import {
  AppActionLineSchema,
  createAuditTrail,
  type AppActionLine,
  type AuditTrail,
} from './audit-trail.ts';
import { registerIpc } from './register.ts';
import type {
  BrowserWindowLike,
  IpcDeps,
  IpcFs,
  IpcInvokeEventLike,
  IpcInvokeListener,
  IpcLogRecord,
  IpcRegistration,
  MessageBoxOptionsLike,
  WebContentsLike,
  WebFrameLike,
} from './types.ts';

export const SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';
export const OTHER_SESSION = '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
export const PROJECT = '019a2b3c-4d5e-7f60-8a1b-2c3d4e5f6a7b';
export const AGENT = 'a7ef54b8dcf846b4e';
export const APP_ORIGIN = 'app://escritorio';
export const START_MS = Date.parse('2026-10-28T03:00:00.000Z');
export const SHA = 'c'.repeat(64);

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}

// ------------------------------------------------------------------------------------------ clock

export interface Clock {
  now: () => number;
  advance(ms: number): void;
}

export function fakeClock(start = START_MS): Clock {
  let t = start;
  return {
    now: () => t,
    advance: (ms) => {
      t += ms;
    },
  };
}

// ------------------------------------------------------------------------------------------ electron

export interface FakeWindow {
  readonly window: BrowserWindowLike;
  readonly webContents: WebContentsLike;
  readonly mainFrame: WebFrameLike;
  readonly sent: { channel: string; payload: unknown }[];
  setFocused(focused: boolean): void;
  destroy(): void;
}

export function fakeWindow(origin = APP_ORIGIN): FakeWindow {
  const mainFrame: WebFrameLike = { url: `${origin}/index.html`, processId: 4, routingId: 1 };
  const sent: { channel: string; payload: unknown }[] = [];
  let destroyed = false;
  let focused = true;
  const webContents: WebContentsLike = {
    mainFrame,
    isDestroyed: () => destroyed,
    send: (channel, ...args) => {
      sent.push({ channel, payload: args[0] });
    },
  };
  return {
    window: { webContents, isDestroyed: () => destroyed, isFocused: () => focused },
    webContents,
    mainFrame,
    sent,
    setFocused: (f) => {
      focused = f;
    },
    destroy: () => {
      destroyed = true;
    },
  };
}

export interface FakeIpcMain {
  readonly handlers: Map<string, IpcInvokeListener>;
  readonly removed: string[];
  handle(channel: string, listener: IpcInvokeListener): void;
  removeHandler(channel: string): void;
}

export function fakeIpcMain(): FakeIpcMain {
  const handlers = new Map<string, IpcInvokeListener>();
  const removed: string[] = [];
  return {
    handlers,
    removed,
    handle(channel, listener) {
      if (handlers.has(channel)) throw new Error('second handler');
      handlers.set(channel, listener);
    },
    removeHandler(channel) {
      handlers.delete(channel);
      removed.push(channel);
    },
  };
}

export interface FakeDialog {
  readonly messageBoxes: MessageBoxOptionsLike[];
  /** Response of the next message boxes (0 = confirm, 1 = cancel). Default: 0. */
  respond(...responses: number[]): void;
  /** Next folder picker answer. */
  pick(result: { canceled: boolean; filePaths: string[] }): void;
  readonly openDialogs: number;
  showMessageBox(
    window: BrowserWindowLike,
    options: MessageBoxOptionsLike,
  ): Promise<{ response: number }>;
  showOpenDialog(
    window: BrowserWindowLike,
    options: unknown,
  ): Promise<{ canceled: boolean; filePaths: string[] }>;
}

export function fakeDialog(): FakeDialog {
  const messageBoxes: MessageBoxOptionsLike[] = [];
  const queue: number[] = [];
  let picked = { canceled: true, filePaths: [] as string[] };
  let openDialogs = 0;
  return {
    messageBoxes,
    respond: (...r) => {
      queue.push(...r);
    },
    pick: (r) => {
      picked = r;
    },
    get openDialogs() {
      return openDialogs;
    },
    showMessageBox: (_w, options) => {
      messageBoxes.push(options);
      return Promise.resolve({ response: queue.shift() ?? 0 });
    },
    showOpenDialog: () => {
      openDialogs += 1;
      return Promise.resolve(picked);
    },
  };
}

// ------------------------------------------------------------------------------------------ ports

export function sessionRow(over: Partial<SessionRow> = {}): SessionRow {
  return {
    sessionId: SESSION,
    projectId: PROJECT,
    origin: 'external',
    status: 'active',
    title: 'Landing page',
    startedAt: iso(START_MS - 60_000),
    lastEventAt: iso(START_MS),
    activeAgents: 1,
    needsAttention: false,
    eventCount: 12,
    activeAgentTypes: ['techlead', 'backend-api'],
    ...over,
  };
}

export function event(over: Record<string, unknown> = {}): NormalizedEvent {
  const value: Record<string, unknown> = {
    event_id: '019a2b3c-4d5e-7f60-8a1b-000000000001',
    schema_version: 1,
    source: 'hook',
    session_id: SESSION,
    project_dir: null,
    kind: 'stop',
    ts: iso(START_MS),
    redact_version: 'r1',
    payload: {},
    ...over,
  };
  return value as unknown as NormalizedEvent;
}

const okR = <T>(data: T): Result<T> => ({ ok: true, data });

export interface FakeIngest {
  readonly queries: {
    [K in keyof DataQueries]-?: ReturnType<typeof vi.fn<NonNullable<DataQueries[K]>>>;
  };
  state: IngestStateView;
  getState: () => IngestStateView;
  onState: (l: (s: IngestStateView) => void) => () => void;
  onIngested: (l: (b: IngestedBatch) => void) => () => void;
  emitBatch(batch: IngestedBatch): void;
  emitState(state: IngestStateView): void;
  listeners(): number;
}

export function fakeIngest(): FakeIngest {
  const batchListeners = new Set<(b: IngestedBatch) => void>();
  const stateListeners = new Set<(s: IngestStateView) => void>();
  const queries = {
    listProjects: vi.fn<DataQueries['listProjects']>(() =>
      Promise.resolve(
        okR({
          items: [
            {
              projectId: PROJECT,
              name: 'escritorio',
              dir: 'C:\\repo',
              lastActivityAt: null,
              sessionCount: 1,
              activeSessionCount: 1,
            },
          ],
          nextCursor: null,
        }),
      ),
    ),
    listSessions: vi.fn<DataQueries['listSessions']>(() =>
      Promise.resolve(okR({ items: [sessionRow()], nextCursor: null })),
    ),
    getSession: vi.fn<DataQueries['getSession']>(() => Promise.resolve(okR(sessionRow()))),
    getSessionContext: vi.fn<DataQueries['getSessionContext']>(() =>
      Promise.resolve(
        okR({
          sessionId: SESSION,
          projectId: PROJECT,
          origin: 'external' as const,
          projectDir: 'C:\\repos\\loja',
          status: 'active' as const,
        }),
      ),
    ),
    listAgents: vi.fn<DataQueries['listAgents']>(() =>
      Promise.resolve(
        okR([
          { agentId: null, agentType: null, firstAt: iso(START_MS), lastAt: iso(START_MS) },
          {
            agentId: AGENT,
            agentType: 'backend-api',
            firstAt: iso(START_MS),
            lastAt: iso(START_MS),
          },
        ]),
      ),
    ),
    getSessionTimeline: vi.fn<DataQueries['getSessionTimeline']>(() =>
      Promise.resolve(okR({ items: [event()], nextCursor: null })),
    ),
    getReplaySnapshots: vi.fn<DataQueries['getReplaySnapshots']>(() =>
      Promise.resolve(
        okR({
          items: [
            {
              seq: 3,
              ts: iso(START_MS),
              eventId: '019a2b3c-4d5e-7f60-8a1b-000000000002',
              stateVersion: 1,
              state: { agents: [] },
            },
          ],
          nextCursor: null,
        }),
      ),
    ),
    getMetrics: vi.fn<DataQueries['getMetrics']>(() =>
      Promise.resolve({ ok: false, error: problem('NOT_FOUND') }),
    ),
    getLastAssistantMessage: vi.fn<DataQueries['getLastAssistantMessage']>(() =>
      Promise.resolve(okR(null)),
    ),
    getProjectDeletionInfo: vi.fn<DataQueries['getProjectDeletionInfo']>(() =>
      Promise.resolve(
        okR({ name: 'loja', sessionCount: 3, eventCount: 2048, databaseBytes: 5 * 1024 * 1024 }),
      ),
    ),
    deleteProject: vi.fn<DataQueries['deleteProject']>(() =>
      Promise.resolve(okR({ outcome: 'deleted' as const })),
    ),
    getAgentTaskId: vi.fn<NonNullable<DataQueries['getAgentTaskId']>>(() =>
      Promise.resolve(okR(null)),
    ),
  };
  const fake: FakeIngest = {
    queries,
    state: { ingest: 'live', pendingEvents: 0, lastEventAt: iso(START_MS), lastErrorCode: null },
    getState: () => fake.state,
    onState: (l) => {
      stateListeners.add(l);
      return () => {
        stateListeners.delete(l);
      };
    },
    onIngested: (l) => {
      batchListeners.add(l);
      return () => {
        batchListeners.delete(l);
      };
    },
    emitBatch: (b) => {
      for (const l of batchListeners) l(b);
    },
    emitState: (s) => {
      fake.state = s;
      for (const l of stateListeners) l(s);
    },
    listeners: () => batchListeners.size + stateListeners.size,
  };
  return fake;
}

export function fakeDocuments(): {
  [K in keyof SessionDocuments]: ReturnType<typeof vi.fn<SessionDocuments[K]>>;
} {
  return {
    getSessionBoard: vi.fn<SessionDocuments['getSessionBoard']>(() =>
      Promise.resolve(
        okR({
          outcome: 'available' as const,
          relativePath: 'docs/techlead/status.md',
          markdown: 'Onda 2 de 4',
          truncated: false,
          updatedAt: iso(START_MS),
          wave: { current: 2, total: 4 },
        }),
      ),
    ),
    getAgentReport: vi.fn<SessionDocuments['getAgentReport']>(() =>
      Promise.resolve(okR({ outcome: 'unavailable' as const, reason: 'no_file' as const })),
    ),
  };
}

type ControlFnName =
  'enqueueMessage' | 'pause' | 'resume' | 'stop' | 'stopSession' | 'resumeSession';

export interface FakeControl {
  readonly api: Omit<ControlApi, ControlFnName> & {
    [K in ControlFnName]: ReturnType<typeof vi.fn<ControlApi[K]>>;
  };
  state: ControlStateView;
  emit(e: ControlApiEvent): void;
  listeners(): number;
}

export function fakeControl(newId: () => string, clock: Clock): FakeControl {
  const listeners = new Set<(e: ControlApiEvent) => void>();
  const fake: FakeControl = {
    state: {
      server: 'up',
      pipeName: null,
      aclApplied: true,
      keyStatus: null,
      maxPauseMs: 565_000,
      targets: [],
      messages: [],
      stoppedSessions: [],
    },
    api: {
      enqueueMessage: vi.fn<ControlApi['enqueueMessage']>(() =>
        Promise.resolve({ ok: true, value: { messageId: newId(), status: 'queued' as const } }),
      ),
      pause: vi.fn<ControlApi['pause']>(() =>
        Promise.resolve({
          ok: true,
          value: {
            status: 'paused' as const,
            maxPauseMs: 565_000,
            expiresAt: iso(clock.now() + 60_000),
          },
        }),
      ),
      resume: vi.fn<ControlApi['resume']>(() =>
        Promise.resolve({ ok: true, value: { status: 'running' as const } }),
      ),
      stop: vi.fn<ControlApi['stop']>(() =>
        Promise.resolve({ ok: true, value: { outcome: 'stopped' as const } }),
      ),
      stopSession: vi.fn<ControlApi['stopSession']>(() =>
        Promise.resolve({ ok: true, value: { outcome: 'stopped' as const, cancelledMessages: 0 } }),
      ),
      resumeSession: vi.fn<ControlApi['resumeSession']>(() =>
        Promise.resolve({ ok: true, value: { outcome: 'resumed' as const } }),
      ),
      targetEnded: () => Promise.resolve({ ok: true, value: { failedMessageIds: [] } }),
      getState: () => fake.state,
      onEvent: (l) => {
        listeners.add(l);
        return () => {
          listeners.delete(l);
        };
      },
      dispose: () => Promise.resolve(),
    },
    emit: (e) => {
      for (const l of listeners) l(e);
    },
    listeners: () => listeners.size,
  };
  return fake;
}

export interface FakeHost {
  readonly bridge: SessionHostBridge;
  readonly api: { [K in keyof SessionHostApi]: ReturnType<typeof vi.fn<SessionHostApi[K]>> };
  readonly sessions: SessionInfo[];
  emit(e: ManagerEvent): void;
  listeners(): number;
}

export const HOSTED_ID = '019a2b3c-4d5e-7f60-8a1b-0000000000aa';

export function hostedInfo(over: Partial<SessionInfo> = {}): SessionInfo {
  return {
    hostedSessionId: HOSTED_ID,
    sessionId: SESSION,
    state: 'running',
    permissionMode: 'default',
    access: 'claude-login',
    startedAt: START_MS - 1_000,
    cwd: 'C:/Users/voce/projetos/loja',
    ...over,
  };
}

export function fakeHost(newId: () => string): FakeHost {
  const listeners = new Set<(e: ManagerEvent) => void>();
  const sessions: SessionInfo[] = [];
  const api = {
    start: vi.fn<SessionHostApi['start']>(() =>
      Promise.resolve(
        okR({
          hostedSessionId: HOSTED_ID,
          sessionId: null,
          claudeExecutablePath: 'C:\\x\\claude.exe',
        }),
      ),
    ),
    send: vi.fn<SessionHostApi['send']>(() =>
      Promise.resolve(okR({ messageId: newId(), status: 'queued' as const })),
    ),
    interrupt: vi.fn<SessionHostApi['interrupt']>(() =>
      Promise.resolve(okR({ interrupted: true, cancelledMessages: 0 })),
    ),
    answerQuestion: vi.fn<SessionHostApi['answerQuestion']>(() =>
      Promise.resolve(okR({ outcome: 'answered' as const })),
    ),
    answerPermission: vi.fn<SessionHostApi['answerPermission']>(() =>
      Promise.resolve(okR({ outcome: 'applied' as const })),
    ),
    setPermissionMode: vi.fn<SessionHostApi['setPermissionMode']>((input) =>
      Promise.resolve(okR({ outcome: 'applied' as const, mode: input.mode })),
    ),
    stop: vi.fn<SessionHostApi['stop']>(() =>
      Promise.resolve(okR({ outcome: 'stopped' as const })),
    ),
    pauseAgent: vi.fn<SessionHostApi['pauseAgent']>(() =>
      Promise.resolve(
        okR({
          status: 'paused' as const,
          maxPauseMs: 565_000,
          expiresAt: new Date(START_MS + 565_000).toISOString(),
        }),
      ),
    ),
    resumeAgent: vi.fn<SessionHostApi['resumeAgent']>(() =>
      Promise.resolve(okR({ status: 'running' as const, wasPaused: true })),
    ),
    stopAgent: vi.fn<SessionHostApi['stopAgent']>(() =>
      Promise.resolve(okR({ outcome: 'stopped' as const, denied: 0 })),
    ),
  };
  return {
    api,
    sessions,
    bridge: {
      api,
      subscribe: (l) => {
        listeners.add(l);
        return () => {
          listeners.delete(l);
        };
      },
      list: () => sessions,
      dispose: () => Promise.resolve(),
    },
    emit: (e) => {
      for (const l of listeners) l(e);
    },
    listeners: () => listeners.size,
  };
}

export function fakeApiKey(): {
  [K in keyof ApiKeyStore]: ReturnType<typeof vi.fn<ApiKeyStore[K]>>;
} {
  let configured = false;
  return {
    status: vi.fn<ApiKeyStore['status']>(() => Promise.resolve(okR({ configured }))),
    set: vi.fn<ApiKeyStore['set']>(() => {
      configured = true;
      return Promise.resolve(okR({ configured: true as const }));
    }),
    remove: vi.fn<ApiKeyStore['remove']>(() => {
      configured = false;
      return Promise.resolve(okR({ configured: false as const }));
    }),
    getApiKey: vi.fn<ApiKeyStore['getApiKey']>(() => Promise.resolve(null)),
  };
}

export function fakeHooks(): {
  [K in keyof HooksConfig]-?: ReturnType<typeof vi.fn<NonNullable<HooksConfig[K]>>>;
} {
  return {
    // USO-01: optional member of the port; the fake reports "nothing to do".
    reconcile: vi.fn<NonNullable<HooksConfig['reconcile']>>(() =>
      Promise.resolve(okR({ outcome: 'not_installed' as const })),
    ),
    status: vi.fn<HooksConfig['status']>(() =>
      Promise.resolve(okR({ state: 'not_installed' as const, version: null, issues: [] })),
    ),
    preview: vi.fn<HooksConfig['preview']>(() =>
      Promise.resolve(
        okR({
          settingsPath: 'C:\\Users\\test\\.claude\\settings.json',
          added: ['+ PreToolUse  escritorio-hook-ctl.exe ctl'],
          removed: [],
        }),
      ),
    ),
    install: vi.fn<HooksConfig['install']>(() =>
      Promise.resolve(okR({ backupCreated: true, backupFileName: 'settings.json.2026-10-28.bak' })),
    ),
    uninstall: vi.fn<HooksConfig['uninstall']>(() =>
      Promise.resolve(okR({ backupCreated: true, backupFileName: null })),
    ),
  };
}

export interface FakeNotifier {
  readonly notifier: Notifier;
  emitNotification(n: AppNotification): void;
  emitOpen(sessionId: string): void;
  listeners(): number;
}

export function fakeNotifier(): FakeNotifier {
  const n = new Set<(x: AppNotification) => void>();
  const o = new Set<(x: string) => void>();
  return {
    notifier: {
      observe: () => undefined,
      notifyInteraction: () => undefined,
      onNotification: (l) => {
        n.add(l);
        return () => {
          n.delete(l);
        };
      },
      onOpenSession: (l) => {
        o.add(l);
        return () => {
          o.delete(l);
        };
      },
      dispose: () => undefined,
    },
    emitNotification: (x) => {
      for (const l of n) l(x);
    },
    emitOpen: (x) => {
      for (const l of o) l(x);
    },
    listeners: () => n.size + o.size,
  };
}

/** In-memory filesystem for the sound settings (folder tests use a real temporary folder). */
export function memoryFs(): IpcFs & { files: Map<string, string> } {
  const files = new Map<string, string>();
  const missing = (): Promise<never> =>
    Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
  return {
    files,
    realpath: (p) => Promise.resolve(p),
    lstat: (p) =>
      files.has(p)
        ? Promise.resolve({
            isFile: () => true,
            isDirectory: () => false,
            isSymbolicLink: () => false,
            size: files.get(p)?.length ?? 0,
          })
        : missing(),
    readFile: (p) => {
      const v = files.get(p);
      return v === undefined ? missing() : Promise.resolve(new TextEncoder().encode(v));
    },
    readdir: () => Promise.resolve([]),
    writeFile: (p, data) => {
      files.set(p, data);
      return Promise.resolve();
    },
    rename: (from, to) => {
      const v = files.get(from);
      if (v === undefined) return missing();
      files.delete(from);
      files.set(to, v);
      return Promise.resolve();
    },
    mkdir: () => Promise.resolve(),
    rm: (p) => {
      files.delete(p);
      return Promise.resolve();
    },
  };
}

export interface FakeAudit {
  readonly trail: AuditTrail;
  /** `user_action` events handed to the ingestor (actions with a session). */
  readonly events: UserActionEvent[];
  /** Lines of the local record (actions without a session), validated with the strict schema. */
  readonly lines: AppActionLine[];
  /** Every record, in order: events and local lines. */
  all(): (UserActionEvent | AppActionLine)[];
}

/** The real trail (event building and validation) with in-memory sinks. */
export function fakeAudit(newId: () => string, now: () => number): FakeAudit {
  const events: UserActionEvent[] = [];
  const lines: AppActionLine[] = [];
  const all: (UserActionEvent | AppActionLine)[] = [];
  const trail = createAuditTrail({
    submit: (batch) => {
      events.push(...batch);
      all.push(...batch);
    },
    local: {
      append: (line) => {
        const parsed = AppActionLineSchema.parse(line);
        lines.push(parsed);
        all.push(parsed);
      },
      flush: () => Promise.resolve(),
    },
    newId,
    now,
    warn: () => undefined,
  });
  return { trail, events, lines, all: () => [...all] };
}

// ------------------------------------------------------------------------------------------ setup

export interface Harness {
  readonly reg: IpcRegistration;
  readonly deps: IpcDeps;
  readonly clock: Clock;
  readonly newId: () => string;
  readonly win: FakeWindow;
  readonly ipc: FakeIpcMain;
  readonly dialog: FakeDialog;
  readonly shell: { openExternal: ReturnType<typeof vi.fn<(url: string) => Promise<void>>> };
  readonly ingest: FakeIngest;
  readonly documents: ReturnType<typeof fakeDocuments>;
  readonly control: FakeControl;
  readonly host: FakeHost;
  readonly apiKey: ReturnType<typeof fakeApiKey>;
  readonly hooks: ReturnType<typeof fakeHooks>;
  readonly notifier: FakeNotifier;
  readonly audit: FakeAudit;
  readonly fs: IpcFs;
  readonly logs: IpcLogRecord[];
  readonly warnings: string[];
  /** Invokes a method as the renderer would (main frame of the main window), or with the given event. */
  call(
    method: InvokeMethodName,
    ...args: [input?: unknown, event?: IpcInvokeEventLike]
  ): Promise<unknown>;
  /** Payloads pushed on a channel, in order. */
  pushed(name: SubscribeMethodName): unknown[];
  readonly event: IpcInvokeEventLike;
}

export interface SetupOptions {
  readonly controlAvailable?: boolean;
  readonly hostAvailable?: boolean;
  readonly fs?: IpcFs;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly knownFolders?: readonly string[];
  readonly externalHostAllowlist?: readonly string[];
  readonly settingsDir?: string;
}

export function setup(options: SetupOptions = {}): Harness {
  const clock = fakeClock();
  const newId = createUuidV7Generator({ now: clock.now });
  const win = fakeWindow();
  const ipc = fakeIpcMain();
  const dialog = fakeDialog();
  const shell = { openExternal: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()) };
  const ingest = fakeIngest();
  const documents = fakeDocuments();
  const control = fakeControl(newId, clock);
  const host = fakeHost(newId);
  const apiKey = fakeApiKey();
  const hooks = fakeHooks();
  const notifier = fakeNotifier();
  const audit = fakeAudit(newId, clock.now);
  const fs = options.fs ?? memoryFs();
  const logs: IpcLogRecord[] = [];
  const warnings: string[] = [];
  const deps: IpcDeps = {
    ingest,
    documents,
    control: () => (options.controlAvailable === false ? undefined : control.api),
    sessionHost: () => (options.hostAvailable === false ? undefined : host.bridge),
    apiKey,
    hooks,
    notifier: notifier.notifier,
    audit: audit.trail,
    electron: { ipcMain: ipc, dialog, shell },
    getMainWindow: () => win.window,
    allowedOrigins: [APP_ORIGIN],
    settingsDir: options.settingsDir ?? 'C:\\fake-settings',
    electronSupport: 'supported',
    now: clock.now,
    newId,
    env: options.env ?? { USERPROFILE: 'C:\\Users\\nobody-test', WINDIR: 'C:\\Windows' },
    knownFolders: options.knownFolders ?? [],
    ...(options.externalHostAllowlist === undefined
      ? {}
      : { externalHostAllowlist: options.externalHostAllowlist }),
    log: (r) => logs.push(r),
    warn: (c) => warnings.push(c),
    fs,
    connectionPollMs: 1_000_000_000,
    hooksRefreshMs: 1_000_000_000,
  };
  const reg = registerIpc(deps);
  const event: IpcInvokeEventLike = { sender: win.webContents, senderFrame: win.mainFrame };
  return {
    reg,
    deps,
    clock,
    newId,
    win,
    ipc,
    dialog,
    shell,
    ingest,
    documents,
    control,
    host,
    apiKey,
    hooks,
    notifier,
    audit,
    fs,
    logs,
    warnings,
    event,
    call(method, ...args) {
      const listener = ipc.handlers.get(ipcChannel(method));
      if (listener === undefined) throw new Error(`no handler for ${method}`);
      const [input, ev] = args;
      return args.length === 0 ? listener(event) : listener(ev ?? event, input);
    },
    pushed(name) {
      return win.sent.filter((s) => s.channel === ipcChannel(name)).map((s) => s.payload);
    },
  };
}

/** Narrows an IPC answer for assertions. */
export function asResult(value: unknown): Result<Record<string, unknown>> {
  return value as Result<Record<string, unknown>>;
}

export function errorCode(value: unknown): string | undefined {
  const r = asResult(value);
  return r.ok ? undefined : r.error.code;
}

export function dataOf(value: unknown): Record<string, unknown> {
  const r = asResult(value);
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}`);
  return r.data;
}

/** Emits a pending interaction from the host and lets the 700 ms card lock pass. */
export function emitInteraction(
  h: Harness,
  over: Record<string, unknown> = {},
  opts: { age?: number } = {},
): Record<string, unknown> {
  const interaction = {
    requestId: '58e8f1b6-5b07-4fe5-ad8b-4256ca81d06b',
    toolUseId: 'toolu_01',
    sessionId: SESSION,
    agentId: null,
    kind: 'permission',
    toolName: 'Bash',
    input: { command: 'pnpm add zod' },
    inputSha256: SHA,
    sessionRule: { toolName: 'Bash', ruleContent: 'pnpm add:*' },
    createdAt: iso(h.clock.now()),
    expiresAt: iso(h.clock.now() + 30 * 60_000),
    ...over,
  };
  h.host.emit({
    hostedSessionId: HOSTED_ID,
    message: { v: 1, type: 'interaction', interaction } as ManagerEvent['message'],
  });
  h.clock.advance(opts.age ?? 800);
  return interaction;
}
