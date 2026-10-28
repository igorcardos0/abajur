// API key store (SR-065, SR-098 to SR-102), with a reversible fake of safeStorage: no Electron, temporary folders only.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import nodeFsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { redactText } from '@escritorio/core/redact';

import {
  API_KEY_FILE_NAME,
  SECRETS_DIR_NAME,
  createApiKeyStore,
  type KnownSecretRegistry,
  type SafeStorageLike,
  type SecretsFs,
} from './index.ts';
import {
  BROAD_SIDS,
  checkDataDirAcl,
  getDataAclFindings,
  resetDataAclFindings,
  type DataAclGuard,
} from './data-acl.ts';
import { parseSddl, readSddlByIcacls } from './win-security.ts';

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-secrets-'));
  dirs.push(dir);
  return dir;
}

/** A unique fake key per test (never a real one); the format of the contract. */
function canaryKey(): string {
  return `sk-ant-api03-CANARIO-${randomBytes(24).toString('hex')}`;
}

interface FakeSafeStorage extends SafeStorageLike {
  available: boolean;
  failDecrypt: boolean;
  reEncrypt: boolean;
  encryptCalls: number;
}

/** Reversible: XOR 0x5a with a header, so the ciphertext never contains the plaintext. */
function fakeSafeStorage(): FakeSafeStorage {
  const fake: FakeSafeStorage = {
    available: true,
    failDecrypt: false,
    reEncrypt: false,
    encryptCalls: 0,
    isAsyncEncryptionAvailable: () => Promise.resolve(fake.available),
    encryptStringAsync: (plain) => {
      fake.encryptCalls += 1;
      const bytes = Buffer.from(plain, 'utf8').map((b) => b ^ 0x5a);
      return Promise.resolve(Buffer.concat([Buffer.from('FAKE1'), bytes]));
    },
    decryptStringAsync: (sealed) => {
      if (fake.failDecrypt || sealed.subarray(0, 5).toString() !== 'FAKE1') {
        return Promise.reject(new Error('Error while decrypting the ciphertext'));
      }
      const plain = Buffer.from(sealed.subarray(5).map((b) => b ^ 0x5a)).toString('utf8');
      return Promise.resolve({ result: plain, shouldReEncrypt: fake.reEncrypt });
    },
  };
  return fake;
}

function recordingRegistry(): KnownSecretRegistry & { values: Set<string>; log: string[] } {
  const values = new Set<string>();
  const log: string[] = [];
  return {
    values,
    log,
    register: (v) => {
      values.add(v);
      log.push('register');
    },
    unregister: (v) => {
      values.delete(v);
      log.push('unregister');
    },
  };
}

function setup(over: { fs?: SecretsFs; registry?: KnownSecretRegistry } = {}) {
  const dataDir = tempDir();
  const storage = fakeSafeStorage();
  const registry = over.registry ?? recordingRegistry();
  const warnings: string[] = [];
  const store = createApiKeyStore({
    dataDir,
    safeStorage: storage,
    registry,
    warn: (code) => warnings.push(code),
    ...(over.fs === undefined ? {} : { fs: over.fs }),
  });
  const file = path.join(dataDir, SECRETS_DIR_NAME, API_KEY_FILE_NAME);
  return { dataDir, storage, registry, warnings, store, file };
}

/** Every byte under `dir`, searched for the key in UTF-8 and UTF-16LE. */
function occurrencesIn(dir: string, key: string): number {
  let n = 0;
  const needles = [Buffer.from(key, 'utf8'), Buffer.from(key, 'utf16le')];
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const bytes = fs.readFileSync(path.join(entry.parentPath, entry.name));
    for (const needle of needles) if (bytes.includes(needle)) n += 1;
  }
  return n;
}

