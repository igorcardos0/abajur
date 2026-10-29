// Composition of the main runtime (O2-BE-03c.3): builds and wires the ingestor, the transcript reader, the session
// documents, the API key store, the hooks configuration, the notifier, the session host bridge and the IPC layer.
// Electron is injected (`RuntimeElectron`): this module never imports it, so the E2E runs it in plain Node with fakes.
// The production adapter is runtime-electron.ts.
//
// Order (SR-065: the stored key is a known secret of the redact BEFORE the first event is ingested and before any
// hosted session):
//   1. API key store `open()`                 4. notifier (fed by the ingestor and by the host)
//   2. ingestor `start()`                     5. control `user_action` -> ingestor (`app`)
//   3. transcripts + session documents        6. session host bridge (`event` -> ingestor `sdk`, cards -> notifier)
//   7. audit trail (ingestor `app` + `<dataDir>/audit/app-actions.jsonl`), hooks configuration with its start-up
//      `reconcile` (USO-01, awaited with a 5 s ceiling) and `registerIpc` with every dependency
// Whatever fails becomes `warn('<code>')` (no data) and the app keeps what came up: a failed host => HOST_UNAVAILABLE
// for hosted sessions, a failed ingestor => its queries answer with problems, and so on.
//
// `dispose()` is the single, idempotent shutdown: IPC registration, host bridge (denies pending cards, SR-095), transcript
// reader (drains: its checkpoint covers only what the ingestor confirmed, QA-240), notifier, the last "needs you" writes
// (QA-230), ingestor (flush + checkpoint + `close()` with `PRAGMA optimize`). It is called off the window-close path
// (runtime-electron.ts) and each step has its own time limit.
import path from 'node:path';

import { problem, type Result, type Unsubscribe } from '@escritorio/contracts';
import { registerKnownSecret, unregisterKnownSecret } from '@escritorio/core/redact';

import type { ControlApi } from '../control/api/control-api.ts';
import { attachDeliveryConfirmer } from '../control/api/delivery-confirm.ts';
import { attachPromptResume } from '../control/api/prompt-resume.ts';
import { createHooksConfig } from '../hooks-config/index.ts';
import type { HooksConfig } from '../hooks-config/ports.ts';
import { createIngestService } from '../ingest/index.ts';
import type { IngestService, KnownSecret } from '../ingest/ports.ts';
import {
  createNotifier,
  type NotificationFactoryLike,
  type NotifierImpl,
} from '../notifications/index.ts';
import { createApiKeyStore, type ApiKeyStoreImpl, type SafeStorageLike } from '../secrets/index.ts';
import type { SessionHostBridge } from '../session-host-bridge.ts';
import type { Logger } from '../../session-host/logger.ts';
import type { ManagerEvent } from '../../session-host/manager.ts';
import { createSessionDocuments, createTranscriptReader } from '../transcripts/index.ts';
import type { SessionDocuments, TranscriptReader } from '../transcripts/ports.ts';
import { createAppActionLog, createAuditTrail, type AuditTrail } from './audit-trail.ts';
import { createEndedTargetRelay } from './ended-targets.ts';
import { createNeedsAttention } from './needs-attention.ts';
import { registerIpc } from './register.ts';
import type { BrowserWindowLike, IpcElectron, IpcLogRecord, IpcRegistration } from './types.ts';

/** Marker type of the API key in the redact (`[REDACTED:chave_api]`). */
const API_KEY_SECRET_TYPE = 'chave_api';

export interface RuntimeElectron<
  W extends BrowserWindowLike = BrowserWindowLike,
> extends IpcElectron<W> {
  readonly safeStorage: SafeStorageLike;
  /** `null` = Windows notifications unsupported (only the in-app push). */
  readonly notifications: NotificationFactoryLike | null;
}

