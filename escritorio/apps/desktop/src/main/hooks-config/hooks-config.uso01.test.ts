// USO-01 / USO-12 of the hooks configuration of the main, against temporary folders only (a temporary settings.json,
// a bin folder with copies of the pinned executables and a manifest made by `createManifest`, temporary data and hooks
// folders): `failures` from the diagnostic files, `hooks_dir_unsafe`, the configuration that points elsewhere or is
// gone (outdated, never "executable"), and `reconcile` (never touches settings.json, logs codes only).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { HooksStatusSchema } from '@escritorio/contracts';
import { HOOK_CONFIG_FILE, createManifest } from '@escritorio/hooks';

import { createHooksConfig, type HooksConfigOptions } from './index.ts';
import { HOOKS_LOG_MAX_BYTES, appendHooksLog } from './hooks-log.ts';
import { pinnedHookBinDir } from '../ingest/test-support.ts';

const EXES = ['escritorio-hook.exe', 'escritorio-hook-ctl.exe'];

const roots: string[] = [];
afterEach(() => {
  for (const d of roots.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 });
});

interface Fixture {
  readonly root: string;
  readonly settingsPath: string;
  readonly binDir: string;
  readonly dataDir: string;
  readonly hooksDir: string;
  readonly appExe: string;
  readonly warnings: string[];
  readonly buildManifest: Buffer;
  options(over?: Partial<HooksConfigOptions>): HooksConfigOptions;
}

async function fixture(): Promise<Fixture> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-hookscfg-uso01-'));
  roots.push(root);
  const settingsPath = path.join(root, 'claude', 'settings.json');
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, '{\n  "theme": "dark"\n}\n');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(binDir);
  for (const exe of EXES) {
    const real = path.join(pinnedHookBinDir(), exe);
    if (fs.existsSync(real)) fs.copyFileSync(real, path.join(binDir, exe));
    else fs.writeFileSync(path.join(binDir, exe), `fake ${exe}`);
  }
  await createManifest({ binDir, version: '0.0.0-test' });
  const buildManifest = fs.readFileSync(path.join(binDir, 'manifest.json'));
  const appExe = path.join(root, 'app', 'Escritorio.exe');
  fs.mkdirSync(path.dirname(appExe));
  fs.writeFileSync(appExe, 'app');
  const dataDir = path.join(root, 'local', 'Escritorio');
  const hooksDir = path.join(root, 'home', '.abajur');
  const warnings: string[] = [];
  return {
    root,
    settingsPath,
    binDir,
    dataDir,
    hooksDir,
    appExe,
    warnings,
    buildManifest,
    options: (over = {}) => ({
      settingsPath,
      binDir,
      dataDir,
      hooksDir,
      appExePath: appExe,
      warn: (c) => warnings.push(c),
      now: () => new Date('2026-10-28T21:30:00.000Z'),
      ...over,
    }),
  };
}

const configOf = (f: Fixture): string => path.join(f.binDir, HOOK_CONFIG_FILE);
const sha = (file: string): string =>
  createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function line(hook: 'observe' | 'ctl', code: string, ts: string): string {
  return `{"schema_version":1,"ts":"${ts}","hook":"${hook}","code":"${code}","version":"0.1.0"}\n`;
}

function writeOldConfig(f: Fixture): void {
  fs.writeFileSync(
    configOf(f),
    `${JSON.stringify(
      {
        schema_version: 1,
        spool_dir: path.join(f.dataDir, 'spool'),
        key_file: path.join(f.dataDir, 'ctl.key'),
        pipe_name: 'escritorio-ctl',
        allowed_server_images: [f.appExe],
        connect_ms: 20,
        handshake_ms: 100,
        max_wait_ms: 570000,
      },
      null,
      2,
    )}\n`,
  );
}

function readLog(f: Fixture): string[] {
  const file = path.join(f.dataDir, 'logs', 'hooks.jsonl');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trimEnd().split('\n') : [];
}

