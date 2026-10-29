import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSddl, readSddlByIcacls } from '../../secrets/win-security.ts';
import { CtlKeyError, loadOrCreateCtlKey, type KeySealer } from './ctl-key.ts';
import { createKeySecurity, windowsPowerShellEnv, type KeySecurityPort } from './key-security.ts';
import { lowIntegrityCanRead } from './low-integrity-runner.ts';

const SYSTEM_ROOT = process.env.SystemRoot ?? 'C:\\Windows';
const SYSTEM32 = path.join(SYSTEM_ROOT, 'System32');

function run(exe: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { windowsHide: true, timeout: 20_000 }, (error, stdout) => {
      if (error) reject(error instanceof Error ? error : new Error('exec failed'));
      else resolve(stdout);
    });
  });
}

let userSid = '';
let userName = '';

beforeAll(async () => {
  // `"desktop\igord","S-1-5-21-..."`
  const out = await run(path.join(SYSTEM32, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh']);
  const match = /^"([^"]+)","(S-[\d-]+)"/.exec(out.trim());
  if (!match) throw new Error('could not read the current user SID');
  userName = match[1] ?? '';
  userSid = match[2] ?? '';
});

let dir: string;
let root: string;

beforeEach(async () => {
  root = await fsp.mkdtemp(path.join(tmpdir(), 'escritorio-key-'));
  dir = path.join(root, 'data');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fsp.rm(root, { recursive: true, force: true });
});

/** Fake DPAPI: reversible, deterministic, and it can be switched off or made to fail. */
function fakeSealer(overrides: Partial<KeySealer> = {}): KeySealer {
  return {
    isAvailable: () => Promise.resolve(true),
    seal: (plain) => Promise.resolve(Buffer.from(`SEALED:${plain}`, 'utf8')),
    unseal: (sealed) => {
      const text = sealed.toString('utf8');
      if (!text.startsWith('SEALED:')) return Promise.reject(new Error('not sealed by me'));
      return Promise.resolve(text.slice('SEALED:'.length));
    },
    ...overrides,
  };
}

const rawPath = () => path.join(dir, 'ctl.key');
const sealedPath = () => path.join(dir, 'ctl.key.sealed');

async function names(): Promise<string[]> {
  return (await fsp.readdir(dir)).sort();
}

/** ACEs of a file according to `icacls.exe <file>` (absolute path, hidden window; localized names). */
async function aclOf(file: string): Promise<{ aces: string[]; label: string[]; text: string }> {
  const text = await run(path.join(SYSTEM32, 'icacls.exe'), [file]);
  const lines = text.split(/\r?\n/).filter((line) => line.includes(':('));
  // The mandatory label line is the one with the policy flags (NW/NR/NX); its account name is localized.
  const isLabel = (line: string) => /:\((?:NW|NR|NX)(?:,(?:NW|NR|NX))*\)\s*$/.test(line);
  return { aces: lines.filter((l) => !isLabel(l)), label: lines.filter(isLabel), text };
}

/** Owner of a file in S-1 form, read with Get-Acl (Windows PowerShell 5.1, hidden, path through the environment). */
function ownerOf(file: string): Promise<string> {
  const script =
    "$ErrorActionPreference='Stop'; [Console]::Out.Write((Get-Acl -LiteralPath $env:ESC_T).GetOwner([System.Security.Principal.SecurityIdentifier]).Value)";
  return new Promise((resolve, reject) => {
    execFile(
      path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      {
        windowsHide: true,
        timeout: 30_000,
        encoding: 'utf8',
        // QA-106: without the PSModulePath of PowerShell 7 (same helper as the product).
        env: windowsPowerShellEnv(process.env, { ESC_T: file }),
      },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`Get-Acl failed: ${stderr.trim().slice(0, 400)}`));
        else resolve(stdout.trim());
      },
    );
  });
}

/**
 * What O2-BE-03d asks of the raw key file, read back from disk: a protected DACL with ONE explicit ACE (the user, full
 * control), none of the broad or privileged trustees, and the mandatory label Medium with NO_WRITE_UP + NO_READ_UP.
 */
