import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import { listBackups } from './backup.ts';
import { realFs, sha256Hex, type FsOps } from './fs-ops.ts';
import {
  buildHookConfig,
  HOOK_CONFIG_FILE,
  HOOK_CONFIG_MAX_BYTES,
  inspectControl,
  parseHookConfig,
  readHookConfig,
} from './hook-config.ts';
import { install, status, verify } from './installer.ts';
import { parseJson, type ObjectNode } from './json.ts';
import { createManifest, MANIFEST_FILE, updateManifestEntry, verifyManifest } from './manifest.ts';
import { listNames, tickingClock, useTestEnv } from './test-utils/env.ts';

/**
 * O1-BE-02b.3b: `install` writes `escritorio-hook.json` with the server image of the control pipe, records it in the
 * manifest (only that entry changes) and `status`/`verify` say whether the control can work. Everything runs in a
 * temporary folder.
 */

const env = useTestEnv();
const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

function prodExe(): string {
  return join(env().root, 'Programs', 'Escritório', 'Escritorio.exe');
}
function otherExe(): string {
  return join(env().root, 'Programs', 'Escritório 2', 'Escritorio.exe');
}
function devExe(): string {
  return join(env().root, 'repo', 'node_modules', 'electron', 'dist', 'electron.exe');
}

beforeEach(async () => {
  for (const exe of [prodExe(), otherExe(), devExe()]) {
    await mkdir(dirname(exe), { recursive: true });
    await writeFile(exe, 'MZ fake\n');
  }
});

function opts(appExePath = prodExe(), controlEnabled = true) {
  const e = env();
  return {
    settingsPath: e.settingsPath,
    backupDir: e.backupDir,
    binDir: e.binDir,
    dataDir: e.dataDir,
    hooksDir: e.hooksDir,
    appExePath,
    controlEnabled,
    now: tickingClock(),
    sleep: () => Promise.resolve(),
  };
}

function statusOpts(controlEnabled = true) {
  const e = env();
  return {
    settingsPath: e.settingsPath,
    binDir: e.binDir,
    dataDir: e.dataDir,
    hooksDir: e.hooksDir,
    controlEnabled,
  };
}

const configPath = (): string => join(env().binDir, HOOK_CONFIG_FILE);
const manifestPath = (): string => join(env().binDir, MANIFEST_FILE);

async function readJson(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
}

/** Fails every rename onto `target` (non-retryable), like a locked or read-only file. */
function failingRenameOnto(target: string): FsOps {
  return {
    ...realFs,
    rename: async (from, to) => {
      if (to === target) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      await realFs.rename(from, to);
    },
  };
}

/** The manifest text with the member of `escritorio-hook.json` (and the separator before it) cut out. */
function withoutConfigMember(text: string): string {
  const root = parseJson(text) as ObjectNode;
  const files = root.members.find((m) => m.key === 'files')?.value as ObjectNode;
  const index = files.members.findIndex((m) => m.key === HOOK_CONFIG_FILE);
  if (index < 0) return text;
  const member = files.members[index];
  const previous = files.members[index - 1];
  if (member === undefined || previous === undefined) throw new Error('unexpected manifest layout');
  return text.slice(0, previous.value.end) + text.slice(member.value.end);
}

/** Text slices of every member of the manifest except the configuration entry. */
function stableSlices(text: string): string[] {
  const root = parseJson(text) as ObjectNode;
  const out: string[] = [];
  for (const member of root.members) {
    if (member.key !== 'files') out.push(text.slice(member.keyStart, member.value.end));
  }
  const files = root.members.find((m) => m.key === 'files')?.value as ObjectNode;
  for (const member of files.members) {
    if (member.key !== HOOK_CONFIG_FILE) out.push(text.slice(member.keyStart, member.value.end));
  }
  return out;
}

