// API key store, failure paths (O3-CORR-2.3, QA-121): disk failures on write and read, a safeStorage that is
// unavailable or throws, corrupted files, a removal that fails. Reversible fake of safeStorage, temporary folders,
// obviously fake keys; no Electron, no ACL guard (the guard has its own tests).
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import nodeFsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  API_KEY_FILE_NAME,
  SECRETS_DIR_NAME,
  createApiKeyStore,
  type KnownSecretRegistry,
  type SafeStorageLike,
  type SecretsFs,
} from './index.ts';

const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-secrets-err-'));
  dirs.push(dir);
  return dir;
}

/** A unique, obviously fake key per test (format of the contract: 20..512 characters, no whitespace). */
function fakeKey(): string {
  return `FAKE-KEY-NOT-REAL-${randomBytes(12).toString('hex')}`;
}

interface FakeSafeStorage extends SafeStorageLike {
  availability: 'yes' | 'no' | 'throws';
  encrypt: 'ok' | 'throws' | 'empty' | 'not-bytes';
  decrypt: 'ok' | 'throws' | 'short';
  reEncrypt: boolean;
  decryptCalls: number;
}

/** Reversible: XOR 0x5a behind a header, so the ciphertext never holds the plaintext. */
function fakeSafeStorage(): FakeSafeStorage {
  const fake: FakeSafeStorage = {
    availability: 'yes',
    encrypt: 'ok',
    decrypt: 'ok',
    reEncrypt: false,
    decryptCalls: 0,
    isAsyncEncryptionAvailable: () => {
      if (fake.availability === 'throws') return Promise.reject(new Error('dpapi down'));
      return Promise.resolve(fake.availability === 'yes');
    },
    encryptStringAsync: (plain) => {
      if (fake.encrypt === 'throws') return Promise.reject(new Error('encrypt boom'));
      if (fake.encrypt === 'empty') return Promise.resolve(Buffer.alloc(0));
      if (fake.encrypt === 'not-bytes') return Promise.resolve('text' as unknown as Buffer);
      const bytes = Buffer.from(plain, 'utf8').map((b) => b ^ 0x5a);
      return Promise.resolve(Buffer.concat([Buffer.from('FAKE1'), bytes]));
    },
    decryptStringAsync: (sealed) => {
      fake.decryptCalls += 1;
      if (fake.decrypt === 'throws') return Promise.reject(new Error('decrypt boom'));
      if (fake.decrypt === 'short')
        return Promise.resolve({ result: 'short', shouldReEncrypt: false });
      const plain = Buffer.from(sealed.subarray(5).map((b) => b ^ 0x5a)).toString('utf8');
      return Promise.resolve({ result: plain, shouldReEncrypt: fake.reEncrypt });
    },
  };
  return fake;
}

const realFs: SecretsFs = {
  mkdir: (d, o) => nodeFsp.mkdir(d, o),
  readFile: (f) => nodeFsp.readFile(f),
  writeFile: (f, d, o) => nodeFsp.writeFile(f, d, o),
  open: (f, fl) => nodeFsp.open(f, fl),
  rename: (a, b) => nodeFsp.rename(a, b),
  rm: (f, o) => nodeFsp.rm(f, o),
  stat: (f) => nodeFsp.stat(f),
};

function errno(code: string): Error {
  return Object.assign(new Error(code), { code });
}

function recordingRegistry(): KnownSecretRegistry & { values: Set<string> } {
  const values = new Set<string>();
  return {
    values,
    register: (v) => {
      values.add(v);
    },
    unregister: (v) => {
      values.delete(v);
    },
  };
}

function setup(
  over: { fs?: Partial<SecretsFs>; registry?: KnownSecretRegistry; dataDir?: string } = {},
) {
  const dataDir = over.dataDir ?? tempDir();
  const storage = fakeSafeStorage();
  const registry = over.registry ?? recordingRegistry();
  const warnings: string[] = [];
  const store = createApiKeyStore({
    dataDir,
    safeStorage: storage,
    registry,
    fs: { ...realFs, ...over.fs },
    dataAcl: null,
    warn: (code) => warnings.push(code),
  });
  const dir = path.join(dataDir, SECRETS_DIR_NAME);
  const file = path.join(dir, API_KEY_FILE_NAME);
  return { dataDir, dir, file, storage, registry, warnings, store };
}