describe('status: failures of the hooks (USO-01)', () => {
  it('maps the diagnostic files to failures (reason, no raw code); the raw code goes to warn once', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    expect((await cfg.install()).ok).toBe(true);
    const diag = path.join(f.hooksDir, 'diag');
    fs.writeFileSync(
      path.join(diag, 'observe.jsonl'),
      line('observe', 'spool-reparse', '2026-10-28T21:00:00.000Z') +
        line('observe', 'spool-reparse', '2026-10-28T21:00:05.000Z'),
    );
    fs.writeFileSync(
      path.join(diag, 'ctl.jsonl'),
      line('ctl', 'server-hmac-mismatch', '2026-10-28T21:01:00.000Z'),
    );
    const s = await cfg.status();
    expect(s).toEqual({
      ok: true,
      data: {
        state: 'installed',
        version: '0.0.0-test',
        issues: [],
        failures: [
          {
            hook: 'observe',
            reason: 'spool_redirected',
            since: '2026-10-28T21:00:00.000Z',
            lastAt: '2026-10-28T21:00:05.000Z',
            count: 2,
          },
          {
            hook: 'ctl',
            reason: 'key_mismatch',
            since: '2026-10-28T21:01:00.000Z',
            lastAt: '2026-10-28T21:01:00.000Z',
            count: 1,
          },
        ],
      },
    });
    expect(s.ok && HooksStatusSchema.safeParse(s.data).success).toBe(true);
    await cfg.status();
    expect(f.warnings.filter((w) => w.startsWith('hook_failure:'))).toEqual([
      'hook_failure:observe:spool-reparse',
      'hook_failure:ctl:server-hmac-mismatch',
    ]);
    // Installing again (the user fixed the cause) archives them.
    expect((await cfg.install()).ok).toBe(true);
    const after = await cfg.status();
    expect(after.ok && after.data.failures).toBeUndefined();
  });

  it('hooks_dir_unsafe when a folder of <hooksDir> is a junction; its files are not read', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    const diag = path.join(f.hooksDir, 'diag');
    fs.rmSync(diag, { recursive: true });
    const outside = path.join(f.root, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(
      path.join(outside, 'observe.jsonl'),
      line('observe', 'spool-dir', '2026-10-28T21:00:00.000Z'),
    );
    fs.symlinkSync(outside, diag, 'junction');
    const s = await cfg.status();
    expect(s.ok && s.data).toEqual({
      state: 'installed',
      version: '0.0.0-test',
      issues: ['hooks_dir_unsafe'],
    });
    expect(f.warnings).toContain('hooks_dir_unsafe');
    // Install refuses the junction with its own problem, without a path.
    const r = await cfg.install();
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('CONFLICT');
    expect(r.error.detail).toContain('.abajur');
    expect(JSON.stringify(r.error)).not.toContain(f.root);
    expect(f.warnings).toContain('install_failed:HOOKS_DIR_UNSAFE');
  });
});

