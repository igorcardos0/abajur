// Registration of the agent control channel in the Electron main (O2-BE-03b). Called once from main/index.ts after
// `app.whenReady()`. Everything that can fail ends as `server: 'down'` plus a `console.warn` with a code (no data);
// the app keeps running without control.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { app, MessageChannelMain, safeStorage, utilityProcess } from 'electron';

import { ensureHooksDirs, isHooksInstallError, type HooksDirs } from '@escritorio/hooks';

import { resolveHooksDataPaths } from '../hooks-data.ts';

import { createControlApi, type ControlApi } from './api/control-api.ts';
import {
  createElectronTransport,
  type ElectronLike,
  type PreparedControl,
} from './api/electron-transport.ts';
import { createSafeStorageSealer } from './api/safe-storage-sealer.ts';
import { HOST_PROTOCOL_VERSION, isAbsoluteLocalPath } from './host/port-protocol.ts';
import { loadOrCreateCtlKey } from './key/ctl-key.ts';
import { controlPipeName } from './server/pipe-name.ts';
import { getCurrentUserSid } from './server/user-sid.ts';

/** Bundle of the utility entry, next to the main bundle (dist/main/index.mjs → dist/main/control-server.mjs). */
export const CONTROL_ENTRY_FILE = 'control-server.mjs';
/**
 * `%LOCALAPPDATA%\Escritorio` (contract §8.2): control state and logs live here. USO-01: the key moved to
 * `%USERPROFILE%\.abajur\control` (the old `ctl.key` here is only read, once, to migrate it).
 */
export const DATA_DIR_NAME = 'Escritorio';

class ControlSetupError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`control setup: ${code}`);
    this.name = 'ControlSetupError';
    this.code = code;
  }
}

/** `%LOCALAPPDATA%\Escritorio`, validated as an absolute local path. */
export function resolveControlDataDir(env: NodeJS.ProcessEnv): string {
  const base = env.LOCALAPPDATA;
  if (base === undefined || !isAbsoluteLocalPath(base))
    throw new ControlSetupError('localappdata_invalid');
  const dir = path.win32.join(path.win32.normalize(base), DATA_DIR_NAME);
  if (!isAbsoluteLocalPath(dir)) throw new ControlSetupError('localappdata_invalid');
  return dir;
}

/**
 * USO-01: `%USERPROFILE%\.abajur` and its folders, created and checked (no junction/symbolic link) before the key goes
 * there. `hooks_dir_invalid` (no profile folder), `hooks_dir_unsafe` (reparse point) or `hooks_dir_failed`.
 */
async function prepareHooksDirs(env: NodeJS.ProcessEnv): Promise<HooksDirs> {
  let hooksDir: string;
  try {
    hooksDir = resolveHooksDataPaths(env).hooksDir;
  } catch {
    throw new ControlSetupError('hooks_dir_invalid');
  }
  try {
    return await ensureHooksDirs({ hooksDir });
  } catch (error) {
    throw new ControlSetupError(
      isHooksInstallError(error) && error.code === 'HOOKS_DIR_UNSAFE'
        ? 'hooks_dir_unsafe'
        : 'hooks_dir_failed',
    );
  }
}

async function prepareControl(): Promise<PreparedControl> {
  const dataDir = resolveControlDataDir(process.env);
  // USO-01: the key lives in `%USERPROFILE%\.abajur\control` (the hooks inside the MSIX of Claude Desktop see the
  // virtualised AppData, never the real `<dataDir>\ctl.key`); the folders exist and are checked before anything else.
  const hooksDirs = await prepareHooksDirs(process.env);
  // Created BEFORE anything else (MSIX lesson, contract §8.2). The state and the logs of the server stay here.
  await mkdir(dataDir, { recursive: true });
  await mkdir(path.join(dataDir, 'control'), { recursive: true });
  await mkdir(path.join(dataDir, 'logs'), { recursive: true });
  const sid = await getCurrentUserSid();
  const pipeName = controlPipeName(sid);
  const { key, status } = await loadOrCreateCtlKey({
    dataDir: hooksDirs.control,
    // The key of the versions before USO-01 comes over once (`migrated`); the old files stay.
    legacyDir: dataDir,
    userSid: sid,
    sealer: createSafeStorageSealer(safeStorage),
  });
  // Own copy for the restarts; the loader's buffer is wiped.
  const keyCopy = new Uint8Array(key);
  key.fill(0);
  return {
    init: {
      type: 'init',
      v: HOST_PROTOCOL_VERSION,
      dataDir,
      pipeName,
      key: keyCopy,
      options: { userSid: sid, restrictAcl: true },
    },
    keyStatus: status,
  };
}

let api: ControlApi | undefined;

/** Starts the control server (utilityProcess) once. Never throws. */
export function registerControl(): void {
  if (api !== undefined) return;
  try {
    const electron: ElectronLike = {
      utilityProcess,
      createChannel: () => new MessageChannelMain(),
      app,
    };
    const transport = createElectronTransport({
      electron,
      entryPath: path.join(import.meta.dirname, CONTROL_ENTRY_FILE),
      prepare: prepareControl,
    });
    api = createControlApi({ transport });
    api.onEvent((event) => {
      if (event.type === 'notice' && event.notice.kind === 'server_down') {
        console.warn(`[control] server down (${event.notice.code ?? 'unknown'})`);
      }
    });
  } catch (error) {
    const code = error instanceof ControlSetupError ? error.code : 'register_failed';
    console.warn(`[control] ${code}`);
  }
}

/** The control API, once registerControl() ran (undefined before, or if registration itself failed). */
export function getControlApi(): ControlApi | undefined {
  return api;
}
