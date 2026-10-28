// The 32-byte key of the control channel (HMAC between escritorio-hook-ctl.exe and the app server).
// The Rust client reads it IN THE CLEAR from a file (it does not call DPAPI), so the file `ctl.key` is raw bytes with
// an ACL for the user only (no inheritance). The source of truth is a sealed copy (`ctl.key.sealed`: DPAPI through
// Electron's safeStorage, injected as `KeySealer`): a raw file that is missing, truncated or different is rewritten from it.
// The key never goes to a log, an Error message or a string conversion of the objects returned here.
import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { inspect } from 'node:util';

export interface KeySealer {
  isAvailable(): Promise<boolean>;
  seal(plain: string): Promise<Buffer>;
  unseal(sealed: Buffer): Promise<string>;
}

export type CtlKeyStatus = 'created' | 'loaded' | 'restored_from_sealed' | 'sealed_unavailable' | 'resealed';

export const CTL_KEY_BYTES = 32;
export const CTL_KEY_FILE = 'ctl.key';
export const CTL_KEY_SEALED_FILE = 'ctl.key.sealed';

/** Windows SID in its string form, e.g. S-1-5-21-1-2-3-1001. Validated before it goes to icacls. */
export const SID_PATTERN = /^S-1-\d{1,10}(?:-\d{1,10}){1,15}$/;

const ICACLS_TIMEOUT_MS = 15_000;
const RENAME_RETRIES = 6;

export type CtlKeyErrorCode = 'SID_INVALID' | 'SYSTEM_ROOT_MISSING' | 'ICACLS_FAILED' | 'IO_ERROR';

/** Error without data: only a code and a fixed message. */
export class CtlKeyError extends Error {
  readonly code: CtlKeyErrorCode;
  constructor(code: CtlKeyErrorCode, message: string) {
    super(message);
    this.name = 'CtlKeyError';
    this.code = code;
  }
}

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
    execFile(exe, args, { windowsHide: true, timeout: ICACLS_TIMEOUT_MS, maxBuffer: 64 * 1024 }, (error) => {
      if (error) reject(new CtlKeyError('ICACLS_FAILED', 'ctl key: could not restrict the key file to the user'));
      else resolve();
    });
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

/**
 * Writes the raw key file with the user-only ACL. The temporary file is created EMPTY (flag 'wx'), locked down with
 * icacls and only then receives the bytes, so the key is never on disk with an inherited ACL. Any failure removes the
 * temporary file and throws without data.
 */
async function writeKeyFile(file: string, key: Buffer, userSid: string, icacls: string): Promise<void> {
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const handle = await fsp.open(tmp, 'wx');
    try {
      await execIcacls(icacls, [tmp, '/inheritance:r', '/grant:r', `*${userSid}:F`]);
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
  /** %LOCALAPPDATA%\Escritorio in production; `ctl.key` and `ctl.key.sealed` live here. */
  dataDir: string;
  userSid: string;
  sealer: KeySealer | null;
  /** Default process.env.SystemRoot (to find System32\icacls.exe by absolute path, never through PATH). */
  systemRoot?: string;
}): Promise<{ key: Buffer; status: CtlKeyStatus }> {
  const dir = path.resolve(opts.dataDir);
  return withLock(dir, () => loadOrCreate(dir, opts));
}

async function loadOrCreate(
  dir: string,
  opts: { userSid: string; sealer: KeySealer | null; systemRoot?: string },
): Promise<{ key: Buffer; status: CtlKeyStatus }> {
  if (!SID_PATTERN.test(opts.userSid)) throw new CtlKeyError('SID_INVALID', 'ctl key: invalid user SID');
  const systemRoot = opts.systemRoot ?? process.env.SystemRoot;
  if (!systemRoot || !path.isAbsolute(systemRoot)) {
    throw new CtlKeyError('SYSTEM_ROOT_MISSING', 'ctl key: SystemRoot is not set');
  }
  const icacls = path.join(systemRoot, 'System32', 'icacls.exe');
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

  if (sealer) {
    const sealed = await readSealed(sealedFile, sealer);
    if (sealed !== null && sealed !== 'unreadable') {
      if (raw && timingSafeEqual(raw, sealed)) return keyResult(sealed, 'loaded');
      // Missing, truncated or different raw file: the sealed copy wins.
      await writeKeyFile(rawFile, sealed, opts.userSid, icacls);
      return keyResult(sealed, 'restored_from_sealed');
    }
    // No usable sealed copy: keep the raw key and seal it, or create a fresh one.
    if (raw) {
      const ok = await writeSealed(sealedFile, raw, sealer);
      return keyResult(raw, ok ? 'resealed' : 'sealed_unavailable');
    }
    const fresh = randomBytes(CTL_KEY_BYTES);
    await writeKeyFile(rawFile, fresh, opts.userSid, icacls);
    await writeSealed(sealedFile, fresh, sealer);
    return keyResult(fresh, 'created');
  }

  // No sealer (or DPAPI unavailable): the raw file is all we have. Never copy the key anywhere else in the clear.
  if (raw) return keyResult(raw, 'sealed_unavailable');
  const fresh = randomBytes(CTL_KEY_BYTES);
  await writeKeyFile(rawFile, fresh, opts.userSid, icacls);
  return keyResult(fresh, 'created');
}
