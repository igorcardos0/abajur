import { join, win32 } from 'node:path';

import { atomicWriteFile } from './atomic-write.ts';
import { errnoCode, HooksInstallError } from './errors.ts';
import { realFs, type FsOps } from './fs-ops.ts';
import { CTL_MAX_WAIT_MS, CTL_TIMEOUT_MARGIN_MS, CTL_TIMEOUT_SECONDS } from './hooks-block.ts';
import { hooksDirsOf } from './hooks-dirs.ts';
import { parseJson, type JsonNode } from './json.ts';
import { assertAbsolutePath, isAbsolutePath } from './paths.ts';

/**
 * `escritorio-hook.json`: the configuration the native hooks read, written next to them (`<binDir>`).
 *
 * USO-01: `spool_dir` and `key_file` point at `<hooksDir>` (`%USERPROFILE%\.abajur\spool` and
 * `%USERPROFILE%\.abajur\control\ctl.key`, see `hooks-dirs.ts`), outside the AppData that the MSIX package of Claude
 * Desktop virtualises. The schema of the file did not change (a new key would make an older hook ignore the whole file).
 *
 * The app creates the control key (`ctl.key`, O2); this module only records where it is. The file is covered by the
 * integrity manifest (see `manifest.ts`): `install` writes it and then updates its entry in `manifest.json`
 * (`updateManifestEntry`), so the manifest produced by the build does not have to know the per-machine paths.
 *
 * `allowed_server_images` is the only list of process images the control hook (`escritorio-hook-ctl.exe`) accepts as
 * the server of the control pipe. With an empty list the control hook authenticates nobody and stays silent, so the
 * control never acts and nothing shows it; `status`/`verify` report that through {@link inspectControl}.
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
  /**
   * USO-01: folder of the hooks, `%USERPROFILE%\.abajur` in production (`resolveHooksDataDir`), a temporary folder in
   * tests. `spool_dir = <hooksDir>\spool`, `key_file = <hooksDir>\control\ctl.key` ({@link expectedHookPaths}).
   */
  readonly hooksDir: string;
  /** Absolute path of the app executable that serves the control pipe (the only accepted server image). */
  readonly appExePath: string;
  readonly pipeName?: string;
  /** Longest pause in ms; must be <= timeout of the control hook - 30 s (SR-037). */
  readonly maxWaitMs?: number;
  readonly fs?: FsOps;
}

/** `spool_dir` and `key_file` the app writes for `hooksDir`. */
export function expectedHookPaths(hooksDir: string): {
  readonly spool_dir: string;
  readonly key_file: string;
} {
  const dirs = hooksDirsOf(hooksDir);
  return { spool_dir: dirs.spool, key_file: dirs.keyFile };
}

