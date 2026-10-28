// Pinning of the native hook (QA-122, P-323): the copy logic with temporary folders (fake "executables"), the helpers
// of test-support.ts and the folder the real globalSetup made for this run.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { pinnedHookBinDir, pinnedHookExe } from '../main/ingest/test-support.ts';
import {
  HOOK_CONFIG_NAME,
  TEST_HOOK_CONFIG,
  listPinnable,
  pinHookFiles,
  writeTestHookConfig,
} from './pin-hook.ts';
import { PINNED_DIR_VARIABLE, PINNED_ERROR_VARIABLE } from './pinned-hook-global-setup.ts';

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-pin-test-'));
  dirs.push(dir);
  return dir;
}

const sha = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');
const noSleep = (): Promise<void> => Promise.resolve();

/** A fake `target/release`: two "executables", the config, and files that must not be pinned. */
function fakeRelease(): string {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'escritorio-hook.exe'), 'MZ observe v1');
  fs.writeFileSync(path.join(dir, 'escritorio-hook-ctl.exe'), 'MZ ctl v1');
  fs.writeFileSync(path.join(dir, HOOK_CONFIG_NAME), '{"schema_version":1}');
  fs.writeFileSync(path.join(dir, 'manifest.json'), '{}');
  fs.writeFileSync(path.join(dir, 'escritorio_hook.pdb'), 'symbols');
  fs.writeFileSync(path.join(dir, 'escritorio-hook.d'), 'deps');
  fs.writeFileSync(path.join(dir, 'other.exe'), 'MZ other');
  fs.mkdirSync(path.join(dir, 'deps'));
  fs.writeFileSync(path.join(dir, 'deps', 'escritorio-hook-abc.exe'), 'MZ nested');
  return dir;
}

describe('listPinnable', () => {
  it('lists the hook executables only (an installed escritorio-hook.json is never taken); a missing folder is empty', () => {
    expect(listPinnable(fakeRelease())).toEqual(['escritorio-hook-ctl.exe', 'escritorio-hook.exe']);
    expect(listPinnable(path.join(os.tmpdir(), 'escritorio-pin-does-not-exist'))).toEqual([]);
  });
});

describe('writeTestHookConfig', () => {
  it('writes a config valid for the hook, with no path in it (the spool follows the LOCALAPPDATA of the test)', () => {
    const dir = path.join(tempDir(), 'pinned');
    writeTestHookConfig(dir);
    const text = fs.readFileSync(path.join(dir, HOOK_CONFIG_NAME), 'utf8');
    expect(text).toBe(TEST_HOOK_CONFIG);
    expect(JSON.parse(text)).toEqual({ schema_version: 1 });
  });
});

describe('pinHookFiles', () => {
  it('copies the executables, and reports the hash of each', async () => {
    const sourceDir = fakeRelease();
    const targetDir = path.join(tempDir(), 'pinned');
    const result = await pinHookFiles({ sourceDir, targetDir, sleep: noSleep });
    expect(result.rounds).toBe(1);
    expect(result.files.map((f) => f.name)).toEqual([
      'escritorio-hook-ctl.exe',
      'escritorio-hook.exe',
    ]);
    // The config of the origin carries a spool_dir of the user: it is not in the copy.
    expect(fs.readdirSync(targetDir).sort()).toEqual(result.files.map((f) => f.name));
    for (const file of result.files) {
      const copy = fs.readFileSync(path.join(targetDir, file.name));
      expect(sha(copy)).toBe(file.sha256);
      expect(sha(fs.readFileSync(path.join(sourceDir, file.name)))).toBe(file.sha256);
      expect(copy.length).toBe(file.bytes);
    }
  });

  it('a recompile after the copy never reaches the pinned copy', async () => {
    const sourceDir = fakeRelease();
    const targetDir = tempDir();
    await pinHookFiles({ sourceDir, targetDir, sleep: noSleep });
    fs.writeFileSync(path.join(sourceDir, 'escritorio-hook.exe'), 'MZ observe v2 (rebuilt)');
    fs.rmSync(path.join(sourceDir, 'escritorio-hook-ctl.exe'));
    expect(fs.readFileSync(path.join(targetDir, 'escritorio-hook.exe'), 'utf8')).toBe(
      'MZ observe v1',
    );
    expect(fs.readFileSync(path.join(targetDir, 'escritorio-hook-ctl.exe'), 'utf8')).toBe(
      'MZ ctl v1',
    );
  });

  it('a source that changes while it is copied is copied again, as one consistent set', async () => {
    const sourceDir = fakeRelease();
    const targetDir = tempDir();
    const sleeps: number[] = [];
    const result = await pinHookFiles({
      sourceDir,
      targetDir,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
      afterCopy: (round) => {
        // The linker finishes writing the new exe right after the first round copied the old one.
        if (round === 1) fs.writeFileSync(path.join(sourceDir, 'escritorio-hook.exe'), 'MZ v2');
      },
    });
    expect(result.rounds).toBe(2);
    expect(sleeps).toEqual([250]);
    expect(fs.readFileSync(path.join(targetDir, 'escritorio-hook.exe'), 'utf8')).toBe('MZ v2');
    const pinned = result.files.find((f) => f.name === 'escritorio-hook.exe');
    expect(pinned?.sha256).toBe(sha('MZ v2'));
  });

  it('a file the linker still holds is retried until it can be read', async () => {
    const sourceDir = fakeRelease();
    const targetDir = tempDir();
    let locked = 3;
    const result = await pinHookFiles({
      sourceDir,
      targetDir,
      sleep: noSleep,
      readFile: (file) => {
        if (file.endsWith('escritorio-hook.exe') && file.startsWith(sourceDir) && locked > 0) {
          locked -= 1;
          throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        }
        return fs.readFileSync(file);
      },
    });
    expect(result.rounds).toBe(4);
    expect(sha(fs.readFileSync(path.join(targetDir, 'escritorio-hook.exe')))).toBe(
      sha('MZ observe v1'),
    );
  });

  it('gives up with the reason when the source never settles', async () => {
    const sourceDir = fakeRelease();
    let n = 0;
    await expect(
      pinHookFiles({
        sourceDir,
        targetDir: tempDir(),
        maxRounds: 3,
        sleep: noSleep,
        afterCopy: () => {
          n += 1;
          fs.writeFileSync(path.join(sourceDir, 'escritorio-hook.exe'), `MZ change ${String(n)}`);
        },
      }),
    ).rejects.toThrow(/after 3 attempts: the files changed while they were being copied/);
    await expect(
      pinHookFiles({
        sourceDir,
        targetDir: tempDir(),
        maxRounds: 2,
        sleep: noSleep,
        readFile: () => {
          throw Object.assign(new Error('denied'), { code: 'EPERM' });
        },
      }),
    ).rejects.toThrow(/after 2 attempts: a file could not be read \(EPERM\)/);
  });

  it('a copy that does not match its source fails at once (a disk problem, not a race)', async () => {
    const sourceDir = fakeRelease();
    let rounds = 0;
    await expect(
      pinHookFiles({
        sourceDir,
        targetDir: tempDir(),
        sleep: () => {
          rounds += 1;
          return Promise.resolve();
        },
        writeFile: (file, data) => {
          fs.writeFileSync(file, file.endsWith('escritorio-hook.exe') ? Buffer.from('torn') : data);
        },
      }),
    ).rejects.toThrow(/copy of escritorio-hook\.exe does not match its source \(SHA-256\)/);
    expect(rounds).toBe(0);
  });

  it('with no executable at the origin nothing is copied and no error is raised here', async () => {
    const emptyRelease = tempDir();
    const targetDir = tempDir();
    const result = await pinHookFiles({ sourceDir: emptyRelease, targetDir, sleep: noSleep });
    expect(result.files).toEqual([]);
    expect(fs.readdirSync(targetDir)).toEqual([]);
  });
});