describe('install writes escritorio-hook.json and records it in the manifest', () => {
  it('writes the configuration with appExePath; afterwards the manifest verifies and the status is intact', async () => {
    const e = env();
    const buildManifest = await readFile(manifestPath(), 'utf8');
    expect(Object.keys((await readJson(manifestPath())).files as object)).not.toContain(
      HOOK_CONFIG_FILE,
    );

    const result = await install(opts());
    expect(await readJson(configPath())).toEqual(
      buildHookConfig({ binDir: e.binDir, hooksDir: e.hooksDir, appExePath: prodExe() }),
    );
    expect((await readJson(configPath())).allowed_server_images).toEqual([prodExe()]);

    const verification = await verifyManifest({ binDir: e.binDir });
    expect(verification).toMatchObject({ ok: true, mismatches: [] });
    const manifest = await readJson(manifestPath());
    const configBytes = await readFile(configPath());
    expect((manifest.files as Record<string, unknown>)[HOOK_CONFIG_FILE]).toEqual({
      sha256: sha256Hex(configBytes),
      bytes: configBytes.length,
    });
    // Only the new entry was added: the rest of the build manifest is the same text.
    expect(withoutConfigMember(await readFile(manifestPath(), 'utf8'))).toBe(buildManifest);

    expect(result.status.state).toBe('instalado_integro');
    expect(result.status.control).toEqual({
      configured: true,
      allowedServerImages: [prodExe()],
      warnings: [],
    });
    expect(result.status.inactiveReasons).toEqual([]);
    expect((await readHookConfig(e.binDir)).ok).toBe(true);
  });

  it('passes pipeName and maxWaitMs through, and refuses bad ones before writing anything', async () => {
    const e = env();
    await install({ ...opts(), pipeName: 'escritorio-ctl.dev', maxWaitMs: 30_000 });
    const config = await readJson(configPath());
    expect(config.pipe_name).toBe('escritorio-ctl.dev');
    expect(config.max_wait_ms).toBe(30000);

    await rm(e.dataDir, { recursive: true });
    await rm(e.hooksDir, { recursive: true });
    await rm(configPath());
    await writeFile(e.settingsPath, '{"model":"m"}');
    for (const bad of [{ pipeName: '..\\evil' }, { maxWaitMs: 570_001 }]) {
      await expect(install({ ...opts(), ...bad })).rejects.toMatchObject({
        code: 'HOOK_CONFIG_INVALID',
      });
    }
    expect(await readFile(e.settingsPath, 'utf8')).toBe('{"model":"m"}');
    await expect(stat(configPath())).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(e.dataDir)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(e.hooksDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('tampering with allowed_server_images afterwards: instalado_corrompido and coherent warnings', async () => {
    const e = env();
    await install(opts());
    const config = await readJson(configPath());
    await writeFile(
      configPath(),
      JSON.stringify({ ...config, allowed_server_images: [devExe(), join(e.root, 'nope.exe')] }),
    );

    const result = await status(statusOpts());
    expect(result.state).toBe('instalado_corrompido');
    expect(result.control).toEqual({
      configured: true,
      allowedServerImages: [devExe(), join(e.root, 'nope.exe')],
      warnings: ['image_dev_electron', 'image_not_found'],
    });
    const verification = await verify(statusOpts());
    expect(verification.manifest.ok).toBe(false);
    expect(verification.manifest.mismatches).toEqual([
      expect.objectContaining({ file: HOOK_CONFIG_FILE, reason: 'hash_mismatch' }),
    ]);
    expect(verification.control).toEqual(result.control);

    // An emptied list is also tampering, and the control is now mute.
    await writeFile(configPath(), JSON.stringify({ ...config, allowed_server_images: [] }));
    const emptied = await status(statusOpts());
    expect(emptied.state).toBe('instalado_corrompido');
    expect(emptied.control).toEqual({
      configured: false,
      allowedServerImages: [],
      warnings: ['images_empty'],
    });
    expect(emptied.inactiveReasons).toEqual(['controle_sem_imagem']);
  });

  it('reinstalling with another appExePath rewrites the configuration and only its manifest entry', async () => {
    const e = env();
    await install(opts(prodExe()));
    const before = await readFile(manifestPath(), 'utf8');
    const configBefore = await readFile(configPath());

    const result = await install(opts(otherExe()));
    const after = await readFile(manifestPath(), 'utf8');
    const configAfter = await readFile(configPath());

    expect((await readJson(configPath())).allowed_server_images).toEqual([otherExe()]);
    expect(sha256Hex(configAfter)).not.toBe(sha256Hex(configBefore));
    // version, created_at and the entries of the binaries: the same text, byte for byte.
    expect(stableSlices(after)).toEqual(stableSlices(before));
    expect(withoutConfigMember(after)).toBe(withoutConfigMember(before));
    const entry = ((await readJson(manifestPath())).files as Record<string, unknown>)[
      HOOK_CONFIG_FILE
    ];
    expect(entry).toEqual({ sha256: sha256Hex(configAfter), bytes: configAfter.length });
    expect(result.status.state).toBe('instalado_integro');
    expect(result.status.control.allowedServerImages).toEqual([otherExe()]);

    // The same install again changes neither file.
    await install(opts(otherExe()));
    expect(await readFile(manifestPath(), 'utf8')).toBe(after);
    expect(Buffer.compare(await readFile(configPath()), configAfter)).toBe(0);
    expect(await listNames(e.binDir)).toEqual([
      'escritorio-hook-ctl.exe',
      'escritorio-hook.exe',
      HOOK_CONFIG_FILE,
      MANIFEST_FILE,
    ]);
  });

  it('an old, divergent configuration entry does not stop the install; a divergent binary does', async () => {
    const e = env();
    // A configuration from an older installation, covered by a manifest produced with it.
    await writeFile(configPath(), '{"schema_version":1}\n');
    await createManifest({ binDir: e.binDir, version: '0.0.0-test' });
    await writeFile(configPath(), '{"schema_version":1,"max_wait_ms":1}\n');
    expect((await verifyManifest({ binDir: e.binDir })).ok).toBe(false);

    const result = await install(opts());
    expect(result.status.state).toBe('instalado_integro');
    expect((await verifyManifest({ binDir: e.binDir })).ok).toBe(true);

    // A binary that differs refuses the install and leaves the configuration alone.
    const settingsBefore = await readFile(e.settingsPath);
    const configBefore = await readFile(configPath());
    await writeFile(join(e.binDir, 'escritorio-hook-ctl.exe'), 'tampered');
    await expect(install(opts(otherExe()))).rejects.toMatchObject({
      code: 'MANIFEST_VERIFICATION_FAILED',
    });
    expect(Buffer.compare(await readFile(e.settingsPath), settingsBefore)).toBe(0);
    expect(Buffer.compare(await readFile(configPath()), configBefore)).toBe(0);
  });

  it('skipManifest still writes the configuration, but does not touch the manifest', async () => {
    const e = env();
    const manifestBefore = await readFile(manifestPath());
    const result = await install({ ...opts(devExe()), skipManifest: true });
    expect((await readJson(configPath())).allowed_server_images).toEqual([devExe()]);
    expect(Buffer.compare(await readFile(manifestPath()), manifestBefore)).toBe(0);
    // The build manifest does not list the configuration, so the install is still intact.
    expect(result.status.state).toBe('instalado_integro');
    expect(result.status.control.warnings).toEqual(['image_dev_electron']);
    expect(await listNames(e.binDir)).toContain(HOOK_CONFIG_FILE);
  });
});

describe('a failure while writing the configuration or the manifest leaves settings.json intact', () => {
  async function snapshot(): Promise<{ settings: Buffer; manifest: Buffer }> {
    return {
      settings: await readFile(env().settingsPath),
      manifest: await readFile(manifestPath()),
    };
  }

  it('the configuration cannot be written: HOOK_CONFIG_WRITE_FAILED, nothing else changes', async () => {
    const e = env();
    await writeFile(e.settingsPath, '{\n  "model": "m"\n}\n');
    const before = await snapshot();
    await expect(install({ ...opts(), fs: failingRenameOnto(configPath()) })).rejects.toMatchObject(
      { code: 'HOOK_CONFIG_WRITE_FAILED', path: configPath() },
    );
    const after = await snapshot();
    expect(Buffer.compare(after.settings, before.settings)).toBe(0);
    expect(Buffer.compare(after.manifest, before.manifest)).toBe(0);
    await expect(stat(configPath())).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await listBackups(e.backupDir)).toEqual([]);
    expect(await listNames(e.binDir)).not.toContain(HOOK_CONFIG_FILE); // no temp file left either
    expect((await listNames(e.binDir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('the manifest cannot be updated: MANIFEST_UPDATE_FAILED and the new configuration is taken back', async () => {
    const e = env();
    await writeFile(e.settingsPath, '{\n  "model": "m"\n}\n');
    const before = await snapshot();
    await expect(
      install({ ...opts(), fs: failingRenameOnto(manifestPath()) }),
    ).rejects.toMatchObject({ code: 'MANIFEST_UPDATE_FAILED', path: manifestPath() });
    const after = await snapshot();
    expect(Buffer.compare(after.settings, before.settings)).toBe(0);
    expect(Buffer.compare(after.manifest, before.manifest)).toBe(0);
    // There was no configuration before: the one written is removed, so the manifest still matches the folder.
    await expect(stat(configPath())).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await verifyManifest({ binDir: e.binDir })).ok).toBe(true);
    expect(await listBackups(e.backupDir)).toEqual([]);
  });

  it('on a reinstall, a failed manifest update puts the previous configuration back byte for byte', async () => {
    const e = env();
    await install(opts(prodExe()));
    const settings = await readFile(e.settingsPath);
    const config = await readFile(configPath());
    const manifest = await readFile(manifestPath());
    await expect(
      install({ ...opts(otherExe(), false), fs: failingRenameOnto(manifestPath()) }),
    ).rejects.toMatchObject({ code: 'MANIFEST_UPDATE_FAILED' });
    expect(Buffer.compare(await readFile(e.settingsPath), settings)).toBe(0);
    expect(Buffer.compare(await readFile(configPath()), config)).toBe(0);
    expect(Buffer.compare(await readFile(manifestPath()), manifest)).toBe(0);
    expect((await status(statusOpts())).state).toBe('instalado_integro');
  });
});

describe('status and verify report the control', () => {
  it('electron.exe (development) gives image_dev_electron, whatever the case', async () => {
    await install(opts(devExe()));
    const result = await status(statusOpts());
    expect(result.state).toBe('instalado_integro');
    expect(result.control).toEqual({
      configured: true,
      allowedServerImages: [devExe()],
      warnings: ['image_dev_electron'],
    });
    expect(result.inactiveReasons).toEqual([]);
    expect((await verify(statusOpts())).control.warnings).toEqual(['image_dev_electron']);

    const upper = join(dirname(devExe()), 'Electron.EXE');
    await install(opts(upper));
    expect((await status(statusOpts())).control.warnings).toContain('image_dev_electron');
  });

  it('no configuration: config_missing, and controle_sem_imagem only when the control is enabled', async () => {
    const e = env();
    expect((await status(statusOpts(true))).control).toEqual({
      configured: false,
      allowedServerImages: [],
      warnings: ['config_missing'],
    });
    await install(opts());
    await rm(configPath());
    const on = await status(statusOpts(true));
    expect(on.control.warnings).toEqual(['config_missing']);
    expect(on.inactiveReasons).toEqual(['controle_sem_imagem']);
    // The manifest lists the file, so its absence is also a corruption.
    expect(on.state).toBe('instalado_corrompido');

    const off = await status(statusOpts(false));
    expect(off.control.warnings).toEqual(['config_missing']);
    expect(off.inactiveReasons).toEqual([]);

    const verification = await verify(statusOpts(true));
    expect(verification.control.configured).toBe(false);
    expect(verification.manifest.mismatches).toEqual([
      expect.objectContaining({ file: HOOK_CONFIG_FILE, reason: 'file_missing' }),
    ]);
    expect(await listNames(e.binDir)).not.toContain(HOOK_CONFIG_FILE); // status wrote nothing
  });

  it('a configuration the native hooks would ignore: config_invalid', async () => {
    await install(opts());
    await writeFile(configPath(), '{"schema_version":1,"allowed_server_images":"C:\\\\x.exe"}');
    const result = await status(statusOpts());
    expect(result.control).toEqual({
      configured: false,
      allowedServerImages: [],
      warnings: ['config_invalid'],
    });
    expect(result.inactiveReasons).toEqual(['controle_sem_imagem']);
  });

  it('an image that no longer exists: image_not_found (the app moved without a reinstall)', async () => {
    await install(opts());
    await rm(prodExe());
    const result = await status(statusOpts());
    expect(result.state).toBe('instalado_integro');
    expect(result.control).toEqual({
      configured: true,
      allowedServerImages: [prodExe()],
      warnings: ['image_not_found'],
    });
    expect(result.inactiveReasons).toEqual([]);
  });

  it('controle_sem_imagem also appears when the settings file cannot be parsed', async () => {
    await writeFile(env().settingsPath, '{ // broken');
    const result = await status(statusOpts(true));
    expect(result.state).toBe('instalado_corrompido');
    expect(result.inactiveReasons).toEqual([
      'settings_invalido:SETTINGS_COMMENTS_NOT_ALLOWED',
      'spool_ausente',
      'controle_sem_imagem',
    ]);
  });
});

describe('readHookConfig / parseHookConfig mirror config.rs', () => {
  // `INSTALLER` of `native/crates/hook-common/src/config.rs` (installer_format_is_accepted).
  const INSTALLER = String.raw`{"schema_version":1,"spool_dir":"C:\\Users\\x\\AppData\\Local\\Escritorio\\spool","key_file":"C:\\Users\\x\\AppData\\Local\\Escritorio\\ctl.key","pipe_name":"escritorio-ctl","allowed_server_images":["C:\\Users\\x\\AppData\\Local\\Programs\\Escritorio\\Escritorio.exe"],"connect_ms":20,"handshake_ms":100,"max_wait_ms":570000}`;

  it('accepts the installer format of config.rs and a partial file', () => {
    expect(parseHookConfig(enc(INSTALLER))).toEqual({
      schema_version: 1,
      spool_dir: 'C:\\Users\\x\\AppData\\Local\\Escritorio\\spool',
      key_file: 'C:\\Users\\x\\AppData\\Local\\Escritorio\\ctl.key',
      pipe_name: 'escritorio-ctl',
      allowed_server_images: ['C:\\Users\\x\\AppData\\Local\\Programs\\Escritorio\\Escritorio.exe'],
      connect_ms: 20,
      handshake_ms: 100,
      max_wait_ms: 570000,
    });
    expect(parseHookConfig(enc('{"schema_version":1,"max_wait_ms":1000}'))).toEqual({
      schema_version: 1,
      max_wait_ms: 1000,
    });
    expect(
      parseHookConfig(enc('{"schema_version":1,"pipe_name":"\\\\\\\\.\\\\pipe\\\\t-1"}')),
    ).toEqual({ schema_version: 1, pipe_name: '\\\\.\\pipe\\t-1' });
  });

  it('accepts what buildHookConfig produces, at the edges of every range', () => {
    const config = buildHookConfig({
      binDir: 'C:\\Programs\\Escritorio\\resources\\hooks',
      hooksDir: 'C:\\Users\\Ana\\.abajur',
      appExePath: 'C:\\Programs\\Escritorio\\Escritorio.exe',
    });
    expect(parseHookConfig(enc(`${JSON.stringify(config, null, 2)}\n`))).toEqual(config);
    for (const edge of [
      '{"schema_version":1,"connect_ms":0,"handshake_ms":1,"max_wait_ms":0}',
      '{"schema_version":1,"connect_ms":5000,"handshake_ms":60000,"max_wait_ms":3600000}',
      `{"schema_version":1,"allowed_server_images":${JSON.stringify(Array.from({ length: 16 }, (_, i) => `C:\\a${String(i)}.exe`))}}`,
      `{"schema_version":1,"pipe_name":"${'a'.repeat(128)}"}`,
    ]) {
      expect(parseHookConfig(enc(edge)), edge).not.toBeNull();
    }
  });

  it('refuses everything strict_file_is_ignored_entirely refuses, and more', () => {
    const rust = [
      String.raw`{"schema_version":1,"spool_dir":"C:\\x","extra":1}`,
      '{"schema_version":2}',
      String.raw`{"spool_dir":"C:\\x"}`,
      '{"schema_version":"1"}',
      String.raw`{"schema_version":1,"spool_dir":"relative\\spool"}`,
      '{"schema_version":1,"spool_dir":""}',
      '{"schema_version":1,"connect_ms":-1}',
      '{"schema_version":1,"connect_ms":1.5}',
      '{"schema_version":1,"max_wait_ms":99999999999}',
      '{"schema_version":1,"handshake_ms":0}',
      '{"schema_version":1,"pipe_name":"a/b"}',
      '{"schema_version":1,"pipe_name":""}',
      String.raw`{"schema_version":1,"allowed_server_images":"C:\\x.exe"}`,
      '{"schema_version":1,"allowed_server_images":[1]}',
      '[1]',
      'not json',
      '',
    ];
    const more = [
      '{"schema_version":1.0}',
      '{"schema_version":1e0}',
      '{"schema_version":1,"connect_ms":5001}',
      '{"schema_version":1,"connect_ms":1e2}',
      '{"schema_version":1,"handshake_ms":60001}',
      '{"schema_version":1,"max_wait_ms":3600001}',
      '{"schema_version":1,"max_wait_ms":-0}',
      '{"schema_version":1,"max_wait_ms":null}',
      `{"schema_version":1,"allowed_server_images":${JSON.stringify(Array.from({ length: 17 }, (_, i) => `C:\\a${String(i)}.exe`))}}`,
      '{"schema_version":1,"allowed_server_images":["relative.exe"]}',
      '{"schema_version":1,"allowed_server_images":["C:\\\\a\\u0000.exe"]}',
      `{"schema_version":1,"pipe_name":"${'a'.repeat(129)}"}`,
      '{"schema_version":1,"pipe_name":"a b"}',
      '{"schema_version":1,"key_file":1}',
      '{"schema_version":1,"__proto__":{}}',
      '{"schema_version":1,"schema_version":1}',
      '{"schema_version":1,}',
      '{"schema_version":1} // comment',
      'null',
    ];
    for (const text of [...rust, ...more]) {
      expect(parseHookConfig(enc(text)), text).toBeNull();
    }
    expect(
      parseHookConfig(Uint8Array.from([0xef, 0xbb, 0xbf, ...enc('{"schema_version":1}')])),
    ).toBeNull();
    expect(
      parseHookConfig(
        Uint8Array.from([...enc('{"schema_version":1,"pipe_name":"'), 0xff, ...enc('"}')]),
      ),
    ).toBeNull();
    const padded = `{"schema_version":1}${' '.repeat(HOOK_CONFIG_MAX_BYTES)}`;
    expect(parseHookConfig(enc(padded))).toBeNull();
  });

  it('readHookConfig: missing, invalid (too large, a folder) and ok', async () => {
    const e = env();
    expect(await readHookConfig(e.binDir)).toEqual({ ok: false, reason: 'missing' });
    await writeFile(configPath(), `{"schema_version":1}${' '.repeat(HOOK_CONFIG_MAX_BYTES)}`);
    expect(await readHookConfig(e.binDir)).toEqual({ ok: false, reason: 'invalid' });
    await rm(configPath());
    await mkdir(configPath());
    expect(await readHookConfig(e.binDir)).toEqual({ ok: false, reason: 'invalid' });
    expect((await inspectControl(e.binDir)).warnings).toEqual(['config_invalid']);
    await rm(configPath(), { recursive: true });
    await writeFile(configPath(), INSTALLER);
    expect(await readHookConfig(e.binDir)).toMatchObject({
      ok: true,
      config: { allowed_server_images: [expect.stringContaining('Escritorio.exe')] },
    });
    await expect(readHookConfig('bin')).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

describe('updateManifestEntry and verifyManifest({ ignore })', () => {
  it('refuses to create a manifest, to read an invalid one, or to touch a binary entry', async () => {
    const e = env();
    await writeFile(configPath(), '{"schema_version":1}');
    await rm(manifestPath());
    await expect(
      updateManifestEntry({ binDir: e.binDir, file: HOOK_CONFIG_FILE }),
    ).rejects.toMatchObject({ code: 'MANIFEST_MISSING' });
    await expect(stat(manifestPath())).rejects.toMatchObject({ code: 'ENOENT' });
    await writeFile(manifestPath(), '{"schema_version":1}');
    await expect(
      updateManifestEntry({ binDir: e.binDir, file: HOOK_CONFIG_FILE }),
    ).rejects.toMatchObject({ code: 'MANIFEST_INVALID' });
    expect(await readFile(manifestPath(), 'utf8')).toBe('{"schema_version":1}');
    await expect(
      updateManifestEntry({
        binDir: e.binDir,
        file: 'escritorio-hook.exe' as typeof HOOK_CONFIG_FILE,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('fails without writing when the file to record is missing', async () => {
    const e = env();
    const before = await readFile(manifestPath());
    await expect(
      updateManifestEntry({ binDir: e.binDir, file: HOOK_CONFIG_FILE }),
    ).rejects.toMatchObject({ code: 'MANIFEST_UPDATE_FAILED' });
    expect(Buffer.compare(await readFile(manifestPath()), before)).toBe(0);
  });

  it('keeps a hand-made layout (CRLF, tabs, BOM) byte for byte outside the entry', async () => {
    const e = env();
    const observe = sha256Hex(await readFile(join(e.binDir, 'escritorio-hook.exe')));
    const ctl = sha256Hex(await readFile(join(e.binDir, 'escritorio-hook-ctl.exe')));
    const sizeOf = async (name: string): Promise<number> =>
      (await readFile(join(e.binDir, name))).length;
    const text = [
      '{',
      '\t"schema_version": 1,',
      '\t"version": "9.9.9",',
      '\t"created_at": "2026-10-28T00:00:00.000Z",',
      '\t"files": {',
      `\t\t"escritorio-hook.exe": { "sha256": "${observe}", "bytes": ${String(await sizeOf('escritorio-hook.exe'))} },`,
      `\t\t"escritorio-hook-ctl.exe": { "sha256": "${ctl}", "bytes": ${String(await sizeOf('escritorio-hook-ctl.exe'))} }`,
      '\t}',
      '}',
    ].join('\r\n');
    const original = Uint8Array.from([0xef, 0xbb, 0xbf, ...enc(text)]);
    await writeFile(manifestPath(), original);
    await writeFile(configPath(), '{"schema_version":1}\n');

    const first = await updateManifestEntry({ binDir: e.binDir, file: HOOK_CONFIG_FILE });
    expect(first.changed).toBe(true);
    const written = await readFile(manifestPath());
    expect([...written.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const configSha = sha256Hex(enc('{"schema_version":1}\n'));
    expect(written.subarray(3).toString('utf8')).toBe(
      text.replace(
        /(\t\t"escritorio-hook-ctl\.exe": \{[^}]*\})/,
        `$1,\r\n\t\t"escritorio-hook.json": { "sha256": "${configSha}", "bytes": 21 }`,
      ),
    );
    expect((await verifyManifest({ binDir: e.binDir })).ok).toBe(true);

    // Same content: nothing written. New content: only the two values of the entry change.
    expect((await updateManifestEntry({ binDir: e.binDir, file: HOOK_CONFIG_FILE })).changed).toBe(
      false,
    );
    await writeFile(configPath(), '{"schema_version":1,"max_wait_ms":1000}\n');
    await updateManifestEntry({ binDir: e.binDir, file: HOOK_CONFIG_FILE });
    const newSha = sha256Hex(enc('{"schema_version":1,"max_wait_ms":1000}\n'));
    expect((await readFile(manifestPath())).toString('utf8')).toBe(
      `\ufeff${written.subarray(3).toString('utf8').replace(configSha, newSha).replace('"bytes": 21 }', '"bytes": 40 }')}`,
    );
    expect((await verifyManifest({ binDir: e.binDir })).ok).toBe(true);
  });

  it('ignore skips only the named optional entry, and never a binary', async () => {
    const e = env();
    await writeFile(configPath(), '{"schema_version":1}');
    await createManifest({ binDir: e.binDir, version: '1' });
    await writeFile(configPath(), '{"schema_version":1,"connect_ms":0}');
    await writeFile(join(e.binDir, 'escritorio-hook.exe'), 'tampered');

    const ignoring = await verifyManifest({ binDir: e.binDir, ignore: [HOOK_CONFIG_FILE] });
    expect(ignoring.ok).toBe(false);
    expect(ignoring.mismatches.map((m) => m.file)).toEqual(['escritorio-hook.exe']);
    const full = await verifyManifest({ binDir: e.binDir });
    expect(full.mismatches.map((m) => m.file).sort()).toEqual([
      'escritorio-hook.exe',
      HOOK_CONFIG_FILE,
    ]);
    await expect(
      verifyManifest({ binDir: e.binDir, ignore: ['escritorio-hook.exe'] }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});