describe('ApiKeyStore', () => {
  it('set encrypts to <dataDir>\\secrets\\api-key.bin, status says configured, getApiKey decrypts', async () => {
    const { store, file, storage, dataDir, registry } = setup();
    const key = canaryKey();
    await store.open();
    expect(await store.status()).toEqual({ ok: true, data: { configured: false } });
    expect(await store.set(key)).toEqual({ ok: true, data: { configured: true } });
    expect(fs.existsSync(file)).toBe(true);
    expect(storage.encryptCalls).toBe(1);
    expect(occurrencesIn(dataDir, key)).toBe(0);
    expect(await store.status()).toEqual({ ok: true, data: { configured: true } });
    expect(await store.getApiKey()).toBe(key);
    expect((registry as ReturnType<typeof recordingRegistry>).values.has(key)).toBe(true);
    // Only the final file is left (no temporary file).
    expect(fs.readdirSync(path.dirname(file))).toEqual([API_KEY_FILE_NAME]);
  });

  it('KS-02: without encryption, set is refused with ENCRYPTION_UNAVAILABLE and nothing is written', async () => {
    const { store, storage, dataDir, file } = setup();
    storage.available = false;
    const key = canaryKey();
    const r = await store.set(key);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('ENCRYPTION_UNAVAILABLE');
    expect(fs.existsSync(file)).toBe(false);
    expect(storage.encryptCalls).toBe(0);
    expect(occurrencesIn(dataDir, key)).toBe(0);
    expect(JSON.stringify(r)).not.toContain(key);
  });

  it('encryptStringAsync throwing is refused the same way (no plaintext fallback)', async () => {
    const { store, storage, file } = setup();
    storage.encryptStringAsync = () => Promise.reject(new Error('boom'));
    const r = await store.set(canaryKey());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('ENCRYPTION_UNAVAILABLE');
    expect(fs.existsSync(file)).toBe(false);
  });

  it('KS-08: a file that cannot be decrypted reads as not configured, getApiKey is null, a new set works', async () => {
    const first = setup();
    const key = canaryKey();
    await first.store.set(key);
    const storage = fakeSafeStorage();
    storage.failDecrypt = true;
    const warnings: string[] = [];
    const reopened = createApiKeyStore({
      dataDir: first.dataDir,
      safeStorage: storage,
      registry: recordingRegistry(),
      warn: (c) => warnings.push(c),
    });
    await reopened.open();
    expect(warnings).toContain('open_decrypt_failed');
    expect(await reopened.status()).toEqual({ ok: true, data: { configured: false } });
    expect(await reopened.getApiKey()).toBeNull();
    storage.failDecrypt = false;
    const other = canaryKey();
    expect(await reopened.set(other)).toEqual({ ok: true, data: { configured: true } });
    expect(await reopened.getApiKey()).toBe(other);
    expect(warnings.join(' ')).not.toContain(key);
  });

  it('SR-101: remove deletes the file and unregisters the value; getApiKey is null afterwards', async () => {
    const { store, file, registry } = setup();
    const key = canaryKey();
    await store.set(key);
    expect(await store.remove()).toEqual({ ok: true, data: { configured: false } });
    expect(fs.existsSync(file)).toBe(false);
    expect((registry as ReturnType<typeof recordingRegistry>).values.size).toBe(0);
    expect(await store.getApiKey()).toBeNull();
    expect(await store.status()).toEqual({ ok: true, data: { configured: false } });
    // Removing again is fine (nothing to remove).
    expect(await store.remove()).toEqual({ ok: true, data: { configured: false } });
  });

  it('replacement is atomic: the new key is registered, the old one unregistered, one file on disk', async () => {
    const { store, file, registry } = setup();
    const rec = registry as ReturnType<typeof recordingRegistry>;
    const a = canaryKey();
    const b = canaryKey();
    await store.set(a);
    await store.set(b);
    expect([...rec.values]).toEqual([b]);
    expect(await store.getApiKey()).toBe(b);
    expect(fs.readdirSync(path.dirname(file))).toEqual([API_KEY_FILE_NAME]);
  });

  it('a failed rename leaves the previous key in place and removes the temporary file', async () => {
    const real: SecretsFs = {
      mkdir: (d, o) => nodeFsp.mkdir(d, o),
      readFile: (f) => nodeFsp.readFile(f),
      writeFile: (f, d, o) => nodeFsp.writeFile(f, d, o),
      open: (f, fl) => nodeFsp.open(f, fl),
      rename: (a, b) => nodeFsp.rename(a, b),
      rm: (f, o) => nodeFsp.rm(f, o),
      stat: (f) => nodeFsp.stat(f),
    };
    let failRename = false;
    const flaky: SecretsFs = {
      ...real,
      rename: (a, b) =>
        failRename
          ? Promise.reject(Object.assign(new Error('denied'), { code: 'EXDEV' }))
          : real.rename(a, b),
    };
    const { store, file } = setup({ fs: flaky });
    const a = canaryKey();
    await store.set(a);
    failRename = true;
    const r = await store.set(canaryKey());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('INTERNAL_ERROR');
    expect(await store.getApiKey()).toBe(a);
    expect(fs.readdirSync(path.dirname(file))).toEqual([API_KEY_FILE_NAME]);
  });

  it('validates the format like the contract and never echoes the value', async () => {
    const { store, file } = setup();
    for (const bad of ['short', 'has space inside the key value!!', 'x'.repeat(513), '']) {
      const r = await store.set(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('VALIDATION_FAILED');
      if (bad !== '') expect(JSON.stringify(r)).not.toContain(bad);
    }
    expect(fs.existsSync(file)).toBe(false);
  });

  it('shouldReEncrypt rewrites the ciphertext (the OS rotated its key)', async () => {
    const { store, storage } = setup();
    const key = canaryKey();
    await store.set(key);
    storage.reEncrypt = true;
    expect(await store.getApiKey()).toBe(key);
    expect(storage.encryptCalls).toBe(2);
  });

  it('set and remove issued together run one after the other', async () => {
    const { store, file } = setup();
    const key = canaryKey();
    const [s, r] = await Promise.all([store.set(key), store.remove()]);
    expect(s.ok && r.ok).toBe(true);
    expect(fs.existsSync(file)).toBe(false);
    expect(await store.getApiKey()).toBeNull();
  });

  it('SR-065 with the real redact: open() registers the stored key, remove() forgets it', async () => {
    const dataDir = tempDir();
    const storage = fakeSafeStorage();
    const key = `zq${randomBytes(20).toString('hex')}`; // matches no pattern: only the registry masks it
    const writer = createApiKeyStore({ dataDir, safeStorage: storage, warn: () => undefined });
    await writer.set(key);
    expect(redactText(`saida: ${key} fim`)).not.toContain(key);
    await writer.remove();
    expect(redactText(`saida: ${key} fim`)).toContain(key);
    await writer.set(key);
    // A new process: nothing registered until open().
    await writer.remove();
    const other = `zq${randomBytes(20).toString('hex')}`;
    const first = createApiKeyStore({ dataDir, safeStorage: storage, warn: () => undefined });
    await first.set(other);
    const reopened = createApiKeyStore({ dataDir, safeStorage: storage, warn: () => undefined });
    await reopened.open();
    expect(redactText(other)).not.toContain(other);
    await reopened.remove();
    await first.remove();
    expect(redactText(other)).toContain(other);
  });

  it('SR-100 canary: the key is in no console output, warning, Result or file in clear', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const dataDir = tempDir();
    const storage = fakeSafeStorage();
    const key = canaryKey();
    const outputs: unknown[] = [];
    const store = createApiKeyStore({ dataDir, safeStorage: storage }); // default warn = console.warn
    await store.open();
    outputs.push(await store.set(key), await store.status(), await store.set(key));
    storage.available = false;
    outputs.push(await store.set(`${key}x`), (await store.getApiKey()) === key);
    storage.available = true;
    storage.failDecrypt = true;
    outputs.push(await store.getApiKey(), await store.status());
    storage.failDecrypt = false;
    outputs.push(await store.remove(), await store.status());
    const printed = spies.flatMap((s) => s.mock.calls.flat().map((x) => String(x)));
    expect(printed.join('\n')).not.toContain(key);
    expect(JSON.stringify(outputs)).not.toContain(key);
    expect(occurrencesIn(dataDir, key)).toBe(0);
  });
});

