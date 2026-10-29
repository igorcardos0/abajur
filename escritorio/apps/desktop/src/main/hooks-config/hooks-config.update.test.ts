// USO-12 with the REAL hook (pedido do techlead): the NSIS update of the app removes
// `resources\hooks\escritorio-hook.json`, so the installed hooks stop writing where the app reads. This test plays it with
// the pinned `escritorio-hook.exe` (copied to a temporary bin folder with a manifest of its own), a temporary
// settings.json, temporary data and hooks folders, and the hook run with temporary USERPROFILE and LOCALAPPDATA
// (windowsHide): install -> the hook writes to <hooksDir>\spool; the configuration disappears -> nothing new there;
// `reconcile()` -> rewritten, settings.json byte for byte the same, a line in hooks.jsonl -> the hook writes there again.
// It holds for both flavours of the exe (production: no configuration = `config-absent`; test build: the default
// `%LOCALAPPDATA%\Escritorio\spool`, here temporary), because it only looks at <hooksDir>\spool.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { HOOK_CONFIG_FILE, createManifest } from '@escritorio/hooks';

import { createHooksConfig } from './index.ts';
import { HOOK_FIXTURES, pinnedHookBinDir, pinnedHookExe } from '../ingest/test-support.ts';

const EXES = ['escritorio-hook.exe', 'escritorio-hook-ctl.exe'];
const PAYLOAD = fs.readFileSync(path.join(HOOK_FIXTURES, 'PreToolUse.main-bash.json'));

const roots: string[] = [];
afterEach(() => {
  for (const d of roots.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10 });
});

interface World {
  readonly root: string;
  readonly settingsPath: string;
  readonly binDir: string;
  readonly dataDir: string;
  readonly hooksDir: string;
  readonly profile: string;
  readonly localAppData: string;
  readonly buildManifest: Buffer;
  readonly warnings: string[];
}

async function world(): Promise<World> {
  pinnedHookExe(); // fails with the reason when the hook could not be pinned
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-uso12-'));
  roots.push(root);
  const settingsPath = path.join(root, 'claude', 'settings.json');
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, '{\n  "theme": "dark"\n}\n');
  const binDir = path.join(root, 'Programs', 'Abajur', 'resources', 'hooks');
  fs.mkdirSync(binDir, { recursive: true });
  // The pin copies the executables only (its own escritorio-hook.json is a test one): the manifest is made here.
  for (const exe of EXES)
    fs.copyFileSync(path.join(pinnedHookBinDir(), exe), path.join(binDir, exe));
  await createManifest({ binDir, version: '0.0.0-uso12' });
  const profile = path.join(root, 'profile');
  const localAppData = path.join(profile, 'AppData', 'Local');
  fs.mkdirSync(localAppData, { recursive: true });
  const appExe = path.join(root, 'Programs', 'Abajur', 'Abajur.exe');
  fs.writeFileSync(appExe, 'app');
  return {
    root,
    settingsPath,
    binDir,
    dataDir: path.join(localAppData, 'Escritorio'),
    hooksDir: path.join(profile, '.abajur'),
    profile,
    localAppData,
    buildManifest: fs.readFileSync(path.join(binDir, 'manifest.json')),
    warnings: [],
  };
}

function hooksConfig(w: World) {
  return createHooksConfig({
    settingsPath: w.settingsPath,
    binDir: w.binDir,
    dataDir: w.dataDir,
    hooksDir: w.hooksDir,
    appExePath: path.join(w.root, 'Programs', 'Abajur', 'Abajur.exe'),
    warn: (c) => w.warnings.push(c),
  });
}

/** `escritorio-hook.exe observe --escritorio-hook=v1`, exactly as settings.json runs it, with a temporary profile. */
function runHook(w: World): void {
  const r = spawnSync(
    path.join(w.binDir, 'escritorio-hook.exe'),
    ['observe', '--escritorio-hook=v1'],
    {
      input: PAYLOAD,
      env: {
        SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
        USERPROFILE: w.profile,
        LOCALAPPDATA: w.localAppData,
        TEMP: path.join(w.root, 'tmp'),
      },
      windowsHide: true,
      timeout: 15_000,
    },
  );
  expect(r.error).toBeUndefined();
  expect(r.status).toBe(0);
  expect(r.stdout.length).toBe(0);
}