/** A store that already holds `key` on disk, reopened with the given fs (a new process). */
async function seeded(over: { fs?: Partial<SecretsFs>; registry?: KnownSecretRegistry } = {}) {
  const first = setup();
  const key = fakeKey();
  await first.store.set(key);
  const again = setup({ ...over, dataDir: first.dataDir });
  again.storage.reEncrypt = false;
  return { ...again, key };
}

/**
 * Resolves `promise` while moving the fake clock forward: the real disk calls before each retry take real time, so a
 * single `advanceTimersByTimeAsync` would run before the timer exists.
 */
async function withClock<T>(promise: Promise<T>): Promise<T> {
  const state = { done: false };
  const tracked = promise.finally(() => {
    state.done = true;
  });
  while (!state.done) {
    await vi.advanceTimersByTimeAsync(250);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return tracked;
}

function listing(dir: string): string[] {
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
}

describe('set: the disk fails', () => {
  it('mkdir failing is a generic failure, with a stable code, and nothing is written', async () => {
    const { store, warnings, dir, registry } = setup({
      fs: { mkdir: () => Promise.reject(errno('EACCES')) },
    });
    const key = fakeKey();
    const r = await store.set(key);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('INTERNAL_ERROR');
    expect(warnings).toEqual(['set_mkdir_failed']);
    expect(listing(dir)).toEqual([]);
    expect((registry as ReturnType<typeof recordingRegistry>).values.size).toBe(0);
    expect(JSON.stringify(r) + warnings.join(' ')).not.toContain(key);
    expect(await store.status()).toEqual({ ok: true, data: { configured: false } });
  });

  it('writeFile failing (disk full) leaves no temporary file and keeps the previous key', async () => {
    let failWrite = false;
    const { store, warnings, dir, file } = setup({
      fs: {
        writeFile: (f, d, o) =>
          failWrite ? Promise.reject(errno('ENOSPC')) : nodeFsp.writeFile(f, d, o),
      },
    });
    const previous = fakeKey();
    await store.set(previous);
    const before = fs.readFileSync(file);
    failWrite = true;
    const r = await store.set(fakeKey());
    expect(r.ok).toBe(false);
    expect(warnings).toEqual(['set_write_failed']);
    expect(listing(dir)).toEqual([API_KEY_FILE_NAME]);
    expect(Buffer.compare(fs.readFileSync(file), before)).toBe(0);
    expect(await store.getApiKey()).toBe(previous);
  });

  it('a failure while syncing removes the temporary file; a failing removal does not hide the error', async () => {
    const { store, warnings, dir } = setup({
      fs: { open: () => Promise.reject(errno('EIO')) },
    });
    const r = await store.set(fakeKey());
    expect(r.ok).toBe(false);
    expect(warnings).toEqual(['set_write_failed']);
    expect(listing(dir)).toEqual([]);

    const stubborn = setup({
      fs: {
        open: () => Promise.reject(errno('EIO')),
        rm: () => Promise.reject(errno('EPERM')),
      },
    });
    const again = await stubborn.store.set(fakeKey());
    expect(again.ok).toBe(false);
    expect(stubborn.warnings).toEqual(['set_write_failed']);
    // The temporary file is still there (it could not be deleted) but the key file is not.
    expect(listing(stubborn.dir).some((n) => n === API_KEY_FILE_NAME)).toBe(false);
  });

  it('a rename held by an antivirus is retried and then succeeds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    let busy = 3;
    const { store, file, warnings } = setup({
      fs: {
        rename: (a, b) => {
          if (busy > 0) {
            busy -= 1;
            return Promise.reject(errno(busy % 2 === 0 ? 'EBUSY' : 'EACCES'));
          }
          return nodeFsp.rename(a, b);
        },
      },
    });
    const key = fakeKey();
    expect(await withClock(store.set(key))).toEqual({ ok: true, data: { configured: true } });
    expect(busy).toBe(0);
    expect(fs.existsSync(file)).toBe(true);
    expect(warnings).toEqual([]);
  });

  it('a rename that stays busy gives up after the last delay: failure, temp file removed, old key kept', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    let hold = false;
    let attempts = 0;
    const { store, dir, warnings } = setup({
      fs: {
        rename: (a, b) => {
          if (!hold) return nodeFsp.rename(a, b);
          attempts += 1;
          return Promise.reject(errno('EPERM'));
        },
      },
    });
    const previous = fakeKey();
    await store.set(previous);
    hold = true;
    const r = await withClock(store.set(fakeKey()));
    expect(r.ok).toBe(false);
    expect(attempts).toBe(9); // the first try plus the eight delays
    expect(warnings).toEqual(['set_write_failed']);
    expect(listing(dir)).toEqual([API_KEY_FILE_NAME]);
    hold = false;
    expect(await store.getApiKey()).toBe(previous);
  });
});