describe('ApiKeyStore: SR-012 on the secrets folder (O2-BE-03d.2)', { timeout: 60_000 }, () => {
  /** A guard that records what it was asked and in which order relative to the fs calls. */
  function recordingGuard(events: string[]): DataAclGuard {
    return {
      secure: (targets) => {
        events.push(`secure:${targets.map((t) => `${t.role}=${path.basename(t.path)}`).join(',')}`);
        return Promise.resolve(
          targets.map((t) => ({
            role: t.role,
            status: 'ok' as const,
            protected: true,
            checkedAt: 0,
          })),
        );
      },
    };
  }

  function tracingFs(events: string[]): SecretsFs {
    return {
      mkdir: (d, o) => {
        events.push('mkdir');
        return nodeFsp.mkdir(d, o);
      },
      readFile: (f) => nodeFsp.readFile(f),
      writeFile: (f, d, o) => {
        events.push('writeFile');
        return nodeFsp.writeFile(f, d, o);
      },
      open: (f, fl) => nodeFsp.open(f, fl),
      rename: (a, b) => nodeFsp.rename(a, b),
      rm: (f, o) => nodeFsp.rm(f, o),
      stat: (f) => nodeFsp.stat(f),
    };
  }

  it('the folder is secured right after it is created and BEFORE the ciphertext is written', async () => {
    const events: string[] = [];
    const store = createApiKeyStore({
      dataDir: tempDir(),
      safeStorage: fakeSafeStorage(),
      registry: recordingRegistry(),
      fs: tracingFs(events),
      dataAcl: recordingGuard(events),
      warn: () => undefined,
    });
    await store.open(); // no secrets folder yet: nothing to check
    expect(events).toEqual([]);
    await store.set(canaryKey());
    expect(events).toEqual(['mkdir', 'secure:secrets=secrets', 'writeFile']);
  });

  it('open() checks an existing folder; dataAcl: null skips the guard', async () => {
    const dataDir = tempDir();
    fs.mkdirSync(path.join(dataDir, SECRETS_DIR_NAME));
    const events: string[] = [];
    await createApiKeyStore({
      dataDir,
      safeStorage: fakeSafeStorage(),
      dataAcl: recordingGuard(events),
    }).open();
    expect(events).toEqual(['secure:secrets=secrets']);
    const none: string[] = [];
    const skipped = createApiKeyStore({
      dataDir,
      safeStorage: fakeSafeStorage(),
      fs: tracingFs(none),
      dataAcl: null,
    });
    await skipped.set(canaryKey());
    expect(none).toEqual(['mkdir', 'writeFile']);
  });

  it('real guard: the secrets folder gets the protected DACL (user, SYSTEM, Administrators only)', async () => {
    resetDataAclFindings();
    const { store, dataDir, warnings } = setup();
    await store.set(canaryKey());
    const sddl = await readSddlByIcacls(path.join(dataDir, SECRETS_DIR_NAME));
    const dacl = sddl === null ? undefined : parseSddl(sddl)?.dacl;
    if (dacl === undefined || dacl === 'null') throw new Error('no DACL');
    expect(dacl.flags).toContain('P');
    expect(dacl.aces).toHaveLength(3);
    for (const broad of BROAD_SIDS) expect(dacl.aces.some((a) => a.sid === broad)).toBe(false);
    expect(getDataAclFindings()).toEqual([
      expect.objectContaining({ role: 'secrets', status: 'ok', protected: true }),
    ]);
    expect(warnings).toEqual([]);
  });

  it('real guard: a broad secrets folder is reported at open (data_acl_broad), left as is, and the key still works', async () => {
    resetDataAclFindings();
    const first = setup();
    const key = canaryKey();
    await first.store.set(key);
    const secretsDir = path.join(first.dataDir, SECRETS_DIR_NAME);
    await new Promise<void>((resolve, reject) => {
      execFile(
        path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'),
        [secretsDir, '/grant', '*S-1-5-32-545:R'],
        { windowsHide: true, timeout: 20_000 },
        (e) => {
          if (e) reject(new Error('icacls failed'));
          else resolve();
        },
      );
    });
    const warnings: string[] = [];
    const reopened = createApiKeyStore({
      dataDir: first.dataDir,
      safeStorage: first.storage,
      registry: recordingRegistry(),
      warn: (c) => warnings.push(c),
    });
    await reopened.open();
    expect(warnings).toEqual(['data_acl_broad']);
    expect(getDataAclFindings()).toEqual([
      expect.objectContaining({ role: 'secrets', status: 'broad', sids: ['S-1-5-32-545'] }),
    ]);
    expect(await checkDataDirAcl(secretsDir)).toEqual({ status: 'broad', sids: ['S-1-5-32-545'] });
    expect(await reopened.getApiKey()).toBe(key);
    expect(warnings.join(' ')).not.toContain(key);
  });
});