async function expectUserOnlyAcl(file: string): Promise<void> {
  const sddl = await readSddlByIcacls(file);
  expect(sddl).not.toBeNull();
  const parsed = parseSddl(sddl ?? '');
  const dacl = parsed?.dacl;
  if (dacl === undefined || dacl === 'null') throw new Error('no DACL');
  expect(dacl.flags).toContain('P'); // no inheritance
  expect(dacl.aces).toEqual([{ type: 'A', flags: '', rights: 'FA', sid: userSid }]);
  expect(parsed?.sacl).toMatchObject({
    aces: [{ type: 'ML', flags: '', rights: 'NWNR', sid: 'S-1-16-8192' }],
  });
  expect(sddl).toMatch(/S:[A-Z]*\(ML;;NWNR;;;ME\)$/);
  // The localized icacls view agrees: one ACE (the user, F, not inherited) and the label line with NW,NR.
  const { aces, label, text } = await aclOf(file);
  expect(aces).toHaveLength(1);
  expect(text.toLowerCase()).toContain(userName.toLowerCase());
  expect(text).not.toContain('(I)');
  expect(aces[0]).toMatch(/\(F\)\s*$/);
  expect(label).toHaveLength(1);
  expect(label[0]).toMatch(/:\(NW,NR\)\s*$/);
}

function load(
  sealer: KeySealer | null,
  extra: { systemRoot?: string; keySecurity?: KeySecurityPort } = {},
) {
  return loadOrCreateCtlKey({ dataDir: dir, userSid, sealer, ...extra });
}

/** A raw key as an older version wrote it: user-only DACL through icacls, no label. */
async function writeLegacyRawKey(bytes: Buffer): Promise<void> {
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(rawPath(), bytes);
  await run(path.join(SYSTEM32, 'icacls.exe'), [
    rawPath(),
    '/inheritance:r',
    '/grant:r',
    `*${userSid}:F`,
  ]);
}

/** The real port, with `apply` replaced (the per-load `inspect` stays real). */
function securityWith(apply: KeySecurityPort['apply']): KeySecurityPort & { calls: number } {
  const real = createKeySecurity();
  const port = {
    calls: 0,
    apply: (file: string, sid: string) => {
      port.calls += 1;
      return apply(file, sid);
    },
    inspect: (file: string) => real.inspect(file),
  };
  return port;
}

describe('ctl key: creation', { timeout: 60_000 }, () => {
  it('creates 32 random bytes, user-only ACL, no inheritance, and a sealed copy', async () => {
    const { key, status } = await load(fakeSealer());
    expect(status).toBe('created');
    expect(key).toHaveLength(32);
    const onDisk = await fsp.readFile(rawPath());
    expect(onDisk.length).toBe(32);
    expect(Buffer.compare(onDisk, key)).toBe(0);
    await expectUserOnlyAcl(rawPath());
    expect(await names()).toEqual(['ctl.key', 'ctl.key.sealed']); // no tmp left
    // sealed copy = base64 of seal(key in base64)
    const sealedText = await fsp.readFile(sealedPath(), 'utf8');
    expect(Buffer.from(sealedText, 'base64').toString('utf8')).toBe(
      `SEALED:${key.toString('base64')}`,
    );
  });

  it('two creations give different keys', async () => {
    const a = await load(null);
    await fsp.rm(dir, { recursive: true });
    const b = await load(null);
    expect(Buffer.compare(a.key, b.key)).not.toBe(0);
  });

  it('without a sealer: creates only the raw file; next load reports sealed_unavailable with the same key', async () => {
    const first = await load(null);
    expect(first.status).toBe('created');
    expect(await names()).toEqual(['ctl.key']);
    const second = await load(null);
    expect(second.status).toBe('sealed_unavailable');
    expect(Buffer.compare(second.key, first.key)).toBe(0);
    expect(await names()).toEqual(['ctl.key']); // never copied anywhere else in the clear
  });

  it('a sealer that is not available behaves as no sealer', async () => {
    const sealer = fakeSealer({ isAvailable: () => Promise.resolve(false) });
    expect((await load(sealer)).status).toBe('created');
    expect(await names()).toEqual(['ctl.key']);
    expect((await load(sealer)).status).toBe('sealed_unavailable');
  });

  it('creates the directory', async () => {
    await load(null);
    expect((await fsp.stat(dir)).isDirectory()).toBe(true);
  });

  it('if the sealer cannot seal, the key is still created and the raw file is used', async () => {
    const sealer = fakeSealer({ seal: () => Promise.reject(new Error('DPAPI exploded')) });
    const { key, status } = await load(sealer);
    expect(status).toBe('created');
    expect(await names()).toEqual(['ctl.key']);
    expect(key).toHaveLength(32);
  });
});