describe('set: safeStorage', () => {
  it('safeStorage that cannot tell whether it is available is treated as unavailable', async () => {
    const { store, storage, warnings, dir } = setup();
    storage.availability = 'throws';
    const r = await store.set(fakeKey());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('ENCRYPTION_UNAVAILABLE');
    expect(warnings).toEqual(['set_encryption_unavailable']);
    expect(listing(dir)).toEqual([]);
  });

  it('an encryption that throws, returns nothing or returns something that is not bytes writes nothing', async () => {
    for (const mode of ['throws', 'empty', 'not-bytes'] as const) {
      const { store, storage, warnings, dir } = setup();
      storage.encrypt = mode;
      const key = fakeKey();
      const r = await store.set(key);
      expect(r.ok, mode).toBe(false);
      if (!r.ok) expect(r.error.code, mode).toBe('ENCRYPTION_UNAVAILABLE');
      expect(warnings, mode).toEqual(['set_encrypt_failed']);
      expect(listing(dir), mode).toEqual([]);
      expect(JSON.stringify(r), mode).not.toContain(key);
    }
  });

  it('a registry that refuses the value does not undo the save: the key is on disk and a warning is logged', async () => {
    const registry: KnownSecretRegistry = {
      register: () => {
        throw new Error('too short for the registry');
      },
      unregister: () => undefined,
    };
    const { store, warnings, file } = setup({ registry });
    const key = fakeKey();
    expect(await store.set(key)).toEqual({ ok: true, data: { configured: true } });
    expect(warnings).toEqual(['known_secret_register_failed']);
    expect(fs.existsSync(file)).toBe(true);
    expect(await store.getApiKey()).toBe(key);
  });
});