function linesUnder(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
    const text = fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
    n += text.split('\n').filter((l) => l.trim() !== '').length;
  }
  return n;
}

const sha = (file: string): string =>
  createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function hooksLog(w: World): string[] {
  const file = path.join(w.dataDir, 'logs', 'hooks.jsonl');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trimEnd().split('\n') : [];
}

describe('USO-12: update of the app with the real hook (simulated)', () => {
  async function installed(): Promise<{ w: World; cfg: ReturnType<typeof hooksConfig> }> {
    const w = await world();
    const cfg = hooksConfig(w);
    expect((await cfg.install()).ok).toBe(true);
    runHook(w);
    expect(linesUnder(path.join(w.hooksDir, 'spool'))).toBe(1);
    return { w, cfg };
  }

  async function reconcileAndProve(
    w: World,
    cfg: ReturnType<typeof hooksConfig>,
    previous: string,
  ): Promise<void> {
    const settings = sha(w.settingsPath);
    const spoolBefore = linesUnder(path.join(w.hooksDir, 'spool'));
    expect(await cfg.reconcile?.()).toEqual({ ok: true, data: { outcome: 'rewritten' } });
    expect(sha(w.settingsPath)).toBe(settings);
    expect(w.warnings).toContain('reconcile:rewritten');
    expect(hooksLog(w).map((l) => JSON.parse(l) as Record<string, string>)).toEqual([
      {
        ts: expect.any(String) as string,
        event: 'hooks_config_reconcile',
        outcome: 'rewritten',
        previous,
      },
    ]);
    runHook(w);
    expect(linesUnder(path.join(w.hooksDir, 'spool'))).toBe(spoolBefore + 1);
    const s = await cfg.status();
    expect(s.ok && s.data.state).toBe('installed');
  }

  it('variant 1: only escritorio-hook.json removed (what QA did) -> the hook stops writing -> reconcile -> it writes again', async () => {
    const { w, cfg } = await installed();
    fs.rmSync(path.join(w.binDir, HOOK_CONFIG_FILE));
    runHook(w);
    expect(linesUnder(path.join(w.hooksDir, 'spool'))).toBe(1);
    const s = await cfg.status();
    expect(s.ok && s.data).toMatchObject({ state: 'outdated', issues: [] });
    await reconcileAndProve(w, cfg, 'missing');
  }, 60_000);

  it('variant 2: the update also put back the build manifest (without the entry of the configuration)', async () => {
    const { w, cfg } = await installed();
    fs.rmSync(path.join(w.binDir, HOOK_CONFIG_FILE));
    fs.writeFileSync(path.join(w.binDir, 'manifest.json'), w.buildManifest);
    runHook(w);
    expect(linesUnder(path.join(w.hooksDir, 'spool'))).toBe(1);
    await reconcileAndProve(w, cfg, 'missing');
  }, 60_000);

  it('variant 3 (migration of USO-01): a configuration of before USO-01 with the spool in <dataDir> -> rewritten to <hooksDir>', async () => {
    const { w, cfg } = await installed();
    const config = JSON.parse(
      fs.readFileSync(path.join(w.binDir, HOOK_CONFIG_FILE), 'utf8'),
    ) as Record<string, unknown>;
    fs.writeFileSync(
      path.join(w.binDir, HOOK_CONFIG_FILE),
      `${JSON.stringify(
        {
          ...config,
          spool_dir: path.join(w.dataDir, 'spool'),
          key_file: path.join(w.dataDir, 'ctl.key'),
        },
        null,
        2,
      )}\n`,
    );
    runHook(w);
    // The old configuration sends the line to the old spool of <dataDir> (here not virtualised: a temporary folder).
    expect(linesUnder(path.join(w.dataDir, 'spool'))).toBe(1);
    expect(linesUnder(path.join(w.hooksDir, 'spool'))).toBe(1);
    await reconcileAndProve(w, cfg, 'stale_paths');
    expect(linesUnder(path.join(w.dataDir, 'spool'))).toBe(1);
  }, 60_000);
});
