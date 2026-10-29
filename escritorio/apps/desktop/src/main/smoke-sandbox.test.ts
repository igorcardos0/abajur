import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createSandbox,
  diffSnapshots,
  isUntouched,
  realLocations,
  removeSandbox,
  sandboxEnv,
  snapshotRealLocations,
} from '../../scripts/lib/smoke-sandbox.ts';
import { resolveHooksLocation } from './hooks-config/paths.ts';
import { resolveHooksDataPaths } from './hooks-data.ts';

describe('smoke sandbox', () => {
  it('creates one unique folder per run with every path inside it', async () => {
    const a = createSandbox();
    const b = createSandbox();
    try {
      expect(a.root).not.toBe(b.root);
      expect(path.dirname(a.root)).toBe(path.resolve(tmpdir()));
      for (const dir of [
        a.localAppData,
        a.dataDir,
        a.home,
        a.userDataDir,
        a.claudeConfigDir,
        path.dirname(a.settingsPath),
        a.projectDir,
      ]) {
        expect(path.relative(a.root, dir).startsWith('..'), dir).toBe(false);
      }
      expect(existsSync(a.localAppData)).toBe(true);
      expect(existsSync(a.claudeConfigDir)).toBe(true);
      // USO-01: the profile of the app exists (empty), its `.abajur` is created by the app itself.
      expect(existsSync(a.home)).toBe(true);
      expect(existsSync(path.join(a.home, '.abajur'))).toBe(false);
      // The settings file itself must not exist: the app creates it only if it installs hooks (it must not).
      expect(existsSync(a.settingsPath)).toBe(false);
    } finally {
      expect(await removeSandbox(a)).toBe(true);
      expect(await removeSandbox(b)).toBe(true);
    }
    expect(existsSync(a.root)).toBe(false);
  });

  it('points every place the app writes at the sandbox', async () => {
    const sandbox = createSandbox();
    try {
      const env = sandboxEnv(sandbox);
      expect(Object.keys(env).sort()).toEqual([
        'CLAUDE_CONFIG_DIR',
        'ESCRITORIO_CLAUDE_SETTINGS_PATH',
        'ESCRITORIO_USER_DATA_DIR',
        'LOCALAPPDATA',
        'USERPROFILE',
      ]);
      for (const value of Object.values(env)) {
        expect(path.relative(sandbox.root, value).startsWith('..'), value).toBe(false);
      }
      // USO-01: the hooks folder the app resolves with this environment is inside the sandbox, never the real profile.
      const hooksData = resolveHooksDataPaths(env);
      expect(hooksData.hooksDir).toBe(path.win32.join(sandbox.home, '.abajur'));
      expect(hooksData.packagesDir).toBe(path.win32.join(sandbox.localAppData, 'Packages'));
      expect(path.relative(sandbox.root, hooksData.hooksDir).startsWith('..')).toBe(false);
      // The hooks location the app resolves with this environment is the temporary settings file, not ~/.claude.
      const location = resolveHooksLocation({
        env,
        isPackaged: false,
        resourcesPath: 'C:\\unused',
        appPath: path.join(sandbox.root, 'apps', 'desktop'),
      });
      expect(location.settingsSource).toBe('test_variable');
      expect(location.settingsPath).toBe(path.win32.normalize(sandbox.settingsPath));
    } finally {
      await removeSandbox(sandbox);
    }
  });
});

describe('snapshots of the real locations', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'esc-snap-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function fakeHome() {
    const appData = path.join(root, 'Roaming');
    const local = path.join(root, 'Local');
    await mkdir(path.join(appData, 'Escritorio', 'Cache'), { recursive: true });
    await mkdir(path.join(appData, 'Escritorio-dev'), { recursive: true });
    await mkdir(path.join(appData, 'Other'), { recursive: true });
    await mkdir(path.join(local, 'Escritorio'), { recursive: true });
    await writeFile(path.join(appData, 'Escritorio', 'Cache', 'data_0'), 'x');
    await writeFile(path.join(local, 'Escritorio', 'escritorio.db'), 'db');
    const claude = path.join(root, '.claude');
    await mkdir(claude, { recursive: true });
    const settings = path.join(claude, 'settings.json');
    await writeFile(settings, '{}');
    return { env: { APPDATA: appData, LOCALAPPDATA: local }, settings };
  }

  it('lists only the Escritorio* folders of %APPDATA% and %LOCALAPPDATA%\\Escritorio', async () => {
    const { env, settings } = await fakeHome();
    const locations = realLocations(env, settings);
    expect(locations.appDataDirs.map((dir) => path.basename(dir))).toEqual([
      'Escritorio',
      'Escritorio-dev',
    ]);
    expect(path.basename(locations.localDataDir ?? '')).toBe('Escritorio');
    const snapshot = snapshotRealLocations(locations);
    expect(snapshot.has(path.join(env.APPDATA, 'Escritorio', 'Cache', 'data_0'))).toBe(true);
    expect(snapshot.has(path.join(env.APPDATA, 'Other'))).toBe(false);
    expect(snapshot.has(settings)).toBe(true);
  });

  it('is identical when nothing changes, and reports added, removed and changed entries', async () => {
    const { env, settings } = await fakeHome();
    const locations = realLocations(env, settings);
    const before = snapshotRealLocations(locations);
    expect(isUntouched(diffSnapshots(before, snapshotRealLocations(locations)))).toBe(true);

    await writeFile(path.join(env.LOCALAPPDATA, 'Escritorio', 'new.txt'), 'n');
    await rm(path.join(env.APPDATA, 'Escritorio', 'Cache', 'data_0'));
    await writeFile(settings, '{"hooks":{}}');
    await utimes(settings, new Date(2030, 0, 1), new Date(2030, 0, 1));
    const diff = diffSnapshots(before, snapshotRealLocations(locations));
    expect(diff.added.map((file) => path.basename(file))).toEqual(['new.txt']);
    expect(diff.removed.map((file) => path.basename(file))).toEqual(['data_0']);
    expect(diff.changed).toContain(settings);
    expect(isUntouched(diff)).toBe(false);
  });

  it('treats a location that does not exist as "absent", so creating it is detected', async () => {
    const env = { APPDATA: path.join(root, 'Roaming'), LOCALAPPDATA: path.join(root, 'Local') };
    const settings = path.join(root, '.claude', 'settings.json');
    const locations = realLocations(env, settings);
    const before = snapshotRealLocations(locations);
    expect(before.get(settings)).toBe('absent');
    await mkdir(path.dirname(settings), { recursive: true });
    await writeFile(settings, '{}');
    expect(diffSnapshots(before, snapshotRealLocations(locations)).changed).toContain(settings);
  });
});
