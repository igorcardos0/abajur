// The 32-byte key of the control channel (HMAC between escritorio-hook-ctl.exe and the app server).
// The Rust client reads it IN THE CLEAR from a file (it does not call DPAPI), so the file `ctl.key` is raw bytes with
// an ACL for the user only (no inheritance). The source of truth is a sealed copy (`ctl.key.sealed`: DPAPI through
// Electron's safeStorage, injected as `KeySealer`): a raw file that is missing, truncated or different is rewritten from it.
// The key never goes to a log, an Error message or a string conversion of the objects returned here.
//
// O2-BE-03d (SEC-008): besides the user-only DACL, the raw file carries the mandatory label Medium + NO_READ_UP
// (`S:(ML;;NWNR;;;ME)`) and the user as owner (key-security.ts), read back before the key bytes are written. The label
// keeps a Low-integrity or AppContainer process of the same user from reading the key. If it cannot be applied or read
// back, the key is NOT used (fail closed): `CtlKeyError` with `key_label_failed` (or `key_owner_mismatch` /
// `key_acl_weak`), which the control setup turns into `server: 'down'` with that code. Every load also checks the raw
// file (icacls, ~50 ms) and rewrites it with DACL + label when an older version left it without the label.
import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { inspect } from 'node:util';

import { createKeySecurity, verifyKeySecurity, type KeySecurityPort } from './key-security.ts';

export interface KeySealer {
  isAvailable(): Promise<boolean>;
  seal(plain: string): Promise<Buffer>;
  unseal(sealed: Buffer): Promise<string>;
}

/**
 * `migrated` (USO-01): the folder had no usable key and it came from `legacyDir` (the folder of the versions before
 * USO-01), written to the folder through the same safe path as a new key. The old files are left in place.
 */
export type CtlKeyStatus =
  'created' | 'loaded' | 'restored_from_sealed' | 'sealed_unavailable' | 'resealed' | 'migrated';

export const CTL_KEY_BYTES = 32;
export const CTL_KEY_FILE = 'ctl.key';
export const CTL_KEY_SEALED_FILE = 'ctl.key.sealed';

/** Windows SID in its string form, e.g. S-1-5-21-1-2-3-1001. Validated before it goes to icacls. */
export const SID_PATTERN = /^S-1-\d{1,10}(?:-\d{1,10}){1,15}$/;

const ICACLS_TIMEOUT_MS = 15_000;
const RENAME_RETRIES = 6;

export type CtlKeyErrorCode =
  | 'SID_INVALID'
  | 'SYSTEM_ROOT_MISSING'
  | 'ICACLS_FAILED'
  | 'IO_ERROR'
  /** The Medium NO_READ_UP label could not be set or read back (SEC-008): the key is not used. */
  | 'key_label_failed'
  /** The read-back owner of the key file is not the user (the client would answer `key-owner-mismatch`). */
  | 'key_owner_mismatch'
  /** The read-back DACL has inheritance or a trustee other than user/SYSTEM/Administrators (`key-acl-weak`). */
  | 'key_acl_weak';

/** Error without data: only a code, a fixed message and, for the label, a short reason code. */
export class CtlKeyError extends Error {
  readonly code: CtlKeyErrorCode;
  /** Short diagnostic code (`set_5`, `timeout`, `powershell_missing`…), never a path or an account name. */
  readonly reason: string | undefined;
  constructor(code: CtlKeyErrorCode, message: string, reason?: string) {
    super(message);
    this.name = 'CtlKeyError';
    this.code = code;
    this.reason = reason;
  }
}

const SECURITY_MESSAGES: Record<
  'key_label_failed' | 'key_owner_mismatch' | 'key_acl_weak',
  string
> = {
  key_label_failed: 'ctl key: could not set the integrity label of the key file',
  key_owner_mismatch: 'ctl key: the key file is not owned by the user',
  key_acl_weak: 'ctl key: the key file ACL is not restricted to the user',
};

function ioError(operation: string, error: unknown): CtlKeyError {
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : 'UNKNOWN';
  return new CtlKeyError('IO_ERROR', `ctl key: ${operation} failed (${code})`);
}