describe('ctl key: load, restore, reseal', { timeout: 60_000 }, () => {
  it('loads the same key when raw and sealed agree', async () => {
    const created = await load(fakeSealer());
    const loaded = await load(fakeSealer());
    expect(loaded.status).toBe('loaded');
    expect(Buffer.compare(loaded.key, created.key)).toBe(0);
  });

  it('restores the raw file from the sealed copy when it is missing', async () => {
    const created = await load(fakeSealer());
    await fsp.rm(rawPath());
    const restored = await load(fakeSealer());
    expect(restored.status).toBe('restored_from_sealed');
    expect(Buffer.compare(restored.key, created.key)).toBe(0);
    expect(Buffer.compare(await fsp.readFile(rawPath()), created.key)).toBe(0);
    await expectUserOnlyAcl(rawPath());
    expect(await names()).toEqual(['ctl.key', 'ctl.key.sealed']);
  });

  it('restores it when the raw file differs (the sealed copy is the truth)', async () => {
    const created = await load(fakeSealer());
    await fsp.writeFile(rawPath(), Buffer.alloc(32, 7));
    const restored = await load(fakeSealer());
    expect(restored.status).toBe('restored_from_sealed');
    expect(Buffer.compare(restored.key, created.key)).toBe(0);
    expect(Buffer.compare(await fsp.readFile(rawPath()), created.key)).toBe(0);
    await expectUserOnlyAcl(rawPath());
  });

  it.each([0, 10, 31, 33, 64])('restores it when the raw file has %i bytes', async (size) => {
    const created = await load(fakeSealer());
    await fsp.writeFile(rawPath(), Buffer.alloc(size, 1));
    const restored = await load(fakeSealer());
    expect(restored.status).toBe('restored_from_sealed');
    expect(Buffer.compare(restored.key, created.key)).toBe(0);
  });

  it('seals an existing raw key when the sealed copy is missing (resealed)', async () => {
    const created = await load(null);
    const resealed = await load(fakeSealer());
    expect(resealed.status).toBe('resealed');
    expect(Buffer.compare(resealed.key, created.key)).toBe(0);
    expect(await names()).toEqual(['ctl.key', 'ctl.key.sealed']);
    expect((await load(fakeSealer())).status).toBe('loaded');
  });

  it('uses the raw file when the sealer is unavailable, without touching the sealed copy', async () => {
    const created = await load(fakeSealer());
    const sealedBefore = await fsp.readFile(sealedPath());
    for (const sealer of [
      null,
      fakeSealer({ isAvailable: () => Promise.resolve(false) }),
      fakeSealer({ isAvailable: () => Promise.reject(new Error('safeStorage not ready')) }),
    ]) {
      const result = await load(sealer);
      expect(result.status).toBe('sealed_unavailable');
      expect(Buffer.compare(result.key, created.key)).toBe(0);
    }
    expect(Buffer.compare(await fsp.readFile(sealedPath()), sealedBefore)).toBe(0);
  });

  it('with a sealed copy it cannot read (another user/machine) and a good raw file, keeps the key and reseals', async () => {
    const created = await load(fakeSealer());
    await fsp.writeFile(sealedPath(), Buffer.from('lixo').toString('base64'));
    const result = await load(fakeSealer());
    expect(result.status).toBe('resealed');
    expect(Buffer.compare(result.key, created.key)).toBe(0);
    expect((await load(fakeSealer())).status).toBe('loaded');
  });

  it('with an unreadable sealed copy and no raw file, creates a new key and reseals it', async () => {
    await load(fakeSealer());
    await fsp.rm(rawPath());
    await fsp.writeFile(sealedPath(), Buffer.from('lixo').toString('base64'));
    const result = await load(fakeSealer());
    expect(result.status).toBe('created');
    expect(result.key).toHaveLength(32);
    expect((await load(fakeSealer())).status).toBe('loaded');
  });

  it('rejects a sealed copy that does not decode to exactly 32 bytes', async () => {
    const sealer = fakeSealer({
      unseal: () => Promise.resolve(Buffer.alloc(16).toString('base64')),
    });
    await load(fakeSealer());
    const raw = await fsp.readFile(rawPath());
    const result = await load(sealer);
    expect(result.status).toBe('resealed'); // sealed unusable -> kept the raw key
    expect(Buffer.compare(result.key, raw)).toBe(0);
  });

  it('replaces a raw file of the wrong size when there is no sealed copy', async () => {
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(rawPath(), 'curto');
    const result = await load(null);
    expect(result.status).toBe('created');
    expect(await fsp.readFile(rawPath())).toHaveLength(32);
    await expectUserOnlyAcl(rawPath());
  });

  it('two concurrent calls on the same folder end with the same key', async () => {
    const [a, b] = await Promise.all([load(fakeSealer()), load(fakeSealer())]);
    expect(Buffer.compare(a.key, b.key)).toBe(0);
    expect([a.status, b.status].sort()).toEqual(['created', 'loaded']);
  });
});

