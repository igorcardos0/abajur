import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { beforeEach } from 'vitest';

import { realFs, type FsOps } from '../fs-ops.ts';
import { nodeToValue, parseJson, type JsonObject } from '../json.ts';
import { decode } from './format.ts';
import { tickingClock, useTestEnv, type TestEnv } from './env.ts';

/**
 * Shared setup of the installer tests that break the file system on purpose (installer.verify.test.ts,
 * installer.rollback.test.ts): a fresh temporary environment, a fake app executable, the common install options and
 * a few wrappers around {@link realFs}. Nothing here points at a real Claude or Escritorio folder.
 */

const noSleep = (): Promise<void> => Promise.resolve();

export interface InstallFixture {
  readonly env: () => TestEnv;
  /** The fake app executable (server image of the control pipe). */
  readonly appExe: () => string;
  /** Options of `install` with a ticking clock and no real sleeping. */
  readonly base: (controlEnabled?: boolean) => {
    settingsPath: string;
    backupDir: string;
    binDir: string;
    dataDir: string;
    hooksDir: string;
    appExePath: string;
    controlEnabled: boolean;
    now: () => Date;
    sleep: () => Promise<void>;
  };
  /** The settings file as plain JSON. */
  readonly readSettings: () => Promise<JsonObject>;
}

export function useInstallFixture(): InstallFixture {
  const env = useTestEnv();
  const appExe = (): string => join(env().root, 'Programs', 'Escritório', 'Escritorio.exe');
  beforeEach(async () => {
    await mkdir(dirname(appExe()), { recursive: true });
    await writeFile(appExe(), 'MZ fake Escritorio.exe\n');
  });
  return {
    env,
    appExe,
    base: (controlEnabled = false) => {
      const e = env();
      return {
        settingsPath: e.settingsPath,
        backupDir: e.backupDir,
        binDir: e.binDir,
        dataDir: e.dataDir,
        hooksDir: e.hooksDir,
        appExePath: appExe(),
        controlEnabled,
        now: tickingClock(),
        sleep: noSleep,
      };
    },
    readSettings: async () =>
      nodeToValue(parseJson(decode(await readFile(env().settingsPath)))) as JsonObject,
  };
}

/** What a failure of the disk looks like to Node. */
export function errno(code: string): Error {
  return Object.assign(new Error(code), { code });
}

/**
 * A file system where something happens to the settings file right after OUR rename onto it: `afterRename` runs
 * once (a concurrent writer, a deleter, an antivirus...). Renames onto other files are untouched.
 */
export function afterOurRenameFs(
  settingsPath: string,
  afterRename: (path: string) => Promise<void>,
): FsOps {
  let done = false;
  return {
    ...realFs,
    rename: async (from, to) => {
      await realFs.rename(from, to);
      if (!done && to === settingsPath) {
        done = true;
        await afterRename(to);
      }
    },
  };
}

/**
 * A file system whose first read of the settings file after our rename onto it returns `transform(real bytes)`.
 * The disk keeps the real content: only the verification read is deceived.
 */
export function lyingReadBackFs(
  settingsPath: string,
  transform: (real: Uint8Array) => Uint8Array,
): FsOps {
  let renamed = false;
  let lied = false;
  return {
    ...realFs,
    rename: async (from, to) => {
      await realFs.rename(from, to);
      if (to === settingsPath) renamed = true;
    },
    readFile: async (path) => {
      const real = await realFs.readFile(path);
      if (renamed && !lied && path === settingsPath) {
        lied = true;
        return transform(real);
      }
      return real;
    },
  };
}
