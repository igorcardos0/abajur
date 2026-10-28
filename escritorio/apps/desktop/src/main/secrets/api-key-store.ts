// API key store of the main (O2-BE-03c.3): implements `ApiKeyStore` (ports.ts) over Electron's asynchronous
// `safeStorage` (DPAPI on Windows, Electron 45: `isAsyncEncryptionAvailable` / `encryptStringAsync` /
// `decryptStringAsync`). Electron is injected (`SafeStorageLike`), so this module never imports it.
//
// SR-098: only the ciphertext ever touches the disk, in `<dataDir>\secrets\api-key.bin`, written atomically (temp file
//         in the same folder, fsync, rename over the old one). No encryption available => ENCRYPTION_UNAVAILABLE and
//         nothing is written (no plaintext, base64 or web-storage fallback). A file that cannot be decrypted (profile
//         migrated, KS-08) reads as "not configured": the user registers the key again; nothing hangs.
// SR-065: the key is registered as a known secret of the redact at `open()` (before the first event is ingested) and on
//         every `set`; the previous value is unregistered on `remove` and on replacement.
// SR-100/SR-102: the key never appears in a log, a problem or a result; `getApiKey` (session host only) is the one
//         place that returns it. Diagnostics are stable codes only.
// SR-101: `remove` deletes the file and drops the in-memory reference (the registered value). JavaScript strings
//         cannot be wiped; the store keeps no other copy.
import { randomBytes } from 'node:crypto';
import nodeFs from 'node:fs/promises';
import path from 'node:path';

import { IPC_CONTRACT, problem, type Result } from '@escritorio/contracts';
import { registerKnownSecret, unregisterKnownSecret } from '@escritorio/core/redact';

import { defaultDataAclGuard, type DataAclGuard } from './data-acl.ts';
import type { ApiKeyStore } from './ports.ts';

/** The slice of Electron's `safeStorage` used (the real object satisfies it; checked in electron-compat). */
export interface SafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

/** The slice of `node:fs/promises` used (a test seam: failures are injected through it). */
export interface SecretsFs {
  mkdir(dir: string, options: { recursive: true }): Promise<unknown>;
  readFile(file: string): Promise<Buffer>;
  writeFile(file: string, data: Uint8Array, options: { flag: 'wx' }): Promise<void>;
  open(file: string, flags: 'r+'): Promise<{ sync(): Promise<void>; close(): Promise<void> }>;
  rename(from: string, to: string): Promise<void>;
  rm(file: string, options: { force: true }): Promise<void>;
  stat(file: string): Promise<{ isFile(): boolean; size: number }>;
}

/** The redact registry (SR-060/SR-065); default `@escritorio/core/redact`. */
export interface KnownSecretRegistry {
  register(value: string): void;
  unregister(value: string): void;
}

export interface ApiKeyStoreOptions {
  /** `%LOCALAPPDATA%\Escritorio` (a temporary folder in tests). The file is `<dataDir>\secrets\api-key.bin`. */
  readonly dataDir: string;
  readonly safeStorage: SafeStorageLike;
  readonly fs?: SecretsFs;
  readonly registry?: KnownSecretRegistry;
  /** Stable codes only (default `console.warn('[secrets] <code>')`). */
  readonly warn?: (code: string) => void;
  /**
   * SR-012 guard of the `secrets` folder (default: the real one; `null` skips it): checked at `open()` when the folder
   * exists, and protected right after it is created, before the ciphertext is written. Codes: `data_acl_*`.
   */
  readonly dataAcl?: DataAclGuard | null;
}

export interface ApiKeyStoreImpl extends ApiKeyStore {
  /**
   * Startup (SR-065): decrypts the stored key, if any, and registers it as a known secret. Call it before the ingestor
   * starts and before any hosted session. Never throws; idempotent.
   */
  open(): Promise<void>;
}

export const SECRETS_DIR_NAME = 'secrets';
export const API_KEY_FILE_NAME = 'api-key.bin';
/** A ciphertext larger than this is not ours (the key is at most 512 characters). */
const MAX_CIPHERTEXT_BYTES = 64 * 1024;
const RENAME_RETRY_DELAYS_MS = [10, 20, 40, 80, 160, 200, 200, 200];
const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);

const defaultRegistry: KnownSecretRegistry = {
  register: (value) => {
    registerKnownSecret(value, 'chave_api');
  },
  unregister: (value) => {
    unregisterKnownSecret(value);
  },
};

const nodeSecretsFs: SecretsFs = {
  mkdir: (dir, options) => nodeFs.mkdir(dir, options),
  readFile: (file) => nodeFs.readFile(file),
  writeFile: (file, data, options) => nodeFs.writeFile(file, data, options),
  open: (file, flags) => nodeFs.open(file, flags),
  rename: (from, to) => nodeFs.rename(from, to),
  rm: (file, options) => nodeFs.rm(file, options),
  stat: (file) => nodeFs.stat(file),
};