describe('ctl key: migration from the folder used before USO-01', { timeout: 90_000 }, () => {
  const legacyDir = () => path.join(root, 'legacy');
  const legacyRaw = () => path.join(legacyDir(), 'ctl.key');
  const legacySealed = () => path.join(legacyDir(), 'ctl.key.sealed');

  function loadMigrating(sealer: KeySealer | null) {
    return loadOrCreateCtlKey({ dataDir: dir, legacyDir: legacyDir(), userSid, sealer });
  }

  /** The legacy folder as an older version left it (created by the loader itself, in that folder). */
  async function legacyKey(sealer: KeySealer | null): Promise<Buffer> {
    const { key } = await loadOrCreateCtlKey({ dataDir: legacyDir(), userSid, sealer });
    return Buffer.from(key);
  }

  async function snapshot(file: string): Promise<Buffer | null> {
    try {
      return await fsp.readFile(file);
    } catch {
      return null;
    }
  }

  it('migrates the sealed key: status migrated, same key, raw + sealed in the new folder, old files intact', async () => {
    const old = await legacyKey(fakeSealer());
    const rawBefore = await snapshot(legacyRaw());
    const sealedBefore = await snapshot(legacySealed());
    const result = await loadMigrating(fakeSealer());
    expect(result.status).toBe('migrated');
    expect(Buffer.compare(result.key, old)).toBe(0);
    expect(await names()).toEqual(['ctl.key', 'ctl.key.sealed']);
    expect(Buffer.compare(await fsp.readFile(rawPath()), old)).toBe(0);
    await expectUserOnlyAcl(rawPath());
    const sealedText = await fsp.readFile(sealedPath(), 'utf8');
    expect(Buffer.from(sealedText, 'base64').toString('utf8')).toBe(
      `SEALED:${old.toString('base64')}`,
    );
    // The old files are not deleted nor changed (an older version keeps working).
    expect(await snapshot(legacyRaw())).toEqual(rawBefore);
    expect(await snapshot(legacySealed())).toEqual(sealedBefore);
    // From now on the new folder is the one used.
    const again = await loadMigrating(fakeSealer());
    expect(again.status).toBe('loaded');
    expect(Buffer.compare(again.key, old)).toBe(0);
  });

  it('the sealed copy wins over a different raw file in the old folder', async () => {
    const old = await legacyKey(fakeSealer());
    await fsp.writeFile(legacyRaw(), Buffer.alloc(32, 3));
    const result = await loadMigrating(fakeSealer());
    expect(result.status).toBe('migrated');
    expect(Buffer.compare(result.key, old)).toBe(0);
    expect(Buffer.compare(await fsp.readFile(legacyRaw()), Buffer.alloc(32, 3))).toBe(0);
  });

  it('migrates a raw key of 32 bytes when the old folder has no sealed copy (and seals it here)', async () => {
    const old = await legacyKey(null);
    expect((await fsp.readdir(legacyDir())).sort()).toEqual(['ctl.key']);
    const result = await loadMigrating(fakeSealer());
    expect(result.status).toBe('migrated');
    expect(Buffer.compare(result.key, old)).toBe(0);
    expect(await names()).toEqual(['ctl.key', 'ctl.key.sealed']);
    await expectUserOnlyAcl(rawPath());
    expect((await fsp.readdir(legacyDir())).sort()).toEqual(['ctl.key']);
  });

  it('migrates the raw key without a sealer too (only the raw file is written)', async () => {
    const old = await legacyKey(null);
    const result = await loadMigrating(null);
    expect(result.status).toBe('migrated');
    expect(Buffer.compare(result.key, old)).toBe(0);
    expect(await names()).toEqual(['ctl.key']);
  });

  it('a new folder that already has a key ignores the old one', async () => {
    await legacyKey(fakeSealer());
    const current = await load(fakeSealer());
    const result = await loadMigrating(fakeSealer());
    expect(result.status).toBe('loaded');
    expect(Buffer.compare(result.key, current.key)).toBe(0);
    // Only the raw file of the new folder (no sealed copy): still usable, the old key is not taken.
    await fsp.rm(sealedPath());
    const resealed = await loadMigrating(fakeSealer());
    expect(resealed.status).toBe('resealed');
    expect(Buffer.compare(resealed.key, current.key)).toBe(0);
  });

  it('no key anywhere: a new one is created; an unusable old key (wrong size, sealed copy that does not open) too', async () => {
    const fresh = await loadMigrating(fakeSealer());
    expect(fresh.status).toBe('created');
    await fsp.rm(dir, { recursive: true });
    await fsp.mkdir(legacyDir(), { recursive: true });
    await fsp.writeFile(legacyRaw(), Buffer.alloc(16, 1));
    await fsp.writeFile(legacySealed(), Buffer.from('lixo').toString('base64'));
    const created = await loadMigrating(fakeSealer());
    expect(created.status).toBe('created');
    expect(created.key).toHaveLength(32);
    // The unusable old files are left as they were.
    expect(await fsp.readFile(legacyRaw())).toHaveLength(16);
  });

  it('a legacy folder equal to the folder of the key is not a migration', async () => {
    const first = await loadOrCreateCtlKey({ dataDir: dir, legacyDir: dir, userSid, sealer: null });
    expect(first.status).toBe('created');
    const upper = await loadOrCreateCtlKey({
      dataDir: dir,
      legacyDir: `${dir.toUpperCase()}\\`,
      userSid,
      sealer: null,
    });
    expect(upper.status).toBe('sealed_unavailable');
  });

  it('the migrated key is never in inspect, JSON, string conversion, console or an error', async () => {
    const captured: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        captured.push(args.map((a) => (typeof a === 'string' ? a : inspect(a))).join(' '));
      });
    }
    const old = await legacyKey(null);
    const result = await loadMigrating(null);
    expect(result.status).toBe('migrated');
    expect(JSON.parse(JSON.stringify(result))).toEqual({ key: '<redacted>', status: 'migrated' });
    console.warn(result);
    captured.push(inspect(result, { depth: 5 }), String(result.key), JSON.stringify(result.key));
    // A failing write of the migration (icacls that cannot start) carries no data either.
    await fsp.rm(dir, { recursive: true });
    const error = await loadOrCreateCtlKey({
      dataDir: dir,
      legacyDir: legacyDir(),
      userSid,
      sealer: null,
      systemRoot: path.join(root, 'nowhere'),
    }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: 'ICACLS_FAILED' });
    captured.push((error as Error).message, (error as Error).stack ?? '', inspect(error));
    const everything = captured.join('\n');
    for (const secret of [old.toString('hex'), old.toString('base64'), [...old].join(',')]) {
      expect(everything).not.toContain(secret);
    }
    // The failed migration left nothing half written in the new folder, and the old key is still there.
    expect((await fsp.readdir(dir)).filter((n) => n.startsWith('ctl.key'))).toEqual([]);
    expect(Buffer.compare(await fsp.readFile(legacyRaw()), old)).toBe(0);
  });
});