export interface RuntimeOptions<W extends BrowserWindowLike = BrowserWindowLike> {
  /** `%LOCALAPPDATA%\Escritorio` (`resolveControlDataDir`), a temporary folder in tests. */
  readonly dataDir: string;
  /**
   * USO-01: `%USERPROFILE%\.abajur` (`resolveHooksDataPaths`), a temporary folder in tests: the spool and the control
   * key of the hooks, outside the AppData that MSIX virtualises. Required: a runtime that forgot it would read only the
   * old spool, which the hooks of Claude Desktop never reach.
   */
  readonly hooksDir: string;
  /** USO-01: `%LOCALAPPDATA%\Packages` (spools left in MSIX packages, imported once); absent = no import. */
  readonly packagesDir?: string;
  /** Default `<dataDir>\escritorio.db`. */
  readonly databasePath?: string;
  /** Folder of the SQL migrations (the bundled default of @escritorio/db points at an empty folder, see the report). */
  readonly migrationsDir?: string;
  /** `worker` (production) or `inline`; `worker` without an existing `workerPath` falls back to inline + warning. */
  readonly ingestMode: 'worker' | 'inline';
  readonly workerPath?: string;
  /** `CLAUDE_CONFIG_DIR` or `%USERPROFILE%\.claude`. Only READ (transcripts under `projects\`). */
  readonly claudeConfigDir: string;
  /** `null` when the paths could not be resolved (every hooks call then answers with a problem). */
  readonly hooks: {
    readonly settingsPath: string;
    readonly binDir: string;
    /** QA-210: the app's own copy of the executables, to repair a tampered `binDir` (default: none). */
    readonly sourceDir?: string;
    /** `process.execPath`: the image the control hook accepts as the pipe server. */
    readonly appExePath: string;
    /** `app.isPackaged`: picks the text of the `HOOKS_BINARIES_MISSING` problem (reinstall vs. build commands). */
    readonly packaged?: boolean;
  } | null;
  /** Test seam: this hooks configuration instead of the one built from `hooks` (`createHooksConfig`). */
  readonly hooksConfig?: HooksConfig;
  readonly electron: RuntimeElectron<W>;
  readonly getMainWindow: () => W | null;
  /** Main window visible, not minimized and focused (notifications: toast in the app vs. Windows notification). */
  readonly isWindowFocused: () => boolean;
  /** Restores/shows/focuses the main window (click on a Windows notification). */
  readonly focusWindow: () => void;
  readonly allowedOrigins: readonly string[];
  /** `app.getPath('userData')` (small settings files of the IPC layer). */
  readonly settingsDir: string;
  readonly electronSupport: 'supported' | 'eol';
  readonly knownFolders?: readonly string[];
  /** `getControlApi` of control/index.ts (registered separately by `registerControl`). */
  readonly getControlApi: () => ControlApi | undefined;
  /** `initSessionHostBridge` of session-host-bridge.ts; absent = no hosted sessions (HOST_UNAVAILABLE). */
  readonly initSessionHost?: (options: {
    readonly getApiKey: () => Promise<string | null>;
    readonly logger: Logger;
  }) => Promise<SessionHostBridge>;
  /** Environment for the IPC folder policy. Default `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: () => number;
  readonly newId: () => string;
  /** Stable codes only. Default `console.warn('[runtime] <code>')`. */
  readonly warn?: (code: string) => void;
  /** IPC call log (default: failures to `console.warn`, record only). */
  readonly ipcLog?: (record: IpcLogRecord) => void;
  /** Interval to attach the control API if it appears late (default 2 s). */
  readonly attachPollMs?: number;
  /** Time limit of each shutdown step (default 15 s). */
  readonly stepTimeoutMs?: number;
}

export interface Runtime {
  readonly ingest: IngestService;
  readonly apiKey: ApiKeyStoreImpl;
  readonly hooks: HooksConfig;
  readonly notifier: NotifierImpl;
  readonly transcripts: TranscriptReader;
  readonly documents: SessionDocuments;
  readonly registration: IpcRegistration;
  /** RF-21/SR-040 trail of the privileged actions of the IPC layer. */
  readonly audit: AuditTrail;
  /** The session host bridge, `undefined` when it did not start. */
  sessionHost(): SessionHostBridge | undefined;
  /** Removes the IPC handlers and pushes only (first step of the shutdown, safe to call before `dispose`). */
  detachIpc(): void;
  /** The whole shutdown, once (later calls return the same promise). Never rejects. */
  dispose(): Promise<void>;
}