describe('pinnedHookBinDir / pinnedHookExe (test-support)', () => {
  it('fail with a clear message when the globalSetup did not run, and never fall back to target/release', () => {
    vi.stubEnv(PINNED_DIR_VARIABLE, '');
    expect(() => pinnedHookBinDir()).toThrow(/globalSetup of apps\/desktop\/vitest\.config\.ts/);
    expect(() => pinnedHookExe()).toThrow(/did not run/);
    vi.stubEnv(PINNED_DIR_VARIABLE, path.join(os.tmpdir(), 'escritorio-pin-gone'));
    expect(() => pinnedHookBinDir()).toThrow(/folder is gone/);
  });

  it('pinnedHookExe reports why the exe is not there instead of skipping', () => {
    const empty = tempDir();
    vi.stubEnv(PINNED_DIR_VARIABLE, empty);
    vi.stubEnv(PINNED_ERROR_VARIABLE, 'escritorio-hook.exe was not found in X; build it with Y');
    expect(() => pinnedHookExe()).toThrow('was not found in X; build it with Y');
    vi.stubEnv(PINNED_ERROR_VARIABLE, undefined);
    expect(() => pinnedHookExe()).toThrow(/missing from the pinned hook folder/);
    fs.writeFileSync(path.join(empty, 'escritorio-hook.exe'), 'MZ');
    expect(pinnedHookExe()).toBe(path.join(empty, 'escritorio-hook.exe'));
  });
});

describe('the folder the globalSetup made for this run', () => {
  it('is a temporary copy, not the live target/release, and holds the verified files', () => {
    const dir = pinnedHookBinDir();
    expect(dir.startsWith(os.tmpdir())).toBe(true);
    expect(dir).not.toContain(path.join('native', 'target'));
    const error = process.env[PINNED_ERROR_VARIABLE];
    if (error !== undefined) {
      // No hook built at the origin: the dependent tests fail with this message.
      expect(() => pinnedHookExe()).toThrow(error);
      return;
    }
    const exe = pinnedHookExe();
    expect(fs.statSync(exe).size).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(dir, 'escritorio-hook-ctl.exe'))).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(dir, HOOK_CONFIG_NAME), 'utf8'))).toEqual({
      schema_version: 1,
    });
    // Same bytes as the origin, unless the origin was rebuilt after the pin (then the origin is newer: not compared).
    const source = path.resolve(
      import.meta.dirname,
      '../../../../packages/hooks/native/target/release/escritorio-hook.exe',
    );
    if (fs.existsSync(source) && fs.statSync(source).mtimeMs < fs.statSync(exe).mtimeMs) {
      expect(sha(fs.readFileSync(exe))).toBe(sha(fs.readFileSync(source)));
    }
  });
});
