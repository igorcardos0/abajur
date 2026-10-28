// Vitest globalSetup of apps/desktop (O3-CORR-2.3, QA-122, P-323): pins the native hook once per run.
// Copies `escritorio-hook*.exe` from `packages/hooks/native/target/release` to a temporary folder (hashes checked
// against the source at the moment of the copy, see pin-hook.ts), writes a minimal test `escritorio-hook.json` next
// to them (SEC-020; the origin's one is never copied: it may carry the real spool of the user), exports the folder in
// ESCRITORIO_TEST_PINNED_HOOK_DIR and deletes it in the teardown. Tests read it through `pinnedHookBinDir()`
// (src/main/ingest/test-support.ts), so a recompile of target/release in the middle of a run cannot change the
// executable they spawn.
//
// It never fails the run: with no executable at the origin (or one that keeps changing) only the tests that need the
// hook fail, with the reason in ESCRITORIO_TEST_PINNED_HOOK_ERROR, instead of every test of the package.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { pinHookFiles, writeTestHookConfig } from './pin-hook.ts';

export const PINNED_DIR_VARIABLE = 'ESCRITORIO_TEST_PINNED_HOOK_DIR';
export const PINNED_ERROR_VARIABLE = 'ESCRITORIO_TEST_PINNED_HOOK_ERROR';

/** `process.env` has no typed `delete` for a computed key; assigning `undefined` would store the string "undefined". */
function unset(name: typeof PINNED_DIR_VARIABLE | typeof PINNED_ERROR_VARIABLE): void {
  Reflect.deleteProperty(process.env, name);
}

const SOURCE_DIR = path.resolve(
  import.meta.dirname,
  '../../../../packages/hooks/native/target/release',
);

export default async function setup(): Promise<() => void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-pinned-hook-'));
  process.env[PINNED_DIR_VARIABLE] = dir;
  unset(PINNED_ERROR_VARIABLE);
  writeTestHookConfig(dir);
  try {
    const result = await pinHookFiles({ sourceDir: SOURCE_DIR, targetDir: dir });
    if (!result.files.some((file) => /^escritorio-hook\.exe$/i.test(file.name))) {
      process.env[PINNED_ERROR_VARIABLE] =
        `escritorio-hook.exe was not found in ${SOURCE_DIR}; build it with "pnpm --filter @escritorio/hooks build:native"`;
    }
  } catch (error) {
    process.env[PINNED_ERROR_VARIABLE] = error instanceof Error ? error.message : String(error);
  }
  return () => {
    unset(PINNED_DIR_VARIABLE);
    unset(PINNED_ERROR_VARIABLE);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
}
