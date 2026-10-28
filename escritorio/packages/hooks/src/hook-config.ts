import { join } from 'node:path';

import { atomicWriteFile } from './atomic-write.ts';
import { HooksInstallError } from './errors.ts';
import { realFs, type FsOps } from './fs-ops.ts';
import { CTL_MAX_WAIT_MS, CTL_TIMEOUT_MARGIN_MS, CTL_TIMEOUT_SECONDS } from './hooks-block.ts';
import { assertAbsolutePath, joinPath } from './paths.ts';

/**
 * `escritorio-hook.json`: the configuration the native hooks read, written next to them (`<binDir>`).
 *
 * The app creates the control key (`ctl.key`, O2); this module only records where it is. The file is covered by the
 * integrity manifest (see `manifest.ts`), so create the manifest after writing it.
 */

export const HOOK_CONFIG_FILE = 'escritorio-hook.json';
export const DEFAULT_PIPE_NAME = 'escritorio-ctl';
export const KEY_FILE_NAME = 'ctl.key';

export interface HookConfig {
  schema_version: 1;
  spool_dir: string;
  key_file: string;
  pipe_name: string;
  allowed_server_images: string[];
  connect_ms: number;
  handshake_ms: number;
  max_wait_ms: number;
}

export interface WriteHookConfigOptions {
  /** Folder of the hook executables (absolute). The file is written here. */
  readonly binDir: string;
  /** App data folder; the spool and the key live under it. */
  readonly dataDir: string;
  /** Absolute path of the app executable that serves the control pipe (the only accepted server image). */
  readonly appExePath: string;
  readonly pipeName?: string;
  /** Longest pause in ms; must be <= timeout of the control hook - 30 s (SR-037). */
  readonly maxWaitMs?: number;
  readonly fs?: FsOps;
}

/** The object written to disk (also useful for snapshots). */
export function buildHookConfig(options: Omit<WriteHookConfigOptions, 'fs'>): HookConfig {
  assertAbsolutePath('binDir', options.binDir);
  assertAbsolutePath('dataDir', options.dataDir);
  assertAbsolutePath('appExePath', options.appExePath);
  const pipeName = options.pipeName ?? DEFAULT_PIPE_NAME;
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(pipeName)) {
    throw new HooksInstallError(
      'HOOK_CONFIG_INVALID',
      'pipeName must be 1-64 characters of [A-Za-z0-9._-]',
    );
  }
  const maxWaitMs = options.maxWaitMs ?? CTL_MAX_WAIT_MS;
  if (!Number.isInteger(maxWaitMs) || maxWaitMs <= 0 || maxWaitMs > CTL_MAX_WAIT_MS) {
    throw new HooksInstallError(
      'HOOK_CONFIG_INVALID',
      `maxWaitMs must be an integer in 1..${String(CTL_MAX_WAIT_MS)} (hook timeout ${String(CTL_TIMEOUT_SECONDS)} s minus ${String(CTL_TIMEOUT_MARGIN_MS / 1000)} s)`,
    );
  }
  return {
    schema_version: 1,
    spool_dir: joinPath(options.dataDir, 'spool'),
    key_file: joinPath(options.dataDir, KEY_FILE_NAME),
    pipe_name: pipeName,
    allowed_server_images: [options.appExePath],
    connect_ms: 20,
    handshake_ms: 100,
    max_wait_ms: maxWaitMs,
  };
}

/** Writes `<binDir>\escritorio-hook.json` atomically and returns its path. */
export async function writeHookConfig(options: WriteHookConfigOptions): Promise<string> {
  const config = buildHookConfig(options);
  const path = join(options.binDir, HOOK_CONFIG_FILE);
  const data = new TextEncoder().encode(`${JSON.stringify(config, null, 2)}\n`);
  await atomicWriteFile(path, data, {
    fs: options.fs ?? realFs,
    errorCode: 'HOOK_CONFIG_WRITE_FAILED',
  });
  return path;
}