describe('ctl key: failures', { timeout: 60_000 }, () => {
  it('rejects a malformed SID before touching the disk', async () => {
    for (const sid of [
      '',
      'S-1',
      'user',
      'S-1-5-21-1-2-3 /grant:r Everyone:F',
      '*S-1-5-18',
      'S-1-5-18\n',
    ]) {
      await expect(
        loadOrCreateCtlKey({ dataDir: dir, userSid: sid, sealer: null }),
      ).rejects.toMatchObject({
        code: 'SID_INVALID',
      });
    }
    await expect(fsp.stat(dir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('needs an absolute SystemRoot', async () => {
    await expect(
      loadOrCreateCtlKey({ dataDir: dir, userSid, sealer: null, systemRoot: 'relative\\dir' }),
    ).rejects.toMatchObject({ code: 'SYSTEM_ROOT_MISSING' });
  });

  it('icacls failure: no key file is left behind and the error carries no data', async () => {
    // A fake System32\icacls.exe that always fails (a copy of whoami.exe, which rejects these arguments).
    const fakeRoot = path.join(root, 'fakeroot');
    await fsp.mkdir(path.join(fakeRoot, 'System32'), { recursive: true });
    await fsp.copyFile(
      path.join(SYSTEM32, 'whoami.exe'),
      path.join(fakeRoot, 'System32', 'icacls.exe'),
    );

    const error = await load(fakeSealer(), { systemRoot: fakeRoot }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(CtlKeyError);
    expect(error).toMatchObject({ code: 'ICACLS_FAILED' });
    expect((error as Error).message).toBe('ctl key: could not restrict the key file to the user');
    // Nothing at all on disk: neither the key, nor a temp file, nor a sealed copy.
    expect(await names()).toEqual([]);
  });

  it('icacls that cannot even start: same clean failure', async () => {
    const error = await load(null, { systemRoot: path.join(root, 'nowhere') }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ code: 'ICACLS_FAILED' });
    expect(await names()).toEqual([]);
  });

  it('a failed restore keeps the previous raw file untouched', async () => {
    await load(fakeSealer());
    const before = await fsp.readFile(rawPath());
    await fsp.writeFile(rawPath(), Buffer.alloc(32, 9));
    const fakeRoot = path.join(root, 'fakeroot');
    await fsp.mkdir(path.join(fakeRoot, 'System32'), { recursive: true });
    await fsp.copyFile(
      path.join(SYSTEM32, 'whoami.exe'),
      path.join(fakeRoot, 'System32', 'icacls.exe'),
    );
    await expect(load(fakeSealer(), { systemRoot: fakeRoot })).rejects.toMatchObject({
      code: 'ICACLS_FAILED',
    });
    expect(Buffer.compare(await fsp.readFile(rawPath()), Buffer.alloc(32, 9))).toBe(0);
    expect(Buffer.compare(before, Buffer.alloc(32, 9))).not.toBe(0);
    expect((await names()).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });
});

describe('ctl key: the key never leaks', { timeout: 60_000 }, () => {
  function forms(key: Buffer): string[] {
    return [
      key.toString('hex'),
      key.toString('base64'),
      key.toString('base64url'),
      [...key].join(','),
    ];
  }

  it('is absent from console, stdout/stderr, inspect, JSON and implicit string conversion', async () => {
    const captured: string[] = [];
    const grab = (...args: unknown[]) => {
      captured.push(args.map((a) => (typeof a === 'string' ? a : inspect(a))).join(' '));
    };
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation(grab);
    }
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      captured.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      captured.push(String(chunk));
      return true;
    });

    // A sealer that is hostile: its errors repeat what it was given.
    const leaky = fakeSealer({
      seal: (plain) => Promise.reject(new Error(`cannot seal ${plain}`)),
      unseal: (sealed) => Promise.reject(new Error(`cannot unseal ${sealed.toString('utf8')}`)),
    });
    const result = await load(leaky);
    const { key } = result;
    const secrets = forms(key);

    // Accidental printing of every object we returned.
    console.warn(result);
    console.error(key);
    console.warn(key, result);
    captured.push(
      inspect(result, { depth: 5 }),
      inspect(key),
      JSON.stringify(result),
      JSON.stringify(key),
      String(key),
    );
    captured.push(key.toString(), `${String(key)}!`);
    // Failures also produce errors: collect their text too.
    const errors: string[] = [];
    try {
      await loadOrCreateCtlKey({ dataDir: dir, userSid: 'bad sid', sealer: leaky });
    } catch (e) {
      errors.push((e as Error).message, (e as Error).stack ?? '');
    }
    const fakeRoot = path.join(root, 'nope');
    await fsp.rm(rawPath());
    try {
      await loadOrCreateCtlKey({ dataDir: dir, userSid, sealer: leaky, systemRoot: fakeRoot });
    } catch (e) {
      errors.push((e as Error).message, (e as Error).stack ?? '');
    }

    const everything = [...captured, ...errors].join('\n');
    for (const secret of secrets) expect(everything).not.toContain(secret);
    // ... while an explicit encoding still works for the code that needs the key.
    expect(key.toString('hex')).toHaveLength(64);
    expect(Buffer.from(key).length).toBe(32);
  });

  it('the status of every path is found in the result, and only there', async () => {
    const result = await load(fakeSealer());
    expect(Object.keys(result).sort()).toEqual(['key', 'status']);
    expect(JSON.parse(JSON.stringify(result))).toEqual({ key: '<redacted>', status: 'created' });
  });
});

describe(
  'ctl key: owner and Medium NO_READ_UP label (SEC-008, O2-BE-03d)',
  { timeout: 90_000 },
  () => {
    it('a real key in %TEMP%: owner = user, protected DACL with only the user, label Medium NW+NR', async () => {
      const { key, status } = await load(fakeSealer());
      expect(status).toBe('created');
      await expectUserOnlyAcl(rawPath());
      expect(await ownerOf(rawPath())).toBe(userSid);
      expect(Buffer.compare(await fsp.readFile(rawPath()), key)).toBe(0); // the label does not stop the user (Medium)
    });

    it('a LOW-integrity process of the same user cannot read the key; it could read an unlabeled copy', async () => {
      await load(null);
      const control = path.join(root, 'unlabeled.bin');
      await fsp.writeFile(control, 'not a key');
      expect(await lowIntegrityCanRead(control)).toEqual({ exitCode: 0 });
      expect(await lowIntegrityCanRead(rawPath())).toEqual({ exitCode: 1 });
    });

    it('a key written by an older version (no label) is relabeled on load: same key, same status', async () => {
      const legacy = Buffer.alloc(32, 5);
      await writeLegacyRawKey(legacy);
      expect(await readSddlByIcacls(rawPath())).not.toMatch(/ML;/);
      const loaded = await load(null);
      expect(loaded.status).toBe('sealed_unavailable');
      expect(Buffer.compare(loaded.key, legacy)).toBe(0);
      await expectUserOnlyAcl(rawPath());
      expect(await names()).toEqual(['ctl.key']);
      // From now on the cheap check passes and nothing is rewritten.
      const security = securityWith(() => Promise.resolve({ error: 'must_not_be_called' }));
      expect((await load(null, { keySecurity: security })).status).toBe('sealed_unavailable');
      expect(security.calls).toBe(0);
    });

    it('a raw key whose DACL was widened by hand is rewritten with the restricted DACL and label', async () => {
      const created = await load(fakeSealer());
      await run(path.join(SYSTEM32, 'icacls.exe'), [rawPath(), '/grant', '*S-1-5-32-545:R']);
      const loaded = await load(fakeSealer());
      expect(loaded.status).toBe('loaded');
      expect(Buffer.compare(loaded.key, created.key)).toBe(0);
      await expectUserOnlyAcl(rawPath());
    });

    it('label failure at creation: CtlKeyError key_label_failed, the key is not used and nothing is left', async () => {
      const security = securityWith(() => Promise.resolve({ error: 'set_5' }));
      const error = await load(fakeSealer(), { keySecurity: security }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(CtlKeyError);
      expect(error).toMatchObject({ code: 'key_label_failed', reason: 'set_5' });
      expect((error as Error).message).toBe(
        'ctl key: could not set the integrity label of the key file',
      );
      expect(await names()).toEqual([]); // no key, no temp file, no sealed copy
    });

    it('a label that comes back without NO_READ_UP (what icacls /setintegritylevel writes) is refused', async () => {
      const security = securityWith(async (file) => {
        await run(path.join(SYSTEM32, 'icacls.exe'), [file, '/setintegritylevel', 'M']);
        const sddl = await readSddlByIcacls(file);
        return { owner: userSid, sddl: sddl ?? '' };
      });
      await expect(load(null, { keySecurity: security })).rejects.toMatchObject({
        code: 'key_label_failed',
      });
      expect(await names()).toEqual([]);
    });

    it('owner read back as someone else → key_owner_mismatch; a throwing port → key_label_failed', async () => {
      const real = createKeySecurity();
      const wrongOwner = securityWith(async (file, sid) => {
        const r = await real.apply(file, sid);
        return 'error' in r ? r : { owner: 'S-1-5-32-544', sddl: r.sddl };
      });
      await expect(load(null, { keySecurity: wrongOwner })).rejects.toMatchObject({
        code: 'key_owner_mismatch',
      });
      const throwing = securityWith(() => Promise.reject(new Error(`boom ${dir}`)));
      const error = await load(null, { keySecurity: throwing }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toMatchObject({ code: 'key_label_failed', reason: 'apply_threw' });
      expect(JSON.stringify(error)).not.toContain(dir);
      expect((error as Error).message).not.toContain(dir);
      expect(await names()).toEqual([]);
    });

    it('label failure on the load path (old key, relabel fails): the key is not used, the old file stays', async () => {
      const legacy = Buffer.alloc(32, 6);
      await writeLegacyRawKey(legacy);
      const security = securityWith(() => Promise.resolve({ error: 'timeout' }));
      await expect(load(null, { keySecurity: security })).rejects.toMatchObject({
        code: 'key_label_failed',
      });
      expect(Buffer.compare(await fsp.readFile(rawPath()), legacy)).toBe(0);
      expect(await names()).toEqual(['ctl.key']);
    });

    it('PowerShell missing under SystemRoot: key_label_failed (powershell_missing), no key on disk', async () => {
      // A SystemRoot whose System32 has a working icacls but no PowerShell.
      const fakeRoot = path.join(root, 'fakeroot-ps');
      await fsp.mkdir(path.join(fakeRoot, 'System32'), { recursive: true });
      await fsp.copyFile(
        path.join(SYSTEM32, 'icacls.exe'),
        path.join(fakeRoot, 'System32', 'icacls.exe'),
      );
      await expect(load(null, { systemRoot: fakeRoot })).rejects.toMatchObject({
        code: 'key_label_failed',
        reason: 'powershell_missing',
      });
      expect(await names()).toEqual([]);
    });
  },
);