describe('status: the configuration of the hooks (USO-01, USO-12)', () => {
  it('configuration with the old folders (before USO-01): outdated, not an executable issue', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    writeOldConfig(f);
    const s = await cfg.status();
    expect(s.ok && s.data).toEqual({ state: 'outdated', version: '0.0.0-test', issues: [] });
    expect(f.warnings).toContain('hook_config_stale_paths');
    expect((await cfg.install()).ok).toBe(true);
    expect((await cfg.status()).ok && (await cfg.status())).toMatchObject({
      data: { state: 'installed', issues: [] },
    });
  });

  it('USO-12 variant 1: only escritorio-hook.json removed (the manifest still lists it) => outdated, no executable_missing', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    fs.rmSync(configOf(f));
    const s = await cfg.status();
    expect(s.ok && s.data).toEqual({ state: 'outdated', version: '0.0.0-test', issues: [] });
    expect(f.warnings).toContain('hook_config_missing');
  });

  it('USO-12 variant 2: the update also put back the build manifest (no entry for the configuration) => outdated', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    fs.rmSync(configOf(f));
    fs.writeFileSync(path.join(f.binDir, 'manifest.json'), f.buildManifest);
    const s = await cfg.status();
    expect(s.ok && s.data).toEqual({ state: 'outdated', version: '0.0.0-test', issues: [] });
  });

  it('an invalid configuration (the hooks ignore it) => outdated', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    fs.writeFileSync(configOf(f), 'not json');
    const s = await cfg.status();
    expect(s.ok && s.data.state).toBe('outdated');
    expect(s.ok && s.data.issues).toEqual([]);
  });

  it('right folders but another hash than the manifest => broken (integrity), still not an executable issue', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    const config = JSON.parse(fs.readFileSync(configOf(f), 'utf8')) as Record<string, unknown>;
    fs.writeFileSync(configOf(f), JSON.stringify({ ...config, max_wait_ms: 1000 }));
    const s = await cfg.status();
    expect(s.ok && s.data).toEqual({ state: 'broken', version: '0.0.0-test', issues: [] });
  });

  it('a tampered executable together with a missing configuration stays broken with the executable issue', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    fs.rmSync(configOf(f));
    fs.appendFileSync(path.join(f.binDir, 'escritorio-hook.exe'), 'tampered');
    const s = await cfg.status();
    expect(s.ok && s.data).toEqual({
      state: 'broken',
      version: '0.0.0-test',
      issues: ['executable_hash_mismatch'],
    });
  });
});

describe('reconcile (USO-01, USO-12)', () => {
  it('not_installed and up_to_date: nothing written, nothing logged', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    const before = sha(f.settingsPath);
    expect(await cfg.reconcile?.()).toEqual({ ok: true, data: { outcome: 'not_installed' } });
    expect(fs.existsSync(configOf(f))).toBe(false);
    await cfg.install();
    const installed = sha(f.settingsPath);
    expect(installed).not.toBe(before);
    expect(await cfg.reconcile?.()).toEqual({ ok: true, data: { outcome: 'up_to_date' } });
    expect(sha(f.settingsPath)).toBe(installed);
    expect(readLog(f)).toEqual([]);
    expect(f.warnings).toEqual(
      expect.arrayContaining(['reconcile:not_installed', 'reconcile:up_to_date']),
    );
  });

  it('rewritten after the update removed the configuration: settings.json untouched, log with codes only, status installed', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    const settings = sha(f.settingsPath);
    const backups = fs.readdirSync(path.join(f.dataDir, 'backups'));
    fs.rmSync(configOf(f));
    fs.writeFileSync(path.join(f.binDir, 'manifest.json'), f.buildManifest);
    fs.writeFileSync(
      path.join(f.hooksDir, 'diag', 'observe.jsonl'),
      line('observe', 'config-absent', '2026-10-28T21:00:00.000Z'),
    );
    expect(await cfg.reconcile?.()).toEqual({ ok: true, data: { outcome: 'rewritten' } });
    expect(sha(f.settingsPath)).toBe(settings);
    expect(fs.readdirSync(path.join(f.dataDir, 'backups'))).toEqual(backups);
    expect(f.warnings).toContain('reconcile:rewritten');
    const log = readLog(f);
    expect(log).toEqual([
      '{"ts":"2026-10-28T21:30:00.000Z","event":"hooks_config_reconcile","outcome":"rewritten","previous":"missing"}',
    ]);
    expect(log.join('\n')).not.toContain(f.root);
    const s = await cfg.status();
    expect(s.ok && s.data).toEqual({ state: 'installed', version: '0.0.0-test', issues: [] });
  });

  it('rewritten from the folders of the versions before USO-01 (previous stale_paths)', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    writeOldConfig(f);
    expect(await cfg.reconcile?.()).toEqual({ ok: true, data: { outcome: 'rewritten' } });
    const config = JSON.parse(fs.readFileSync(configOf(f), 'utf8')) as { spool_dir: string };
    expect(config.spool_dir).toBe(path.join(f.hooksDir, 'spool'));
    expect(readLog(f)[0]).toContain('"previous":"stale_paths"');
  });

  it('binaries_unverified and hooks_dir_unsafe are logged; nothing is written', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    fs.rmSync(configOf(f));
    const exe = path.join(f.binDir, 'escritorio-hook.exe');
    const original = fs.readFileSync(exe);
    fs.appendFileSync(exe, 'tampered');
    expect(await cfg.reconcile?.()).toEqual({ ok: true, data: { outcome: 'binaries_unverified' } });
    fs.writeFileSync(exe, original);
    fs.rmSync(f.hooksDir, { recursive: true });
    const outside = path.join(f.root, 'outside');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, f.hooksDir, 'junction');
    expect(await cfg.reconcile?.()).toEqual({ ok: true, data: { outcome: 'hooks_dir_unsafe' } });
    expect(fs.existsSync(configOf(f))).toBe(false);
    expect(fs.readdirSync(outside)).toEqual([]);
    expect(readLog(f).map((l) => (JSON.parse(l) as { outcome: string }).outcome)).toEqual([
      'binaries_unverified',
      'hooks_dir_unsafe',
    ]);
  });

  it('settings_unreadable is an outcome; an unexpected error becomes a problem and never rejects', async () => {
    const f = await fixture();
    const cfg = createHooksConfig(f.options());
    await cfg.install();
    const installed = fs.readFileSync(f.settingsPath);
    fs.writeFileSync(f.settingsPath, '{ "hooks": {}, }');
    expect(await cfg.reconcile?.()).toEqual({ ok: true, data: { outcome: 'settings_unreadable' } });
    fs.writeFileSync(f.settingsPath, installed);
    // A folder where the configuration should be: writing it fails in an unexpected way.
    fs.rmSync(configOf(f));
    fs.mkdirSync(configOf(f));
    const r = await cfg.reconcile?.();
    expect(r?.ok).toBe(false);
    if (r === undefined || r.ok) return;
    expect(JSON.stringify(r.error)).not.toContain(f.root);
    expect(f.warnings.some((w) => w.startsWith('reconcile_failed:'))).toBe(true);
  });
});

