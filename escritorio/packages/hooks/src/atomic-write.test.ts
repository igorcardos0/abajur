import { readFile, writeFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { atomicWriteFile, RENAME_BUDGET_MS, RENAME_MAX_RETRIES } from './atomic-write.ts';
import { HooksInstallError } from './errors.ts';
import { realFs, type FileHandleOps, type FsOps } from './fs-ops.ts';
import { listNames, useTestEnv } from './test-utils/env.ts';

const env = useTestEnv({ withBinaries: false });

const OLD = '{"old":true}\n';
const NEW = '{"new":true}\n';
const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
const noSleep = (): Promise<void> => Promise.resolve();

function errno(code: string): Error {
  return Object.assign(new Error(code), { code });
}

function wrap(overrides: Partial<FsOps>): FsOps {
  return { ...realFs, ...overrides };
}

function handleWith(real: FileHandleOps, overrides: Partial<FileHandleOps>): FileHandleOps {
  return {
    write: (d) => real.write(d),
    sync: () => real.sync(),
    close: () => real.close(),
    ...overrides,
  };
}

/** After any outcome the file is the old one or the new one, valid JSON, and no temp file remains. */
async function expectOldOrNew(expected: 'old' | 'new'): Promise<void> {
  const e = env();
  const text = await readFile(e.settingsPath, 'utf8');
  expect(text).toBe(expected === 'old' ? OLD : NEW);
  JSON.parse(text);
  expect(await listNames(e.settingsDir)).toEqual(['settings.json']);
}

describe('atomicWriteFile (SR-013, HI-01)', () => {
  it('replaces the file and leaves no temp file', async () => {
    const e = env();
    await writeFile(e.settingsPath, OLD);
    await atomicWriteFile(e.settingsPath, enc(NEW));
    await expectOldOrNew('new');
  });

  it('creates the file when it does not exist', async () => {
    const e = env();
    await atomicWriteFile(e.settingsPath, enc(NEW));
    await expectOldOrNew('new');
  });

  it('uses a temp file in the same folder named .settings.json.escritorio-<random>.tmp', async () => {
    const e = env();
    await writeFile(e.settingsPath, OLD);
    const seen: string[] = [];
    await atomicWriteFile(e.settingsPath, enc(NEW), {
      fs: wrap({
        open: (path, flags) => {
          seen.push(path);
          return realFs.open(path, flags);
        },
      }),
    });
    const temp = seen[0] ?? '';
    expect(temp.startsWith(e.settingsDir)).toBe(true);
    expect(temp).toMatch(/[\\/]\.settings\.json\.escritorio-[0-9a-f]+\.tmp$/);
  });

  describe('failure injection at each step: the original survives, the temp file is removed', () => {
    it('fails to create the temp file', async () => {
      await writeFile(env().settingsPath, OLD);
      const fs = wrap({ open: () => Promise.reject(errno('EACCES')) });
      await expect(atomicWriteFile(env().settingsPath, enc(NEW), { fs })).rejects.toMatchObject({
        code: 'WRITE_FAILED',
      });
      await expectOldOrNew('old');
    });

    it('fails halfway through the write', async () => {
      await writeFile(env().settingsPath, OLD);
      const fs = wrap({
        open: async (path, flags) => {
          const real = await realFs.open(path, flags);
          let first = true;
          return handleWith(real, {
            write: async (data) => {
              if (first) {
                first = false;
                return real.write(data.subarray(0, 3));
              }
              throw errno('ENOSPC');
            },
          });
        },
      });
      await expect(atomicWriteFile(env().settingsPath, enc(NEW), { fs })).rejects.toBeInstanceOf(
        HooksInstallError,
      );
      await expectOldOrNew('old');
    });

    it('fails on fsync', async () => {
      await writeFile(env().settingsPath, OLD);
      const fs = wrap({
        open: async (path, flags) =>
          handleWith(await realFs.open(path, flags), { sync: () => Promise.reject(errno('EIO')) }),
      });
      await expect(atomicWriteFile(env().settingsPath, enc(NEW), { fs })).rejects.toBeInstanceOf(
        HooksInstallError,
      );
      await expectOldOrNew('old');
    });

    it('fails on close', async () => {
      await writeFile(env().settingsPath, OLD);
      const fs = wrap({
        open: async (path, flags) => {
          const real = await realFs.open(path, flags);
          return handleWith(real, {
            close: async () => {
              await real.close();
              throw errno('EIO');
            },
          });
        },
      });
      await expect(atomicWriteFile(env().settingsPath, enc(NEW), { fs })).rejects.toBeInstanceOf(
        HooksInstallError,
      );
      await expectOldOrNew('old');
    });

    it('fails on rename with a non-retryable error (no retry)', async () => {
      await writeFile(env().settingsPath, OLD);
      let calls = 0;
      const fs = wrap({
        rename: () => {
          calls++;
          return Promise.reject(errno('ENOENT'));
        },
      });
      await expect(
        atomicWriteFile(env().settingsPath, enc(NEW), { fs, sleep: noSleep }),
      ).rejects.toBeInstanceOf(HooksInstallError);
      expect(calls).toBe(1);
      await expectOldOrNew('old');
    });

    it('keeps failing with EPERM: 1 try + 10 retries, then gives up', async () => {
      await writeFile(env().settingsPath, OLD);
      let calls = 0;
      const fs = wrap({
        rename: () => {
          calls++;
          return Promise.reject(errno('EPERM'));
        },
      });
      await expect(
        atomicWriteFile(env().settingsPath, enc(NEW), { fs, sleep: noSleep }),
      ).rejects.toMatchObject({ code: 'WRITE_FAILED' });
      expect(calls).toBe(RENAME_MAX_RETRIES + 1);
      await expectOldOrNew('old');
    });

    it('stops retrying when the 2 s budget is spent', async () => {
      await writeFile(env().settingsPath, OLD);
      let calls = 0;
      let now = 0;
      const fs = wrap({
        rename: () => {
          calls++;
          return Promise.reject(errno('EBUSY'));
        },
      });
      await expect(
        atomicWriteFile(env().settingsPath, enc(NEW), {
          fs,
          sleep: noSleep,
          clock: () => (now += 700),
        }),
      ).rejects.toBeInstanceOf(HooksInstallError);
      expect(calls).toBeLessThan(RENAME_MAX_RETRIES + 1);
      expect(RENAME_BUDGET_MS).toBe(2000);
      await expectOldOrNew('old');
    });
  });

  it('survives transient EPERM/EBUSY from antivirus and succeeds', async () => {
    await writeFile(env().settingsPath, OLD);
    let calls = 0;
    const slept: number[] = [];
    const fs = wrap({
      rename: (from, to) => {
        calls++;
        if (calls <= 3) return Promise.reject(errno(calls === 2 ? 'EBUSY' : 'EPERM'));
        return realFs.rename(from, to);
      },
    });
    await atomicWriteFile(env().settingsPath, enc(NEW), {
      fs,
      sleep: (ms) => {
        slept.push(ms);
        return Promise.resolve();
      },
    });
    expect(calls).toBe(4);
    expect(slept).toHaveLength(3);
    expect(slept.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(RENAME_BUDGET_MS);
    await expectOldOrNew('new');
  });

  it('does not fail when the folder cannot be synced (Windows refuses to open folders)', async () => {
    await writeFile(env().settingsPath, OLD);
    const fs = wrap({
      open: (path, flags) =>
        flags === 'r' ? Promise.reject(errno('EISDIR')) : realFs.open(path, flags),
    });
    await atomicWriteFile(env().settingsPath, enc(NEW), { fs });
    await expectOldOrNew('new');
  });

  it('the error does not carry the content, only the path', async () => {
    await writeFile(env().settingsPath, OLD);
    const fs = wrap({ open: () => Promise.reject(errno('EACCES')) });
    const error = (await atomicWriteFile(env().settingsPath, enc('{"secret":"sk-ant-FAKE"}'), {
      fs,
    }).then(
      () => undefined,
      (e: unknown) => e,
    )) as HooksInstallError;
    expect(error.message).not.toContain('sk-ant-FAKE');
    expect(error.path).toBe(env().settingsPath);
  });
});
