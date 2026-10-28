import { spawnSync } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { sha256Hex } from './fs-ops.ts';
import { createManifest, MANIFEST_FILE, verifyManifest } from './manifest.ts';
import { FAKE_CTL_BYTES, FAKE_OBSERVE_BYTES, useTestEnv } from './test-utils/env.ts';

const env = useTestEnv();

describe('createManifest / verifyManifest (REC-05, SR-008, HK-09)', () => {
  it('records the SHA-256 and size of each file in the documented format', async () => {
    const e = env();
    await writeFile(join(e.binDir, 'escritorio-hook.json'), '{"schema_version":1}\n');
    const manifest = await createManifest({
      binDir: e.binDir,
      version: '1.2.3',
      now: () => new Date('2026-10-27T12:00:00.000Z'),
    });
    const onDisk = JSON.parse(await readFile(join(e.binDir, MANIFEST_FILE), 'utf8')) as unknown;
    expect(onDisk).toEqual({
      schema_version: 1,
      version: '1.2.3',
      created_at: '2026-10-27T12:00:00.000Z',
      files: {
        'escritorio-hook.exe': {
          sha256: sha256Hex(FAKE_OBSERVE_BYTES),
          bytes: FAKE_OBSERVE_BYTES.length,
        },
        'escritorio-hook-ctl.exe': {
          sha256: sha256Hex(FAKE_CTL_BYTES),
          bytes: FAKE_CTL_BYTES.length,
        },
        'escritorio-hook.json': {
          sha256: sha256Hex(new TextEncoder().encode('{"schema_version":1}\n')),
          bytes: 21,
        },
      },
    });
    expect(manifest.files['escritorio-hook.json']?.bytes).toBe(21);
  });

  it('verifies a good installation', async () => {
    const result = await verifyManifest({ binDir: env().binDir });
    expect(result.ok).toBe(true);
    expect(result.mismatches).toEqual([]);
    expect(result.manifest?.version).toBe('0.0.0-test');
  });

  it('lists the file when one byte changes', async () => {
    const e = env();
    await writeFile(
      join(e.binDir, 'escritorio-hook.exe'),
      Buffer.concat([Buffer.from(FAKE_OBSERVE_BYTES), Buffer.from('x')]),
    );
    const result = await verifyManifest({ binDir: e.binDir });
    expect(result.ok).toBe(false);
    expect(result.mismatches).toEqual([
      expect.objectContaining({ file: 'escritorio-hook.exe', reason: 'hash_mismatch' }),
    ]);
  });

  it('lists a file that was deleted, and one that is not in the manifest', async () => {
    const e = env();
    await rm(join(e.binDir, 'escritorio-hook-ctl.exe'));
    expect((await verifyManifest({ binDir: e.binDir })).mismatches).toEqual([
      expect.objectContaining({ file: 'escritorio-hook-ctl.exe', reason: 'file_missing' }),
    ]);
    await writeFile(
      join(e.binDir, MANIFEST_FILE),
      JSON.stringify({ schema_version: 1, version: 'v', created_at: 't', files: {} }),
    );
    expect(
      (await verifyManifest({ binDir: e.binDir })).mismatches.map((m) => [m.file, m.reason]),
    ).toEqual([
      ['escritorio-hook.exe', 'not_listed'],
      ['escritorio-hook-ctl.exe', 'not_listed'],
    ]);
  });

  it('detects a changed configuration file once it is covered', async () => {
    const e = env();
    const config = join(e.binDir, 'escritorio-hook.json');
    await writeFile(config, '{"allowed_server_images":["C:\\\\app.exe"]}');
    await createManifest({ binDir: e.binDir, version: '1' });
    expect((await verifyManifest({ binDir: e.binDir })).ok).toBe(true);
    await writeFile(config, '{"allowed_server_images":["C:\\\\evil.exe"]}');
    expect((await verifyManifest({ binDir: e.binDir })).mismatches).toEqual([
      expect.objectContaining({ file: 'escritorio-hook.json', reason: 'hash_mismatch' }),
    ]);
  });

  it('reports a missing or invalid manifest instead of throwing', async () => {
    const e = env();
    await writeFile(join(e.binDir, MANIFEST_FILE), 'not json');
    expect((await verifyManifest({ binDir: e.binDir })).mismatches[0]?.reason).toBe(
      'manifest_invalid',
    );
    await rm(join(e.binDir, MANIFEST_FILE));
    expect((await verifyManifest({ binDir: e.binDir })).mismatches[0]?.reason).toBe(
      'manifest_missing',
    );
  });

  it('refuses manifest entries that point outside the folder', async () => {
    const e = env();
    const entry = { sha256: 'a'.repeat(64), bytes: 1 };
    await writeFile(
      join(e.binDir, MANIFEST_FILE),
      JSON.stringify({
        schema_version: 1,
        version: 'v',
        created_at: 't',
        files: {
          'escritorio-hook.exe': entry,
          'escritorio-hook-ctl.exe': entry,
          '..\\evil.exe': entry,
        },
      }),
    );
    const result = await verifyManifest({ binDir: e.binDir });
    expect(result.mismatches.some((m) => m.reason === 'invalid_name')).toBe(true);
  });

  it('createManifest refuses to run without the binaries', async () => {
    const e = env();
    await rm(join(e.binDir, 'escritorio-hook-ctl.exe'));
    await expect(createManifest({ binDir: e.binDir, version: '1' })).rejects.toMatchObject({
      code: 'MANIFEST_CREATE_FAILED',
    });
  });
});

describe('scripts/make-manifest.mjs', () => {
  const script = join(import.meta.dirname, '..', 'scripts', 'make-manifest.mjs');

  it('writes the manifest and exits 0', async () => {
    const e = env();
    await rm(join(e.binDir, MANIFEST_FILE));
    const run = spawnSync(process.execPath, [script, e.binDir, '9.9.9'], { encoding: 'utf8' });
    expect(run.status).toBe(0);
    const manifest = JSON.parse(await readFile(join(e.binDir, MANIFEST_FILE), 'utf8')) as {
      version: string;
    };
    expect(manifest.version).toBe('9.9.9');
    expect((await verifyManifest({ binDir: e.binDir })).ok).toBe(true);
  });

  it('exits 1 with the reason on stderr when a binary is missing, 2 on bad usage', async () => {
    const e = env();
    await rm(join(e.binDir, 'escritorio-hook.exe'));
    const failed = spawnSync(process.execPath, [script, e.binDir, '1'], { encoding: 'utf8' });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('MANIFEST_CREATE_FAILED');
    const usage = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    expect(usage.status).toBe(2);
  });
});