const DEFAULT_STEP_TIMEOUT_MS = 15_000;
/** Bound of the last "needs you" writes at shutdown (QA-230). */
const ATTENTION_FLUSH_MS = 2_000;

function withTimeout(work: Promise<unknown>, ms: number, onTimeout: () => void): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      onTimeout();
      resolve();
    }, ms);
    (timer as { unref?: () => void }).unref?.();
    work.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      () => {
        clearTimeout(timer);
        resolve();
      },
    );
  });
}

/** Ceiling of the start-up reconciliation of the hooks configuration (USO-01). */
export const HOOKS_RECONCILE_LIMIT_MS = 5_000;

/**
 * USO-01: `hooks.reconcile()` once, awaited with a ceiling of {@link HOOKS_RECONCILE_LIMIT_MS}. The outcome becomes
 * `hooks:reconcile:<outcome>`; a problem, a rejection or the ceiling become `hooks:reconcile_failed`. Codes only; never
 * throws, never blocks the start for longer than the ceiling.
 */
async function reconcileHooks(hooks: HooksConfig, warn: (code: string) => void): Promise<void> {
  if (hooks.reconcile === undefined) return;
  // One code only: whichever comes first, the answer or the ceiling (a late answer is not reported).
  let reported = false;
  const report = (code: string): void => {
    if (reported) return;
    reported = true;
    warn(code);
  };
  let work: Promise<unknown>;
  try {
    work = hooks.reconcile().then(
      (result) => {
        report(result.ok ? `hooks:reconcile:${result.data.outcome}` : 'hooks:reconcile_failed');
      },
      () => {
        report('hooks:reconcile_failed');
      },
    );
  } catch {
    report('hooks:reconcile_failed');
    return;
  }
  await withTimeout(work, HOOKS_RECONCILE_LIMIT_MS, () => {
    report('hooks:reconcile_failed');
  });
}

/** Hooks configuration when its paths could not be resolved (no user profile, invalid test variable). */
function unavailableHooks(): HooksConfig {
  const failure = (): Promise<Result<never>> =>
    Promise.resolve({
      ok: false,
      error: problem('INTERNAL_ERROR', {
        detail: 'Não foi possível localizar o settings.json do Claude Code nem a pasta dos hooks.',
      }),
    });
  return { status: failure, preview: failure, install: failure, uninstall: failure };
}

/** Logger handed to the session host bridge: event name and `code` field only (the bridge sanitises again). */
function hostLogger(warn: (code: string) => void): Logger {
  const report = (event: string, fields?: Readonly<Record<string, unknown>>) => {
    const code = fields?.code;
    warn(
      typeof code === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(code)
        ? `host_${event}:${code}`
        : `host_${event}`,
    );
  };
  return {
    debug: () => undefined,
    info: () => undefined,
    warn: report,
    error: report,
  };
}