/** The object written to disk (also useful for snapshots). */
export function buildHookConfig(options: Omit<WriteHookConfigOptions, 'fs'>): HookConfig {
  assertAbsolutePath('binDir', options.binDir);
  assertAbsolutePath('hooksDir', options.hooksDir);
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
  const paths = expectedHookPaths(options.hooksDir);
  return {
    schema_version: 1,
    spool_dir: paths.spool_dir,
    key_file: paths.key_file,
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

// ---------------------------------------------------------------------------------------------------------------
// Reading (strict parse that mirrors `native/crates/hook-common/src/config.rs`)

/** Largest configuration file the native hooks read (`MAX_CONFIG_BYTES` in `config.rs`). */
export const HOOK_CONFIG_MAX_BYTES = 64 * 1024;
/** Longest `allowed_server_images` list the native hooks accept (`MAX_ALLOWED_IMAGES` in `config.rs`). */
export const HOOK_CONFIG_MAX_IMAGES = 16;
/** Accepted ranges of the deadlines, in ms (`CONNECT_RANGE`, `HANDSHAKE_RANGE`, `MAX_WAIT_RANGE` in `config.rs`). */
export const HOOK_CONFIG_RANGES = {
  connect_ms: [0, 5_000],
  handshake_ms: [1, 60_000],
  max_wait_ms: [0, 3_600_000],
} as const;

/** What the native hooks would apply from the file: every key except `schema_version` is optional there. */
export type ParsedHookConfig = { schema_version: 1 } & Partial<Omit<HookConfig, 'schema_version'>>;

export type ReadHookConfigResult =
  | { readonly ok: true; readonly config: ParsedHookConfig }
  | { readonly ok: false; readonly reason: 'missing' | 'invalid' };

const MAX_PATH_BYTES = 32_767;
const UNSIGNED_INTEGER = /^(?:0|[1-9][0-9]*)$/;

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** `serde_json::Value::as_u64`: an integer written without fraction, exponent or sign. */
function unsignedOf(node: JsonNode, text: string): number | null {
  if (node.kind !== 'primitive' || typeof node.value !== 'number') return null;
  if (!UNSIGNED_INTEGER.test(text.slice(node.start, node.end))) return null;
  return Number.isSafeInteger(node.value) ? node.value : null;
}

function rangedOf(node: JsonNode, text: string, range: readonly [number, number]): number | null {
  const value = unsignedOf(node, text);
  return value !== null && value >= range[0] && value <= range[1] ? value : null;
}

/** `abs_path` in `config.rs`: non-empty, at most 32 767 bytes, no NUL, absolute. */
function absPathOf(node: JsonNode): string | null {
  if (node.kind !== 'primitive' || typeof node.value !== 'string') return null;
  const value = node.value;
  if (value.length === 0 || value.includes('\0') || utf8Length(value) > MAX_PATH_BYTES) return null;
  return isAbsolutePath(value) ? value : null;
}

/** `valid_pipe_name` in `config.rs`. */
function pipeNameOf(node: JsonNode): string | null {
  if (node.kind !== 'primitive' || typeof node.value !== 'string') return null;
  const value = node.value;
  if (value.startsWith('\\\\')) return utf8Length(value) <= 256 ? value : null;
  return /^[A-Za-z0-9_.-]{1,128}$/.test(value) ? value : null;
}

/**
 * Parses the bytes of `escritorio-hook.json` with the rules of the native hooks: `null` when they would ignore the
 * whole file. Stricter than `serde_json` in two places only, neither of which the installer ever writes: a
 * duplicate key and a byte order mark are refused here.
 */
export function parseHookConfig(bytes: Uint8Array): ParsedHookConfig | null {
  if (bytes.length > HOOK_CONFIG_MAX_BYTES) return null;
  let text: string;
  let root: JsonNode;
  try {
    // `ignoreBOM: true` keeps a BOM in the text, so the parser refuses it (serde_json does too).
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    root = parseJson(text);
  } catch {
    return null;
  }
  if (root.kind !== 'object') return null;
  const schema = root.members.find((member) => member.key === 'schema_version');
  if (schema === undefined || unsignedOf(schema.value, text) !== 1) return null;

  const config: ParsedHookConfig = { schema_version: 1 };
  for (const { key, value } of root.members) {
    switch (key) {
      case 'schema_version':
        break;
      case 'spool_dir':
      case 'key_file': {
        const path = absPathOf(value);
        if (path === null) return null;
        config[key] = path;
        break;
      }
      case 'pipe_name': {
        const name = pipeNameOf(value);
        if (name === null) return null;
        config.pipe_name = name;
        break;
      }
      case 'allowed_server_images': {
        if (value.kind !== 'array' || value.items.length > HOOK_CONFIG_MAX_IMAGES) return null;
        const images: string[] = [];
        for (const item of value.items) {
          const path = absPathOf(item);
          if (path === null) return null;
          images.push(path);
        }
        config.allowed_server_images = images;
        break;
      }
      case 'connect_ms':
      case 'handshake_ms':
      case 'max_wait_ms': {
        const ms = rangedOf(value, text, HOOK_CONFIG_RANGES[key]);
        if (ms === null) return null;
        config[key] = ms;
        break;
      }
      default:
        return null;
    }
  }
  return config;
}

/** Reads `<binDir>\escritorio-hook.json`. Writes nothing; never throws for a missing or broken file. */
export async function readHookConfig(
  binDir: string,
  fs: FsOps = realFs,
): Promise<ReadHookConfigResult> {
  assertAbsolutePath('binDir', binDir);
  const path = join(binDir, HOOK_CONFIG_FILE);
  let bytes: Uint8Array;
  try {
    const info = await fs.stat(path);
    if (!info.isFile() || info.size > HOOK_CONFIG_MAX_BYTES)
      return { ok: false, reason: 'invalid' };
    bytes = await fs.readFile(path);
  } catch (error) {
    const code = errnoCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return { ok: false, reason: 'missing' };
    return { ok: false, reason: 'invalid' };
  }
  const config = parseHookConfig(bytes);
  return config === null ? { ok: false, reason: 'invalid' } : { ok: true, config };
}

/**
 * USO-01: does `escritorio-hook.json` point the hooks at `<hooksDir>`?
 * - `current`: valid, `spool_dir` and `key_file` equal to {@link expectedHookPaths} (case-insensitive, `win32.normalize`);
 * - `missing`: no file (an update of the app removes it: the NSIS installer replaces `resources\hooks`);
 * - `invalid`: the hooks would ignore the whole file;
 * - `stale_paths`: valid, but another folder (the `%LOCALAPPDATA%\Escritorio` of the versions before USO-01) or a key
 *   left to the defaults of the hooks.
 * The list of server images does not count here (a different image is "outdated", the user's action).
 */
export type HookConfigPathsState = 'current' | 'missing' | 'invalid' | 'stale_paths';

function samePath(a: string, b: string): boolean {
  return win32.normalize(a).toLowerCase() === win32.normalize(b).toLowerCase();
}

/** Reads `<binDir>\escritorio-hook.json` (writes nothing; never throws for a missing or broken file). */
export async function inspectHookConfigPaths(
  binDir: string,
  hooksDir: string,
  fs: FsOps = realFs,
): Promise<HookConfigPathsState> {
  const read = await readHookConfig(binDir, fs);
  if (!read.ok) return read.reason;
  const expected = expectedHookPaths(hooksDir);
  const { spool_dir: spool, key_file: key } = read.config;
  return spool !== undefined &&
    key !== undefined &&
    samePath(spool, expected.spool_dir) &&
    samePath(key, expected.key_file)
    ? 'current'
    : 'stale_paths';
}

// ---------------------------------------------------------------------------------------------------------------
// Control readiness (what `status` and `verify` report)

/**
 * - `config_missing` / `config_invalid`: the native hooks fall back to their defaults, whose image list is empty;
 * - `images_empty`: the file is valid but lists no server image;
 * - `image_dev_electron`: an image is `electron.exe` (development, `electron .`): the control only works while the
 *   pipe is served by that very executable;
 * - `image_not_found`: an image does not exist on disk (the app moved or was updated without reinstalling).
 */
export type ControlWarning =
  'config_missing' | 'config_invalid' | 'images_empty' | 'image_dev_electron' | 'image_not_found';

export interface ControlInspection {
  /** The configuration is valid and lists at least one server image. */
  readonly configured: boolean;
  readonly allowedServerImages: string[];
  /** Each warning at most once, in the order of {@link ControlWarning}. */
  readonly warnings: ControlWarning[];
}

const DEV_ELECTRON_IMAGE = 'electron.exe';

async function isExistingFile(path: string, fs: FsOps): Promise<boolean> {
  try {
    return (await fs.stat(path)).isFile();
  } catch {
    return false;
  }
}

/** Reads the configuration and checks the server images. Writes nothing. */
export async function inspectControl(
  binDir: string,
  fs: FsOps = realFs,
): Promise<ControlInspection> {
  const read = await readHookConfig(binDir, fs);
  if (!read.ok) {
    return {
      configured: false,
      allowedServerImages: [],
      warnings: [read.reason === 'missing' ? 'config_missing' : 'config_invalid'],
    };
  }
  const images = read.config.allowed_server_images ?? [];
  if (images.length === 0) {
    return { configured: false, allowedServerImages: [], warnings: ['images_empty'] };
  }
  const warnings: ControlWarning[] = [];
  // `win32.basename` splits on both separators, so it also works for a path of the other flavour.
  if (images.some((image) => win32.basename(image).toLowerCase() === DEV_ELECTRON_IMAGE)) {
    warnings.push('image_dev_electron');
  }
  const found = await Promise.all(images.map((image) => isExistingFile(image, fs)));
  if (found.includes(false)) warnings.push('image_not_found');
  return { configured: true, allowedServerImages: [...images], warnings };
}
