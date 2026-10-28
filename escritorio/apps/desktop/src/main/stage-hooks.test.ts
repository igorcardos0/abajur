import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createManifest } from '@escritorio/hooks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  classifyHookExecutable,
  CTL_EXE,
  OBSERVE_EXE,
  PER_MACHINE_CONFIG,
  StageHooksError,
  stageHooks,
} from '../../scripts/lib/stage-hooks.ts';
import { PACKAGED_HOOKS_DIR_NAME } from './hooks-config/paths.ts';

/** A fake PE file: `MZ`, filler and the given strings (the check only looks at the bytes). */
function fakeExe(...strings: string[]): Buffer {
  return Buffer.concat([
    Buffer.from('MZ\x90\x00'),
    ...strings.map((text) => Buffer.from(`\0\0${text}\0\0`, 'utf8')),
  ]);
}

const PRODUCTION = fakeExe('config-absent', 'config-ignored', '--trace', 'observe');
const TEST_ARGS = fakeExe('config-ignored', '--trace', '--spool-dir', '--key-file', '--pipe');

let root: string;
let binDir: string;
let destDir: string;

async function writeBin(
  observe: Buffer = PRODUCTION,
  ctl: Buffer = PRODUCTION,
  withManifest = true,
): Promise<void> {
  await writeFile(path.join(binDir, OBSERVE_EXE), observe);
  await writeFile(path.join(binDir, CTL_EXE), Buffer.concat([ctl, Buffer.from('ctl')]));
  if (withManifest) await createManifest({ binDir, version: '9.9.9-test' });
}

async function failureOf(work: Promise<unknown>): Promise<StageHooksError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof StageHooksError) return error;
    throw error;
  }
  throw new Error('expected a StageHooksError');
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'esc-stage-'));
  binDir = path.join(root, 'bin');
  destDir = path.join(root, 'release', 'resources', 'hooks');
  await mkdir(binDir, { recursive: true });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('classifyHookExecutable', () => {
  it('production: both production markers and no test marker', () => {
    expect(classifyHookExecutable(PRODUCTION).kind).toBe('production');
  });

  it('test-args: any of the test-only argument names', () => {
    for (const marker of ['--spool-dir', '--key-file', '--pipe', '--allow']) {
      const result = classifyHookExecutable(fakeExe('config-absent', 'config-ignored', marker));
      expect(result).toEqual({ kind: 'test-args', found: [marker] });
    }
    expect(classifyHookExecutable(TEST_ARGS).kind).toBe('test-args');
  });

  it('unknown: neither kind of marker (the check cannot vouch for it)', () => {
    expect(classifyHookExecutable(fakeExe('--trace')).kind).toBe('unknown');
    expect(classifyHookExecutable(fakeExe('config-absent')).kind).toBe('unknown');
  });

  it('not an executable: no MZ header', () => {
    expect(classifyHookExecutable(Buffer.from('config-absent config-ignored')).kind).toBe(
      'not-an-executable',
    );
    expect(classifyHookExecutable(new Uint8Array()).kind).toBe('not-an-executable');
  });
});