export async function startRuntime<W extends BrowserWindowLike>(
  options: RuntimeOptions<W>,
): Promise<Runtime> {
  const warn =
    options.warn ??
    ((code: string) => {
      console.warn(`[runtime] ${code}`);
    });
  const now = options.now ?? Date.now;
  const stepTimeoutMs = options.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
  const unsubscribes: Unsubscribe[] = [];
  const sub = (scope: string) => (code: string) => {
    warn(`${scope}:${code}`);
  };
  // Targets ended by the ingestor, handed to the control once it is up (techlead, O3-CORR ciclo 2).
  const endedTargets = createEndedTargetRelay({ getControl: options.getControlApi, warn });

  // 1. API key (SR-065: registered before the first event is ingested). The registry relays every change to the
  //    redact of this thread AND to the ingestor, whose worker_thread has its own copy of the redact registry.
  const known = new Map<string, KnownSecret>();
  let relayTo: Pick<IngestService, 'setKnownSecrets'> | null = null;
  const relay = (): void => {
    relayTo?.setKnownSecrets?.([...known.values()]);
  };
  const apiKey = createApiKeyStore({
    dataDir: options.dataDir,
    safeStorage: options.electron.safeStorage,
    warn: sub('secrets'),
    registry: {
      register: (value) => {
        registerKnownSecret(value, API_KEY_SECRET_TYPE);
        known.set(value, { value, type: API_KEY_SECRET_TYPE });
        relay();
      },
      unregister: (value) => {
        unregisterKnownSecret(value);
        known.delete(value);
        relay();
      },
    },
  });
  await apiKey.open();

  // 2. Ingestor.
  const ingest = createIngestService({
    dataDir: options.dataDir,
    hooksDir: options.hooksDir,
    ...(options.packagesDir === undefined ? {} : { packagesDir: options.packagesDir }),
    databasePath: options.databasePath ?? path.join(options.dataDir, 'escritorio.db'),
    ...(options.migrationsDir === undefined ? {} : { migrationsDir: options.migrationsDir }),
    mode: options.ingestMode,
    ...(options.workerPath === undefined ? {} : { workerPath: options.workerPath }),
    warn: sub('ingest'),
    // Ended targets wait for the control to be up (boot replay of ended sessions, ended-targets.ts).
    onTargetEnded: (target) => {
      endedTargets.push(target);
    },
  });
  // The known secrets reach the ingestor before it reads the first spool line (SR-065).
  relayTo = ingest;
  relay();
  try {
    await ingest.start();
  } catch {
    warn('ingest_start_failed');
  }
  // QA-230: no hosted session survives a restart, so a "needs you" a crash left on is cleared. Not awaited: it goes
  // through the same queue as every later read and write of the ingestor, so nothing reads the stale flag.
  void ingest.clearHostedAttention().then(
    (result) => {
      if (!result.ok) warn('attention_clear_failed');
    },
    () => {
      warn('attention_clear_failed');
    },
  );

  // 3. Transcripts (read only) and the session documents.
  const transcripts = createTranscriptReader({
    claudeConfigDir: options.claudeConfigDir,
    dataDir: options.dataDir,
    submit: (events, origin) => {
      ingest.submit(events, origin);
    },
    // QA-240: the reader's checkpoint moves only past what the ingestor confirmed it stored.
    submitAndConfirm: (events, origin) => ingest.submitAndConfirm(events, origin),
    warn: sub('transcripts'),
  });
  try {
    await transcripts.start();
  } catch {
    warn('transcripts_start_failed');
  }
  unsubscribes.push(transcripts.onError(sub('transcripts')));
  const documents = createSessionDocuments({ queries: ingest.queries });

  // 4. Notifier. A session is vouched for when it is hosted, or known to the control channel (SR-103).
  let bridge: SessionHostBridge | undefined;
  const hostedSessionOf = (hostedSessionId: string): string | null =>
    bridge?.list().find((s) => s.hostedSessionId === hostedSessionId)?.sessionId ?? null;
  const notifier = createNotifier({
    notifications: options.electron.notifications,
    isWindowFocused: options.isWindowFocused,
    focusWindow: options.focusWindow,
    newId: options.newId,
    now,
    documents,
    queries: ingest.queries,
    warn: sub('notifications'),
    sessionTrust: (sessionId) => {
      if (bridge?.list().some((s) => s.sessionId === sessionId) === true) return 'hosted';
      const targets = options.getControlApi()?.getState().targets ?? [];
      return targets.some((t) => t.target.sessionId === sessionId) ? 'confirmed' : 'unconfirmed';
    },
  });
  // QA-230 (RF-19): "Precisa de você" of the hosted sessions, from the host's pending requests (step 6) to
  // `needs_attention`; each write that lands is pushed as `onSessionsChanged` once the IPC layer exists (step 7).
  let notifySessionsChanged: ((sessionIds: readonly string[]) => void) | null = null;
  const attention = createNeedsAttention({
    write: (sessionId, needsAttention) => ingest.setNeedsAttention({ sessionId, needsAttention }),
    changed: (sessionId) => {
      notifySessionsChanged?.([sessionId]);
    },
    warn: sub('attention'),
  });
  unsubscribes.push(
    ingest.onIngested((batch) => {
      try {
        transcripts.observe(batch.events);
      } catch {
        warn('transcripts_observe_failed');
      }
      try {
        attention.onSessionsIngested(batch.sessionIds);
      } catch {
        warn('attention_listener_failed');
      }
      notifier.observe(batch.events);
    }),
  );

  // 5. Control: the audit trail of the user's actions goes to the database (`app`).
  let attachedControl: ControlApi | undefined;
  function attachControl(): void {
    const control = options.getControlApi();
    if (control === undefined || control === attachedControl) return;
    attachedControl = control;
    try {
      unsubscribes.push(
        control.onEvent((e) => {
          if (e.type === 'user_action') ingest.submit([e.event], 'app');
        }),
      );
      // SR-034 / PI-06 (QA-101): delivered message whose tool_use_id the spool does not show in 60 s -> `unconfirmed`.
      unsubscribes.push(attachDeliveryConfirmer({ control, ingest, warn: sub('control') }));
      // R29: a new prompt of the user in a session stopped from the app lifts the stop.
      unsubscribes.push(attachPromptResume({ control, ingest, warn: sub('control') }));
    } catch {
      warn('control_attach_failed');
    }
  }
  attachControl();
  const attachTimer = setInterval(() => {
    attachControl();
    endedTargets.flush();
  }, options.attachPollMs ?? 2_000);
  (attachTimer as { unref?: () => void }).unref?.();

  // 6. Session host (failure = hosted sessions unavailable, the app goes on).
  if (options.initSessionHost !== undefined) {
    try {
      bridge = await options.initSessionHost({
        getApiKey: () => apiKey.getApiKey(),
        logger: hostLogger(sub('host')),
      });
    } catch {
      warn('session_host_start_failed');
      bridge = undefined;
    }
  }
  if (bridge !== undefined) {
    unsubscribes.push(
      bridge.subscribe((e: ManagerEvent) => {
        // QA-230: a pending request lights the session's "needs you", its answer (or the end of the session) turns it
        // off. Own guard: a failure here never keeps the event from the ingestor.
        try {
          attention.onHostEvent(e);
        } catch {
          warn('attention_listener_failed');
        }
        try {
          const m = e.message;
          switch (m.type) {
            case 'event':
              ingest.submit([m.event], 'sdk');
              return;
            case 'interaction':
              notifier.notifyInteraction({
                sessionId: m.interaction.sessionId,
                kind:
                  m.interaction.kind === 'question'
                    ? 'question'
                    : m.interaction.toolName === 'ExitPlanMode'
                      ? 'plan'
                      : 'permission',
                agentId: m.interaction.agentId,
                requestId: m.interaction.requestId,
                projectDir:
                  bridge.list().find((s) => s.sessionId === m.interaction.sessionId)?.cwd ?? null,
              });
              return;
            case 'interaction_resolved':
              if (m.resolved.outcome === 'expired') {
                notifier.notifyHostProblem({
                  sessionId: m.resolved.sessionId,
                  problem: 'request_expired',
                });
              }
              return;
            case 'status':
            case 'fatal': {
              const failed = m.type === 'fatal' || (m.state === 'ended' && m.error !== undefined);
              const sessionId = hostedSessionOf(e.hostedSessionId);
              if (failed && sessionId !== null) {
                notifier.notifyHostProblem({ sessionId, problem: 'session_error' });
              }
              return;
            }
            default:
              return;
          }
        } catch {
          warn('host_listener_failed');
        }
      }),
    );
  }

  // 7. Audit trail (RF-21/SR-040: actions with a session -> the ingestor as `app`, like step 5; without one -> the
  //    local append-only record), hooks configuration and the IPC layer.
  const audit = createAuditTrail({
    submit: (events) => {
      ingest.submit(events, 'app');
    },
    local: createAppActionLog({ dir: path.join(options.dataDir, 'audit'), warn: sub('audit') }),
    newId: options.newId,
    now,
    warn: sub('audit'),
  });
  const hooks: HooksConfig =
    options.hooksConfig ??
    (options.hooks === null
      ? unavailableHooks()
      : createHooksConfig({
          settingsPath: options.hooks.settingsPath,
          binDir: options.hooks.binDir,
          ...(options.hooks.sourceDir === undefined ? {} : { sourceDir: options.hooks.sourceDir }),
          dataDir: options.dataDir,
          // USO-01 (`HooksConfigOptions.hooksDir`, front USO-01.1): `escritorio-hook.json` points the hooks here.
          hooksDir: options.hooksDir,
          appExePath: options.hooks.appExePath,
          ...(options.hooks.packaged === undefined ? {} : { packaged: options.hooks.packaged }),
          warn: sub('hooks'),
        }));
  // USO-01: before the IPC answers, an `escritorio-hook.json` that an update of the app removed (or that points at the
  // old folders) is written again, so the hooks of the sessions already open keep reporting. Bounded and never fatal.
  await reconcileHooks(hooks, warn);
  const registration = registerIpc<W>({
    ingest,
    documents,
    control: options.getControlApi,
    sessionHost: () => bridge,
    apiKey,
    hooks,
    notifier,
    audit,
    electron: options.electron,
    getMainWindow: options.getMainWindow,
    allowedOrigins: options.allowedOrigins,
    settingsDir: options.settingsDir,
    electronSupport: options.electronSupport,
    now,
    newId: options.newId,
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.knownFolders === undefined ? {} : { knownFolders: options.knownFolders }),
    ...(options.ipcLog === undefined ? {} : { log: options.ipcLog }),
    warn: sub('ipc'),
  });
  notifySessionsChanged = (sessionIds) => {
    registration.notifySessionsChanged?.(sessionIds);
  };

  let ipcDetached = false;
  function detachIpc(): void {
    if (ipcDetached) return;
    ipcDetached = true;
    try {
      registration.dispose();
    } catch {
      warn('ipc_dispose_failed');
    }
  }

  let disposing: Promise<void> | null = null;
  async function doDispose(): Promise<void> {
    clearInterval(attachTimer);
    detachIpc();
    // The host goes first, with its listener still attached: stopping the sessions emits their `session_end`, which must
    // still reach the ingestor (P-7); the ingestor itself is stopped last.
    if (bridge !== undefined) {
      await withTimeout(bridge.dispose(), stepTimeoutMs, () => {
        warn('host_dispose_timeout');
      });
    }
    for (const off of unsubscribes.splice(0)) {
      try {
        off();
      } catch {
        warn('unsubscribe_failed');
      }
    }
    // QA-240: the reader drains first (its last reads are confirmed by the ingestor, still running) and only then
    // writes its checkpoint.
    await withTimeout(transcripts.stop(), stepTimeoutMs, () => {
      warn('transcripts_stop_timeout');
    });
    await withTimeout(audit.flush(), stepTimeoutMs, () => {
      warn('audit_flush_timeout');
    });
    try {
      notifier.dispose();
    } catch {
      warn('notifier_dispose_failed');
    }
    // QA-230: the "needs you" turned off by the end of the hosted sessions lands before the database closes. Short
    // bound: best effort, the next start clears any flag left on.
    await withTimeout(attention.flush(), Math.min(stepTimeoutMs, ATTENTION_FLUSH_MS), () => {
      warn('attention_flush_timeout');
    });
    attention.dispose();
    await withTimeout(ingest.stop(), stepTimeoutMs, () => {
      warn('ingest_stop_timeout');
    });
  }

  return {
    ingest,
    apiKey,
    hooks,
    notifier,
    transcripts,
    documents,
    registration,
    audit,
    sessionHost: () => bridge,
    detachIpc,
    dispose() {
      disposing ??= doDispose().catch(() => {
        warn('dispose_failed');
      });
      return disposing;
    },
  };
}