function errnoOf(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

class StoreFailure extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`secrets: ${code}`);
    this.name = 'StoreFailure';
    this.code = code;
  }
}

const KEY_INVALID = (): Result<never> => ({
  ok: false,
  error: problem('VALIDATION_FAILED', {
    errors: [{ path: 'apiKey', code: 'INVALID_FORMAT', message: 'formato inválido' }],
  }),
});
const ENCRYPTION_UNAVAILABLE = (): Result<never> => ({
  ok: false,
  error: problem('ENCRYPTION_UNAVAILABLE', {
    detail: 'O Windows não ofereceu a criptografia do sistema; a chave não foi salva.',
  }),
});
const STORE_FAILED = (): Result<never> => ({
  ok: false,
  error: problem('INTERNAL_ERROR', { detail: 'Não foi possível guardar a chave.' }),
});
const REMOVE_FAILED = (): Result<never> => ({
  ok: false,
  error: problem('INTERNAL_ERROR', { detail: 'Não foi possível apagar a chave guardada.' }),
});

/** Same rule as the contract input of `setApiKey` (20..512 characters, no whitespace). */
export function isValidApiKey(value: unknown): value is string {
  return IPC_CONTRACT.setApiKey.input.safeParse({ apiKey: value }).success;
}

export function createApiKeyStore(options: ApiKeyStoreOptions): ApiKeyStoreImpl {
  const fs = options.fs ?? nodeSecretsFs;
  const registry = options.registry ?? defaultRegistry;
  const warn =
    options.warn ??
    ((code: string) => {
      console.warn(`[secrets] ${code}`);
    });
  const dir = path.join(options.dataDir, SECRETS_DIR_NAME);
  const file = path.join(dir, API_KEY_FILE_NAME);
  const dataAcl = options.dataAcl === undefined ? defaultDataAclGuard() : options.dataAcl;

  /** SR-012 pass on the secrets folder (never throws; a `broad` result is reported, not changed). */
  async function secureDir(): Promise<void> {
    await dataAcl?.secure([{ role: 'secrets', path: dir }], warn);
  }

  async function dirExists(): Promise<boolean> {
    try {
      await fs.stat(dir);
      return true;
    } catch {
      return false;
    }
  }

  /** The value currently registered in the redact (the only in-memory reference, needed to unregister it). */
  let registered: string | null = null;
  /** The stored file could not be decrypted (KS-08): it reads as "not configured" until replaced or removed. */
  let undecryptable = false;
  let opened: Promise<void> | null = null;
  /** set/remove/open run one at a time (an atomic replacement never interleaves with a removal). */
  let chain: Promise<unknown> = Promise.resolve();

  function serial<T>(job: () => Promise<T>): Promise<T> {
    const run = chain.then(job, job);
    chain = run.catch(() => undefined);
    return run;
  }

  function registerValue(value: string): void {
    if (registered === value) return;
    try {
      registry.register(value);
    } catch {
      // A value below the registry minimum cannot be a valid key (20+ characters): count it, keep going.
      warn('known_secret_register_failed');
      return;
    }
    if (registered !== null) unregisterValue();
    registered = value;
  }

  function unregisterValue(): void {
    if (registered === null) return;
    try {
      registry.unregister(registered);
    } catch {
      warn('known_secret_unregister_failed');
    }
    registered = null;
  }

  async function exists(): Promise<boolean> {
    try {
      return (await fs.stat(file)).isFile();
    } catch (error) {
      if (errnoOf(error) === 'ENOENT' || errnoOf(error) === 'ENOTDIR') return false;
      throw new StoreFailure('stat_failed');
    }
  }

  async function readCiphertext(): Promise<Buffer | null> {
    let data: Buffer;
    try {
      const info = await fs.stat(file);
      if (!info.isFile() || info.size === 0 || info.size > MAX_CIPHERTEXT_BYTES) {
        throw new StoreFailure('file_invalid');
      }
      data = await fs.readFile(file);
    } catch (error) {
      if (error instanceof StoreFailure) throw error;
      if (errnoOf(error) === 'ENOENT' || errnoOf(error) === 'ENOTDIR') return null;
      throw new StoreFailure('read_failed');
    }
    return data;
  }

  /** Decrypts the stored key. `null` = no file; throws StoreFailure with a code otherwise. */
  async function decryptStored(): Promise<string | null> {
    const data = await readCiphertext();
    if (data === null) return null;
    let available: boolean;
    try {
      available = await options.safeStorage.isAsyncEncryptionAvailable();
    } catch {
      available = false;
    }
    if (!available) throw new StoreFailure('encryption_unavailable');
    let decrypted: { result: string; shouldReEncrypt: boolean };
    try {
      decrypted = await options.safeStorage.decryptStringAsync(data);
    } catch {
      throw new StoreFailure('decrypt_failed');
    }
    const value = decrypted.result;
    if (!isValidApiKey(value)) throw new StoreFailure('decrypted_invalid');
    if (decrypted.shouldReEncrypt) {
      // The OS rotated its key: store the new ciphertext (best effort, the old one still decrypts).
      try {
        await writeAtomically(await options.safeStorage.encryptStringAsync(value));
      } catch {
        warn('reencrypt_failed');
      }
    }
    return value;
  }

  async function writeAtomically(data: Uint8Array): Promise<void> {
    try {
      await fs.mkdir(dir, { recursive: true });
    } catch {
      throw new StoreFailure('mkdir_failed');
    }
    await secureDir();
    const temp = path.join(dir, `.${API_KEY_FILE_NAME}.${randomBytes(6).toString('hex')}.tmp`);
    let created = false;
    try {
      await fs.writeFile(temp, data, { flag: 'wx' });
      created = true;
      const handle = await fs.open(temp, 'r+');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
      for (let attempt = 0; ; attempt += 1) {
        try {
          await fs.rename(temp, file);
          created = false;
          break;
        } catch (error) {
          const delay = RENAME_RETRY_DELAYS_MS[attempt];
          if (delay === undefined || !RETRYABLE.has(errnoOf(error) ?? '')) throw error;
          await sleep(delay);
        }
      }
    } catch {
      if (created) await fs.rm(temp, { force: true }).catch(() => undefined);
      throw new StoreFailure('write_failed');
    }
  }

  async function doOpen(): Promise<void> {
    if (await dirExists()) await secureDir();
    try {
      const value = await decryptStored();
      undecryptable = false;
      if (value !== null) registerValue(value);
    } catch (error) {
      const code = error instanceof StoreFailure ? error.code : 'open_failed';
      // KS-08: a file that cannot be decrypted asks for a new registration; nothing is logged but the code.
      if (code === 'decrypt_failed' || code === 'decrypted_invalid' || code === 'file_invalid') {
        undecryptable = true;
      }
      warn(`open_${code}`);
    }
  }

  return {
    open() {
      opened ??= serial(doOpen);
      return opened;
    },

    async status() {
      try {
        const present = await exists();
        return { ok: true, data: { configured: present && !undecryptable } };
      } catch {
        warn('status_failed');
        return { ok: true, data: { configured: false } };
      }
    },

    set(apiKey) {
      // Validated before anything else, without the value in the problem (the IPC already did it; defence in depth).
      if (!isValidApiKey(apiKey)) return Promise.resolve(KEY_INVALID());
      return serial(async (): Promise<Result<{ readonly configured: true }>> => {
        let available: boolean;
        try {
          available = await options.safeStorage.isAsyncEncryptionAvailable();
        } catch {
          available = false;
        }
        if (!available) {
          warn('set_encryption_unavailable');
          return ENCRYPTION_UNAVAILABLE();
        }
        let sealed: Buffer;
        try {
          sealed = await options.safeStorage.encryptStringAsync(apiKey);
        } catch {
          warn('set_encrypt_failed');
          return ENCRYPTION_UNAVAILABLE();
        }
        if (!(sealed instanceof Uint8Array) || sealed.length === 0) {
          warn('set_encrypt_failed');
          return ENCRYPTION_UNAVAILABLE();
        }
        try {
          await writeAtomically(sealed);
        } catch (error) {
          warn(`set_${error instanceof StoreFailure ? error.code : 'write_failed'}`);
          return STORE_FAILED();
        }
        // Replaced on disk: now the redact knows the new value and forgets the old one (SR-065/SR-101).
        undecryptable = false;
        registerValue(apiKey);
        return { ok: true, data: { configured: true } };
      });
    },

    remove() {
      return serial(async (): Promise<Result<{ readonly configured: false }>> => {
        try {
          await fs.rm(file, { force: true });
        } catch {
          warn('remove_failed');
          return REMOVE_FAILED();
        }
        undecryptable = false;
        unregisterValue();
        return { ok: true, data: { configured: false } };
      });
    },

    async getApiKey() {
      await (opened ?? Promise.resolve());
      try {
        const value = await serial(decryptStored);
        if (value === null) return null;
        undecryptable = false;
        registerValue(value);
        return value;
      } catch (error) {
        const code = error instanceof StoreFailure ? error.code : 'get_failed';
        if (code === 'decrypt_failed' || code === 'decrypted_invalid' || code === 'file_invalid') {
          undecryptable = true;
        }
        warn(`get_${code}`);
        return null;
      }
    },
  };
}