function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Marks the buffer so printing it by accident does not show the key: `inspect`/`console.log`, `JSON.stringify` and
 * implicit string conversion give a placeholder. `toString('hex')` and friends (explicit encodings) still work, since the
 * caller needs them to hand the key to its HMAC code.
 */
function protectKey(key: Buffer): Buffer {
  const placeholder = '<ctl key: redacted>';
  type ToString = (encoding?: BufferEncoding, start?: number, end?: number) => string;
  const originalToString: ToString = key.toString.bind(key);
  const guardedToString: ToString = (encoding, start, end) =>
    encoding === undefined && start === undefined && end === undefined
      ? placeholder
      : originalToString(encoding, start, end);
  Object.defineProperties(key, {
    [inspect.custom]: { value: () => placeholder },
    toJSON: { value: () => placeholder },
    toString: { value: guardedToString },
  });
  return key;
}

function keyResult(key: Buffer, status: CtlKeyStatus): { key: Buffer; status: CtlKeyStatus } {
  const result = { key: protectKey(key), status };
  Object.defineProperties(result, {
    [inspect.custom]: { value: () => ({ key: '<redacted>', status }) },
    toJSON: { value: () => ({ key: '<redacted>', status }) },
  });
  return result;
}

async function readOrNull(file: string): Promise<Buffer | null> {
  try {
    return await fsp.readFile(file);
  } catch (error) {
    if (isEnoent(error)) return null;
    throw ioError('read', error);
  }
}

function execIcacls(exe: string, args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    // Output is never read into an error: icacls prints file names and account names, nothing we need.
    execFile(
      exe,
      args,
      { windowsHide: true, timeout: ICACLS_TIMEOUT_MS, maxBuffer: 64 * 1024 },
      (error) => {
        if (error)
          reject(
            new CtlKeyError(
              'ICACLS_FAILED',
              'ctl key: could not restrict the key file to the user',
            ),
          );
        else resolve();
      },
    );
  });
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : '';
      const transient = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
      if (!transient || attempt >= RENAME_RETRIES) throw ioError('rename', error);
      await sleep(15 * 2 ** attempt);
    }
  }
}

/** Atomic write of the sealed copy (it is DPAPI-protected, so the default ACL of the folder is enough). */
async function writeFileAtomic(file: string, data: Buffer | string): Promise<void> {
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const handle = await fsp.open(tmp, 'wx');
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(tmp, file);
  } catch (error) {
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
    throw error instanceof CtlKeyError ? error : ioError('write', error);
  }
}

interface KeyFileTools {
  readonly icacls: string;
  readonly security: KeySecurityPort;
}

/** Owner = user and the Medium NO_READ_UP label on `file`, read back and verified; throws CtlKeyError otherwise. */
async function secureKeyFile(
  file: string,
  userSid: string,
  security: KeySecurityPort,
): Promise<void> {
  let applied: Awaited<ReturnType<KeySecurityPort['apply']>>;
  try {
    applied = await security.apply(file, userSid);
  } catch {
    applied = { error: 'apply_threw' };
  }
  if ('error' in applied) {
    throw new CtlKeyError('key_label_failed', SECURITY_MESSAGES.key_label_failed, applied.error);
  }
  const verdict = verifyKeySecurity(applied, userSid);
  if (verdict !== 'ok') throw new CtlKeyError(verdict, SECURITY_MESSAGES[verdict], 'readback');
}

/**
 * Writes the raw key file with the user-only ACL, the user as owner and the Medium NO_READ_UP label. The temporary
 * file is created EMPTY (flag 'wx'), locked down (icacls, then the label, read back) and only then receives the bytes,
 * so the key is never on disk without its DACL and label. Any failure removes the temporary file and throws without
 * data.
 */
async function writeKeyFile(
  file: string,
  key: Buffer,
  userSid: string,
  tools: KeyFileTools,
): Promise<void> {
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const handle = await fsp.open(tmp, 'wx');
    try {
      await execIcacls(tools.icacls, [tmp, '/inheritance:r', '/grant:r', `*${userSid}:F`]);
      await secureKeyFile(tmp, userSid, tools.security);
      await handle.writeFile(key);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(tmp, file);
  } catch (error) {
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
    throw error instanceof CtlKeyError ? error : ioError('write', error);
  }
}

