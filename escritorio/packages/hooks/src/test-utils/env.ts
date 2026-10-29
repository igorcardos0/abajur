import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach } from 'vitest';

import { createManifest } from '../manifest.ts';

/**
 * Test environment: everything lives under a fresh folder of `os.tmpdir()`. No test touches the real Claude folder
 * or the real Escritorio data folder. The binaries are fake files; their hashes go into a real manifest.
 */

export interface TestEnv {
  readonly root: string;
  readonly settingsDir: string;
  readonly settingsPath: string;
  readonly backupDir: string;
  /** A path with spaces, accents and `&` on purpose (HI-08). */
  readonly binDir: string;
  readonly dataDir: string;
  /** USO-01: the folder of the hooks (`%USERPROFILE%\.abajur` in production), here `<root>\home\.abajur`. */
  readonly hooksDir: string;
}

export const FAKE_OBSERVE_BYTES = new TextEncoder().encode('MZ fake escritorio-hook.exe\n');
export const FAKE_CTL_BYTES = new TextEncoder().encode('MZ fake escritorio-hook-ctl.exe\n');

export async function makeEnv(options: { withBinaries?: boolean } = {}): Promise<TestEnv> {
  const root = await mkdtemp(join(tmpdir(), 'escritorio-hooks-test-'));
  const settingsDir = join(root, 'claude-config');
  const binDir = join(root, 'João & Maria', 'Escritório', 'resources', 'hooks');
  const dataDir = join(root, 'data', 'Escritorio');
  await mkdir(settingsDir, { recursive: true });
  await mkdir(binDir, { recursive: true });
  const env: TestEnv = {
    root,
    settingsDir,
    settingsPath: join(settingsDir, 'settings.json'),
    backupDir: join(dataDir, 'backups'),
    binDir,
    dataDir,
    hooksDir: join(root, 'home', '.abajur'),
  };
  if (options.withBinaries !== false) {
    await writeFile(join(binDir, 'escritorio-hook.exe'), FAKE_OBSERVE_BYTES);
    await writeFile(join(binDir, 'escritorio-hook-ctl.exe'), FAKE_CTL_BYTES);
    await createManifest({ binDir, version: '0.0.0-test' });
  }
  return env;
}

export async function removeEnv(env: TestEnv): Promise<void> {
  await rm(env.root, { recursive: true, force: true });
}

/** Registers `beforeEach`/`afterEach` that create and delete a fresh {@link TestEnv}. */
export function useTestEnv(options: { withBinaries?: boolean } = {}): () => TestEnv {
  let current: TestEnv | undefined;
  beforeEach(async () => {
    current = await makeEnv(options);
  });
  afterEach(async () => {
    if (current !== undefined) await removeEnv(current);
    current = undefined;
  });
  return () => {
    if (current === undefined) throw new Error('test environment not ready');
    return current;
  };
}

/** Names in a folder, or `[]` when it does not exist. */
export async function listNames(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch {
    return [];
  }
}

/** Ticking clock for backup names: each call is 1 s after the previous one. */
export function tickingClock(start = Date.UTC(2026, 9, 27, 12, 0, 0)): () => Date {
  let t = start;
  return () => {
    const date = new Date(t);
    t += 1000;
    return date;
  };
}
