// Dependencies of the IPC layer (O2-BE-03c.1). Everything is injected: Electron by small structural slices (fakes in
// the tests; the production objects satisfy them, see electron-compat.ts), the data/control/host services by their
// ports. Nothing here imports `electron` at runtime.
import type { ControlApi } from '../control/api/control-api.ts';
import type { HooksConfig } from '../hooks-config/ports.ts';
import type { IngestService } from '../ingest/ports.ts';
import type { Notifier } from '../notifications/ports.ts';
import type { ApiKeyStore } from '../secrets/ports.ts';
import type { SessionHostBridge } from '../session-host-bridge.ts';
import type { SessionDocuments } from '../transcripts/ports.ts';
import type { AuditTrail } from './audit-trail.ts';

// ------------------------------------------------------------------------------------------ Electron slices

/** The slice of `WebFrameMain` the sender check reads (SR-074). */
export interface WebFrameLike {
  readonly url: string;
  readonly processId: number;
  readonly routingId: number;
  /** Electron sets it once the frame left the page (destroyed or navigated away). */
  readonly detached?: boolean;
}

/** The slice of `WebContents` used to check senders and to push. */
export interface WebContentsLike {
  readonly mainFrame: WebFrameLike;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
}

/** The slice of `BrowserWindow` used: focus (SR-077), the dialogs' parent and the push target. */
export interface BrowserWindowLike {
  readonly webContents: WebContentsLike;
  isDestroyed(): boolean;
  isFocused(): boolean;
}

/** The slice of `IpcMainInvokeEvent`. */
export interface IpcInvokeEventLike {
  readonly sender: WebContentsLike;
  readonly senderFrame: WebFrameLike | null;
}

export type IpcInvokeListener = (event: IpcInvokeEventLike, ...args: unknown[]) => Promise<unknown>;

/** The slice of `ipcMain`. */
export interface IpcMainLike {
  handle(channel: string, listener: IpcInvokeListener): void;
  removeHandler(channel: string): void;
}

/** Options of `dialog.showMessageBox` the confirmations use (REC-13, docs/design/ux/confirmacoes.md §2). */
export interface MessageBoxOptionsLike {
  readonly type: 'question' | 'warning';
  readonly title: string;
  readonly message: string;
  readonly detail: string;
  readonly buttons: string[];
  readonly defaultId: number;
  readonly cancelId: number;
  readonly noLink: true;
}

export interface OpenDialogOptionsLike {
  readonly title: string;
  readonly properties: ['openDirectory'];
}

/** The slice of `dialog`. The window is always the main window (modal, attached). */
export interface DialogLike<W extends BrowserWindowLike = BrowserWindowLike> {
  showMessageBox(window: W, options: MessageBoxOptionsLike): Promise<{ response: number }>;
  showOpenDialog(
    window: W,
    options: OpenDialogOptionsLike,
  ): Promise<{ canceled: boolean; filePaths: string[] }>;
}

/** The slice of `shell` (only after the SR-081 validation and the native confirmation). */
export interface ShellLike {
  openExternal(url: string): Promise<void>;
}

export interface IpcElectron<W extends BrowserWindowLike = BrowserWindowLike> {
  readonly ipcMain: IpcMainLike;
  readonly dialog: DialogLike<W>;
  readonly shell: ShellLike;
}

// ------------------------------------------------------------------------------------------ deps

/** One record per call: only the method, a stable code and the duration (never input, output or content). */
export interface IpcLogRecord {
  readonly method: string;
  /** `OK` or a `ProblemCode`. */
  readonly code: string;
  readonly durationMs: number;
}

/** Minimal filesystem the folder picker / inspection and the sound settings use (node:fs/promises by default). */
export interface IpcFs {
  realpath(path: string): Promise<string>;
  lstat(path: string): Promise<{
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
    size: number;
  }>;
  readFile(path: string): Promise<Uint8Array>;
  readdir(path: string): Promise<string[]>;
  writeFile(path: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  rm(path: string): Promise<void>;
}

export interface IpcDeps<W extends BrowserWindowLike = BrowserWindowLike> {
  readonly ingest: Pick<IngestService, 'queries' | 'getState' | 'onState' | 'onIngested'>;
  readonly documents: SessionDocuments;
  /** `getControlApi` of control/index.ts; `undefined` => `HOST_UNAVAILABLE`. */
  readonly control: () => ControlApi | undefined;
  /** The session host bridge once initialised; `undefined` => `HOST_UNAVAILABLE` for hosted sessions. */
  readonly sessionHost: () => SessionHostBridge | undefined;
  readonly apiKey: ApiKeyStore;
  readonly hooks: HooksConfig;
  readonly notifier: Notifier;
  /**
   * RF-21/SR-040: trail of the privileged actions (audit-trail.ts). The runtime builds it on the ingestor (`app`) and
   * the local record `<dataDir>/audit/app-actions.jsonl`.
   */
  readonly audit: AuditTrail;
  readonly electron: IpcElectron<W>;
  readonly getMainWindow: () => W | null;
  /** `app://escritorio` in production; the `ESCRITORIO_RENDERER_URL` origin in development (src/main/env.ts). */
  readonly allowedOrigins: readonly string[];
  /** Folder of the small settings files of the IPC layer (sound settings). */
  readonly settingsDir: string;
  readonly electronSupport: 'supported' | 'eol';
  /** Epoch ms. */
  readonly now: () => number;
  /** UUIDv7 (`createUuidV7Generator` / `uuidv7` of @escritorio/contracts). */
  readonly newId: () => string;
  /** Environment for the folder policy (`USERPROFILE`, `WINDIR`, `CLAUDE_CONFIG_DIR`...). Default `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Desktop and Documents folders (`app.getPath('desktop' | 'documents')`), for the root-folder warning. */
  readonly knownFolders?: readonly string[];
  /**
   * SR-081: the hosts (and their subdomains) `openExternal` may open, on the default port only, always after the
   * native confirmation that shows the normalized URL. Absent = `DEFAULT_EXTERNAL_HOSTS`; empty = nothing opens.
   */
  readonly externalHostAllowlist?: readonly string[];
  /** Call log (default: `console.warn` for failures, with the record only). */
  readonly log?: (record: IpcLogRecord) => void;
  /** Diagnostic sink for push/registry problems (stable codes only). Default `console.warn`. */
  readonly warn?: (code: string) => void;
  /** Test seam (default node:fs/promises). */
  readonly fs?: IpcFs;
  /** Interval of the connection-state check (ms). Default 2 000. */
  readonly connectionPollMs?: number;
  /** Interval of the hooks status refresh (ms). Default 5 min. */
  readonly hooksRefreshMs?: number;
}

export interface IpcRegistration {
  /** Removes every handler and subscription and stops the timers. Idempotent. */
  dispose(): void;
  /** Calls per stable code (`OK`, `SENDER_REJECTED`, `output_invalid`...), for diagnostics and tests. */
  stats(): Readonly<Record<string, number>>;
  /**
   * A live field of these sessions changed outside an ingested batch (QA-230: `needsAttention`): pushes
   * `onSessionsChanged` with the same grouping as the batches. No-op after `dispose`. Optional (added later).
   */
  notifySessionsChanged?(sessionIds: readonly string[]): void;
}