async function sealerReady(sealer: KeySealer | null): Promise<KeySealer | null> {
  if (!sealer) return null;
  try {
    return (await sealer.isAvailable()) ? sealer : null;
  } catch {
    return null;
  }
}

/** Strict base64 -> 32 bytes, or null. */
function decodeKey(text: string): Buffer | null {
  const trimmed = text.trim();
  const bytes = Buffer.from(trimmed, 'base64');
  if (bytes.length !== CTL_KEY_BYTES || bytes.toString('base64') !== trimmed) return null;
  return bytes;
}

async function readSealed(file: string, sealer: KeySealer): Promise<Buffer | null | 'unreadable'> {
  const stored = await readOrNull(file);
  if (stored === null) return null;
  try {
    const blob = Buffer.from(stored.toString('utf8').trim(), 'base64');
    if (blob.length === 0) return 'unreadable';
    return decodeKey(await sealer.unseal(blob)) ?? 'unreadable';
  } catch {
    // Wrong user/machine, corrupt blob: not an error, the raw file may still be good. The sealer's message is dropped.
    return 'unreadable';
  }
}

async function writeSealed(file: string, key: Buffer, sealer: KeySealer): Promise<boolean> {
  try {
    const sealed = await sealer.seal(key.toString('base64'));
    await writeFileAtomic(file, sealed.toString('base64'));
    return true;
  } catch {
    return false;
  }
}

const locks = new Map<string, Promise<unknown>>();

/** One load/create at a time per folder in this process (two callers would otherwise create two different keys). */
function withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(name) ?? Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.catch(() => undefined);
  locks.set(name, tail);
  void tail.then(() => {
    if (locks.get(name) === tail) locks.delete(name);
  });
  return run;
}

export function loadOrCreateCtlKey(opts: {
  /**
   * Folder of `ctl.key` and `ctl.key.sealed`: `%USERPROFILE%\.abajur\control` in production since USO-01
   * (`hooksDirsOf(hooksDir).control`), a temporary folder in tests.
   */
  dataDir: string;
  /**
   * USO-01: where the key lived before (`%LOCALAPPDATA%\Escritorio`). Read only when `dataDir` has no usable key (no raw
   * file of 32 bytes, no sealed copy that opens): its sealed copy first, then its raw file; the key found is written to
   * `dataDir` (`migrated`). Never written nor deleted (going back to an older version keeps working). Ignored when it is
   * the same folder as `dataDir`.
   */
  legacyDir?: string;
  userSid: string;
  sealer: KeySealer | null;
  /** Default process.env.SystemRoot (to find System32\icacls.exe by absolute path, never through PATH). */
  systemRoot?: string;
  /** Owner + integrity label of the raw file (test seam). Default: PowerShell/icacls under `systemRoot`. */
  keySecurity?: KeySecurityPort;
}): Promise<{ key: Buffer; status: CtlKeyStatus }> {
  const dir = path.resolve(opts.dataDir);
  return withLock(dir, () => loadOrCreate(dir, opts));
}

/**
 * The raw file the loader is about to hand out keeps its DACL and label: read them (icacls, no owner) and, when they
 * are missing or wrong (a key written by an older version, a DACL widened by hand), rewrite the file with the same
 * bytes through `writeKeyFile`. Throws CtlKeyError when that is not possible: the key is then not used.
 */
async function ensureRawSecured(
  file: string,
  key: Buffer,
  userSid: string,
  tools: KeyFileTools,
): Promise<void> {
  let current: Awaited<ReturnType<KeySecurityPort['inspect']>> = null;
  try {
    current = await tools.security.inspect(file);
  } catch {
    current = null;
  }
  if (current !== null && verifyKeySecurity(current, userSid) === 'ok') return;
  await writeKeyFile(file, key, userSid, tools);
}

/**
 * The key of the folder used before USO-01, or null (none, unusable, unreadable: a migration that cannot read the old
 * files simply does not happen, a new key is created instead). Sealed copy first (the source of truth), then the raw
 * file of exactly 32 bytes. Read only.
 */