describe('stageHooks', () => {
  it('copies the two executables and the manifest, verified, and nothing else', async () => {
    await writeBin();
    await writeFile(path.join(binDir, 'unrelated.pdb'), 'x');
    const result = await stageHooks({ binDir, destDir });
    expect(result.version).toBe('9.9.9-test');
    expect(result.files.map((file) => file.name)).toEqual([OBSERVE_EXE, CTL_EXE, 'manifest.json']);
    expect((await readdir(destDir)).sort()).toEqual([CTL_EXE, OBSERVE_EXE, 'manifest.json']);
    for (const name of [OBSERVE_EXE, CTL_EXE, 'manifest.json']) {
      expect(await readFile(path.join(destDir, name))).toEqual(
        await readFile(path.join(binDir, name)),
      );
    }
  });

  it('can run again over its own output (the previous files are replaced)', async () => {
    await writeBin();
    await stageHooks({ binDir, destDir });
    await writeBin(Buffer.concat([PRODUCTION, Buffer.from('v2')]));
    await stageHooks({ binDir, destDir });
    expect(await readFile(path.join(destDir, OBSERVE_EXE))).toEqual(
      await readFile(path.join(binDir, OBSERVE_EXE)),
    );
  });

  it('refuses the test-args build of either executable, and stages nothing', async () => {
    await writeBin(TEST_ARGS, PRODUCTION);
    const first = await failureOf(stageHooks({ binDir, destDir }));
    expect(first.code).toBe('NOT_PRODUCTION_BUILD');
    expect(first.message).toContain('test-args');
    expect(first.hint.join('\n')).toContain('pnpm --filter @escritorio/hooks build:native');
    expect(first.hint.join('\n')).toContain('make-manifest.mjs');

    await writeBin(PRODUCTION, TEST_ARGS);
    expect((await failureOf(stageHooks({ binDir, destDir }))).code).toBe('NOT_PRODUCTION_BUILD');
    expect(existsSync(destDir)).toBe(false);
  });

  it('refuses a missing executable or manifest with the exact commands', async () => {
    await writeBin(PRODUCTION, PRODUCTION, false);
    const noManifest = await failureOf(stageHooks({ binDir, destDir }));
    expect(noManifest.code).toBe('FILES_MISSING');
    expect(noManifest.message).toContain('manifest.json');
    expect(noManifest.hint.join('\n')).toContain('stage:hooks');

    await rm(path.join(binDir, OBSERVE_EXE));
    const incomplete = await failureOf(stageHooks({ binDir, destDir }));
    expect(incomplete.code).toBe('FILES_MISSING');
    expect(incomplete.message).toContain(OBSERVE_EXE);
  });

  it('refuses a folder that does not exist', async () => {
    const error = await failureOf(stageHooks({ binDir: path.join(root, 'nope'), destDir }));
    expect(error.code).toBe('BIN_DIR_MISSING');
  });

  it('refuses an executable changed after the manifest was made', async () => {
    await writeBin();
    await writeFile(
      path.join(binDir, CTL_EXE),
      Buffer.concat([PRODUCTION, Buffer.from('changed')]),
    );
    const error = await failureOf(stageHooks({ binDir, destDir }));
    expect(error.code).toBe('MANIFEST_MISMATCH');
    expect(error.message).toContain(`${CTL_EXE} (hash_mismatch)`);
    expect(existsSync(destDir)).toBe(false);
  });

  it('refuses a manifest that lists the per-machine configuration', async () => {
    await writeBin(PRODUCTION, PRODUCTION, false);
    await writeFile(path.join(binDir, PER_MACHINE_CONFIG), '{"schema_version":1}');
    await createManifest({ binDir, version: '1.0.0' });
    const error = await failureOf(stageHooks({ binDir, destDir }));
    expect(error.code).toBe('PER_MACHINE_CONFIG_LISTED');
    expect(existsSync(destDir)).toBe(false);
  });

  it('never copies escritorio-hook.json, even when it sits beside the executables', async () => {
    await writeBin();
    await writeFile(path.join(binDir, PER_MACHINE_CONFIG), '{"schema_version":1}');
    await stageHooks({ binDir, destDir });
    expect(existsSync(path.join(destDir, PER_MACHINE_CONFIG))).toBe(false);
  });

  it('removes a stale escritorio-hook.json from the staging folder', async () => {
    await writeBin();
    await mkdir(destDir, { recursive: true });
    await writeFile(path.join(destDir, PER_MACHINE_CONFIG), '{}');
    await stageHooks({ binDir, destDir });
    expect((await readdir(destDir)).sort()).toEqual([CTL_EXE, OBSERVE_EXE, 'manifest.json']);
  });

  it('refuses a staging folder that holds files it did not write', async () => {
    await writeBin();
    await mkdir(destDir, { recursive: true });
    await writeFile(path.join(destDir, 'notes.txt'), 'mine');
    const error = await failureOf(stageHooks({ binDir, destDir }));
    expect(error.code).toBe('DEST_NOT_EMPTY');
    expect(await readFile(path.join(destDir, 'notes.txt'), 'utf8')).toBe('mine');
  });
});

describe('convention with the app', () => {
  it('the staging folder is named like the folder the packaged app reads', () => {
    expect(PACKAGED_HOOKS_DIR_NAME).toBe('hooks');
    expect(path.basename(path.join('release', 'resources', PACKAGED_HOOKS_DIR_NAME))).toBe('hooks');
  });
});