describe('remove', () => {
  it('a failing removal is reported, the file and the registered value stay, nothing hangs', async () => {
    let failRm = false;
    const registry = recordingRegistry();
    const { store, warnings, file } = setup({
      registry,
      fs: { rm: (f, o) => (failRm ? Promise.reject(errno('EBUSY')) : nodeFsp.rm(f, o)) },
    });
    const key = fakeKey();
    await store.set(key);
    failRm = true;
    const r = await store.remove();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('INTERNAL_ERROR');
    expect(warnings).toEqual(['remove_failed']);
    expect(fs.existsSync(file)).toBe(true);
    expect(registry.values.has(key)).toBe(true);
    expect(await store.status()).toEqual({ ok: true, data: { configured: true } });
    failRm = false;
    // A later attempt works.
    expect(await store.remove()).toEqual({ ok: true, data: { configured: false } });
    expect(fs.existsSync(file)).toBe(false);
    expect(registry.values.size).toBe(0);
  });

  it('removing when there is no file and no key succeeds and logs nothing', async () => {
    const { store, warnings } = setup();
    expect(await store.remove()).toEqual({ ok: true, data: { configured: false } });
    expect(warnings).toEqual([]);
  });

  it('an unregister that throws is logged and the removal still succeeds', async () => {
    const registry: KnownSecretRegistry = {
      register: () => undefined,
      unregister: () => {
        throw new Error('boom');
      },
    };
    const { store, warnings, file } = setup({ registry });
    await store.set(fakeKey());
    expect(await store.remove()).toEqual({ ok: true, data: { configured: false } });
    expect(warnings).toEqual(['known_secret_unregister_failed']);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('replacing a key whose predecessor cannot be unregistered logs it and keeps the new one', async () => {
    let failUnregister = false;
    const values = new Set<string>();
    const registry: KnownSecretRegistry = {
      register: (v) => {
        values.add(v);
      },
      unregister: (v) => {
        if (failUnregister) throw new Error('boom');
        values.delete(v);
      },
    };
    const { store, warnings } = setup({ registry });
    const first = fakeKey();
    const second = fakeKey();
    await store.set(first);
    failUnregister = true;
    await store.set(second);
    expect(warnings).toEqual(['known_secret_unregister_failed']);
    expect(values.has(second)).toBe(true);
    expect(await store.getApiKey()).toBe(second);
  });
});

describe('open and getApiKey: the file on disk is bad', () => {
  it('no file: open and getApiKey are silent and the key is absent', async () => {
    const { store, warnings } = setup();
    await store.open();
    expect(await store.getApiKey()).toBeNull();
    expect(warnings).toEqual([]);
    expect(await store.status()).toEqual({ ok: true, data: { configured: false } });
  });

  it('open is idempotent: the ciphertext is decrypted once', async () => {
    const { store, storage, key } = await seeded();
    await Promise.all([store.open(), store.open()]);
    await store.open();
    expect(storage.decryptCalls).toBe(1);
    expect(await store.getApiKey()).toBe(key);
  });

  it('an empty file is invalid: not configured, the code is logged, and a new key replaces it', async () => {
    const { store, file, warnings } = setup();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
    await store.open();
    expect(warnings).toEqual(['open_file_invalid']);
    expect(await store.status()).toEqual({ ok: true, data: { configured: false } });
    expect(await store.getApiKey()).toBeNull();
    expect(warnings).toEqual(['open_file_invalid', 'get_file_invalid']);
    const key = fakeKey();
    expect(await store.set(key)).toEqual({ ok: true, data: { configured: true } });
    expect(await store.status()).toEqual({ ok: true, data: { configured: true } });
    expect(await store.getApiKey()).toBe(key);
  });

  it('a file larger than any ciphertext of ours is invalid and is never read', async () => {
    const reads: string[] = [];
    const { store, file, warnings } = setup({
      fs: {
        readFile: (f) => {
          reads.push(f);
          return nodeFsp.readFile(f);
        },
      },
    });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.alloc(64 * 1024 + 1, 1));
    await store.open();
    expect(warnings).toEqual(['open_file_invalid']);
    expect(reads).toEqual([]);
    expect(await store.status()).toEqual({ ok: true, data: { configured: false } });
  });

  it('a folder where the file should be is invalid and status does not call it configured', async () => {
    const { store, file, warnings } = setup();
    fs.mkdirSync(file, { recursive: true });
    await store.open();
    expect(warnings).toEqual(['open_file_invalid']);
    expect(await store.status()).toEqual({ ok: true, data: { configured: false } });
    expect(await store.getApiKey()).toBeNull();
  });

  it('a file that cannot be read is a read failure, still counted as present, and it is retried later', async () => {
    let failRead = true;
    const { store, warnings, key } = await seeded({
      fs: { readFile: (f) => (failRead ? Promise.reject(errno('EIO')) : nodeFsp.readFile(f)) },
    });
    await store.open();
    expect(warnings).toEqual(['open_read_failed']);
    expect(await store.status()).toEqual({ ok: true, data: { configured: true } });
    expect(await store.getApiKey()).toBeNull();
    expect(warnings).toEqual(['open_read_failed', 'get_read_failed']);
    failRead = false;
    expect(await store.getApiKey()).toBe(key);
  });

  it('a file that vanishes between the stat and the read reads as absent, without a warning', async () => {
    const { store, warnings } = await seeded({
      fs: { readFile: () => Promise.reject(errno('ENOENT')) },
    });
    await store.open();
    expect(await store.getApiKey()).toBeNull();
    expect(warnings).toEqual([]);
  });

  it('a stat that fails for another reason makes status say not configured and logs it', async () => {
    const { store, warnings } = setup({ fs: { stat: () => Promise.reject(errno('EACCES')) } });
    expect(await store.status()).toEqual({ ok: true, data: { configured: false } });
    expect(warnings).toEqual(['status_failed']);
  });

  it('status: an ENOENT or ENOTDIR on the path is "not configured" and silent', async () => {
    for (const code of ['ENOENT', 'ENOTDIR']) {
      const { store, warnings } = setup({ fs: { stat: () => Promise.reject(errno(code)) } });
      expect(await store.status(), code).toEqual({ ok: true, data: { configured: false } });
      expect(warnings, code).toEqual([]);
    }
  });

  it('safeStorage that throws on availability makes open and getApiKey fail with a code, not an exception', async () => {
    const { store, storage, warnings } = await seeded();
    storage.availability = 'throws';
    await store.open();
    expect(await store.getApiKey()).toBeNull();
    expect(warnings).toEqual(['open_encryption_unavailable', 'get_encryption_unavailable']);
    // Unavailable is temporary: the file still counts as configured.
    expect(await store.status()).toEqual({ ok: true, data: { configured: true } });
    storage.availability = 'yes';
    expect(typeof (await store.getApiKey())).toBe('string');
  });

  it('safeStorage reporting "not available" is handled the same way', async () => {
    const { store, storage, warnings } = await seeded();
    storage.availability = 'no';
    expect(await store.getApiKey()).toBeNull();
    expect(warnings).toEqual(['get_encryption_unavailable']);
  });

  it('a ciphertext that decrypts to something that is not a key is KS-08: not configured until replaced', async () => {
    const { store, storage, warnings, key } = await seeded();
    storage.decrypt = 'short';
    await store.open();
    expect(warnings).toEqual(['open_decrypted_invalid']);
    expect(await store.status()).toEqual({ ok: true, data: { configured: false } });
    expect(await store.getApiKey()).toBeNull();
    expect(warnings).toEqual(['open_decrypted_invalid', 'get_decrypted_invalid']);
    // The same file decrypts again once the OS cooperates: the flag clears on a good read.
    storage.decrypt = 'ok';
    expect(await store.getApiKey()).toBe(key);
    expect(await store.status()).toEqual({ ok: true, data: { configured: true } });
  });

  it('getApiKey: a decrypt failure is reported with its code and flips status; remove clears it', async () => {
    const { store, storage, warnings } = await seeded();
    storage.decrypt = 'throws';
    expect(await store.getApiKey()).toBeNull();
    expect(warnings).toEqual(['get_decrypt_failed']);
    expect(await store.status()).toEqual({ ok: true, data: { configured: false } });
    expect(await store.remove()).toEqual({ ok: true, data: { configured: false } });
    expect(await store.status()).toEqual({ ok: true, data: { configured: false } });
  });

  it('a registry that refuses the stored key at open only costs a warning: getApiKey still returns it', async () => {
    const registry: KnownSecretRegistry = {
      register: () => {
        throw new Error('refused');
      },
      unregister: () => undefined,
    };
    const { store, warnings, key } = await seeded({ registry });
    await store.open();
    expect(warnings).toEqual(['known_secret_register_failed']);
    expect(await store.getApiKey()).toBe(key);
  });
});

describe('shouldReEncrypt', () => {
  it('a failing rewrite is logged and does not lose the key that was just decrypted', async () => {
    const { store, storage, warnings, key, file } = await seeded({
      fs: { writeFile: () => Promise.reject(errno('ENOSPC')) },
    });
    storage.reEncrypt = true;
    const before = fs.readFileSync(file);
    expect(await store.getApiKey()).toBe(key);
    expect(warnings).toEqual(['reencrypt_failed']);
    expect(Buffer.compare(fs.readFileSync(file), before)).toBe(0);
  });

  it('an encryption that fails during the rewrite is also only a warning', async () => {
    const { store, storage, warnings, key } = await seeded();
    storage.reEncrypt = true;
    storage.encrypt = 'throws';
    expect(await store.getApiKey()).toBe(key);
    expect(warnings).toEqual(['reencrypt_failed']);
  });
});