describe('hooks.jsonl (codes only, 1 MiB, one rotation)', () => {
  it('appends, rotates once at the limit, drops what is not a code and never throws', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-hookslog-'));
    roots.push(root);
    const logs = path.join(root, 'logs');
    await appendHooksLog(root, { event: 'hooks_config_reconcile', outcome: 'rewritten' });
    expect(fs.readFileSync(path.join(logs, 'hooks.jsonl'), 'utf8')).toMatch(
      /^\{"ts":"[0-9T:.-]+Z","event":"hooks_config_reconcile","outcome":"rewritten"\}\n$/,
    );
    await appendHooksLog(root, {
      event: 'hooks_config_reconcile',
      outcome: 'C:\\Users\\x',
      previous: 'sk-ant FAKE',
    });
    expect(fs.readFileSync(path.join(logs, 'hooks.jsonl'), 'utf8')).not.toContain('Users');
    fs.writeFileSync(path.join(logs, 'hooks.jsonl'), 'x'.repeat(HOOKS_LOG_MAX_BYTES - 10));
    await appendHooksLog(root, { event: 'hooks_config_reconcile', outcome: 'rewritten' });
    expect(fs.statSync(path.join(logs, 'hooks.1.jsonl')).size).toBe(HOOKS_LOG_MAX_BYTES - 10);
    expect(fs.readFileSync(path.join(logs, 'hooks.jsonl'), 'utf8').split('\n')).toHaveLength(2);
    // A data folder that is a file: nothing is written and nothing is thrown.
    const notDir = path.join(root, 'file');
    fs.writeFileSync(notDir, 'x');
    await expect(
      appendHooksLog(notDir, { event: 'hooks_config_reconcile', outcome: 'rewritten' }),
    ).resolves.toBeUndefined();
  });
});