async function readLegacyKey(dir: string, sealer: KeySealer | null): Promise<Buffer | null> {
  try {
    if (sealer) {
      const sealed = await readSealed(path.join(dir, CTL_KEY_SEALED_FILE), sealer);
      if (sealed !== null && sealed !== 'unreadable') return sealed;
    }
    const raw = await readOrNull(path.join(dir, CTL_KEY_FILE));
    return raw?.length === CTL_KEY_BYTES ? raw : null;
  } catch {
    return null;
  }
}

function sameFolder(a: string, b: string): boolean {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

async function loadOrCreate(
  dir: string,
  opts: {
    legacyDir?: string;
    userSid: string;
    sealer: KeySealer | null;
    systemRoot?: string;
    keySecurity?: KeySecurityPort;
  },
): Promise<{ key: Buffer; status: CtlKeyStatus }> {
  if (!SID_PATTERN.test(opts.userSid))
    throw new CtlKeyError('SID_INVALID', 'ctl key: invalid user SID');
  const systemRoot = opts.systemRoot ?? process.env.SystemRoot;
  if (!systemRoot || !path.isAbsolute(systemRoot)) {
    throw new CtlKeyError('SYSTEM_ROOT_MISSING', 'ctl key: SystemRoot is not set');
  }
  const tools: KeyFileTools = {
    icacls: path.join(systemRoot, 'System32', 'icacls.exe'),
    security: opts.keySecurity ?? createKeySecurity({ systemRoot }),
  };
  const rawFile = path.join(dir, CTL_KEY_FILE);
  const sealedFile = path.join(dir, CTL_KEY_SEALED_FILE);

  try {
    await fsp.mkdir(dir, { recursive: true });
  } catch (error) {
    throw ioError('mkdir', error);
  }

  const sealer = await sealerReady(opts.sealer);
  const rawBytes = await readOrNull(rawFile);
  const raw = rawBytes?.length === CTL_KEY_BYTES ? rawBytes : null;
  const sealed = sealer ? await readSealed(sealedFile, sealer) : null;

  // USO-01: nothing usable here, the key of the old folder (if any) comes over, so the hooks reconfigured to read it
  // from here and the server keep agreeing on it. Same safe write as a new key (DACL + label read back, sealed copy).
  const legacyDir = opts.legacyDir;
  if (
    raw === null &&
    (sealed === null || sealed === 'unreadable') &&
    legacyDir !== undefined &&
    !sameFolder(legacyDir, dir)
  ) {
    const old = await readLegacyKey(path.resolve(legacyDir), sealer);
    if (old !== null) {
      await writeKeyFile(rawFile, old, opts.userSid, tools);
      if (sealer) await writeSealed(sealedFile, old, sealer);
      return keyResult(old, 'migrated');
    }
  }

  if (sealer) {
    if (sealed !== null && sealed !== 'unreadable') {
      if (raw && timingSafeEqual(raw, sealed)) {
        await ensureRawSecured(rawFile, sealed, opts.userSid, tools);
        return keyResult(sealed, 'loaded');
      }
      // Missing, truncated or different raw file: the sealed copy wins.
      await writeKeyFile(rawFile, sealed, opts.userSid, tools);
      return keyResult(sealed, 'restored_from_sealed');
    }
    // No usable sealed copy: keep the raw key and seal it, or create a fresh one.
    if (raw) {
      await ensureRawSecured(rawFile, raw, opts.userSid, tools);
      const ok = await writeSealed(sealedFile, raw, sealer);
      return keyResult(raw, ok ? 'resealed' : 'sealed_unavailable');
    }
    const fresh = randomBytes(CTL_KEY_BYTES);
    await writeKeyFile(rawFile, fresh, opts.userSid, tools);
    await writeSealed(sealedFile, fresh, sealer);
    return keyResult(fresh, 'created');
  }

  // No sealer (or DPAPI unavailable): the raw file is all we have. Never copy the key anywhere else in the clear.
  if (raw) {
    await ensureRawSecured(rawFile, raw, opts.userSid, tools);
    return keyResult(raw, 'sealed_unavailable');
  }
  const fresh = randomBytes(CTL_KEY_BYTES);
  await writeKeyFile(rawFile, fresh, opts.userSid, tools);
  return keyResult(fresh, 'created');
}
