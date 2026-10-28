// Stages the hook executables for the packager (O2-IN-05.1): `apps/desktop/release/resources/hooks/` with
// `escritorio-hook.exe`, `escritorio-hook-ctl.exe` and `manifest.json`. It compiles nothing; order:
//
//   pnpm --filter @escritorio/hooks build:native                              # release, WITHOUT test-args (cargo, slow)
//   node packages/hooks/scripts/make-manifest.mjs packages/hooks/native/target/release <version>
//   pnpm --filter @escritorio/desktop stage:hooks                             # this script
//
// Usage: node scripts/stage-hooks.ts [--bin-dir <dir>] [--dest <dir>]
//   --bin-dir  default: packages/hooks/native/target/release
//   --dest     default: apps/desktop/release/resources/hooks (what the unpackaged app and the E2E use). The installer
//              pipeline (scripts/dist.ts, O4-IN-02.1) passes its own folder, so `pnpm dist` and `pnpm dist:snapshot`
//              never compete with the default staging folder.
// Fails with the exact commands to run when a file is missing, when an executable is the `test-args` build, or when
// the manifest does not match. Details: docs/infra/runbook.md §12.8.
import path from 'node:path';

import { log } from './lib/log.ts';
import { parseStageHooksArgs, StageHooksError, stageHooks } from './lib/stage-hooks.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const DEFAULT_BIN_DIR = path.resolve(
  DESKTOP_DIR,
  '..',
  '..',
  'packages',
  'hooks',
  'native',
  'target',
  'release',
);
/** Default staging folder (the unpackaged app looks here, `STAGED_HOOKS_SEGMENTS` in hooks-config/paths.ts). */
const DEFAULT_DEST_DIR = path.join(DESKTOP_DIR, 'release', 'resources', 'hooks');

const { binDir, destDir } = parseStageHooksArgs(process.argv.slice(2), {
  binDir: DEFAULT_BIN_DIR,
  destDir: DEFAULT_DEST_DIR,
});

try {
  const result = await stageHooks({ binDir, destDir });
  log(
    `Hooks staged for the packager (manifest version ${result.version}, REDACT_VERSION ${result.redactVersion}):`,
  );
  log(`  from ${binDir}`);
  log(`  to   ${result.destDir}`);
  for (const file of result.files) {
    const kind = result.kinds[file.name];
    log(
      `  ${file.name}  ${String(file.bytes)} bytes${kind === undefined ? '' : `  (${kind} build)`}`,
    );
  }
  log(
    'Manifest verified against the staged files. escritorio-hook.json was not copied (the install writes it).',
  );
} catch (error) {
  if (error instanceof StageHooksError) {
    console.error(`stage:hooks failed (${error.code}): ${error.message}`);
    for (const line of error.hint) console.error(line);
  } else {
    console.error(`stage:hooks failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  process.exitCode = 1;
}
