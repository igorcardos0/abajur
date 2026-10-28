// `--escritorio-uninstall-hooks` (SR-023, AI-05): the app's uninstaller runs `<app>.exe --escritorio-uninstall-hooks`.
// No window, no database, no single-instance lock: the same merge-safe removal as the UI (backup first), then the exit
// code. Output: one line with a stable code only (never a path or the content of settings.json).
//
//   0  hooks removed, or nothing to remove (no settings.json, no entry of ours)
//   1  failure (settings.json unreadable/invalid, backup or write failed, environment unusable); nothing half-done:
//      the package restores the previous file or leaves it untouched
//
// Where it runs in main/index.ts: after the refusal of debugging switches and BEFORE `requestSingleInstanceLock()`.
// The uninstaller may run while the app is open (it is closed only afterwards); behind the lock the second instance
// would quit without removing anything (SR-087 ignores the argv of `second-instance`), leaving the hooks pointing at
// executables about to be deleted (AI-05). The removal is a read-merge-recheck-rename transaction (SR-018), so running
// next to an open app is safe. Any other argument is ignored (SR-023: this is the only one the app accepts).
import path from 'node:path';

import { uninstallHooks } from './hooks-config.ts';
import { resolveHooksLocation, type HooksLocationInput } from './paths.ts';
import { hooksErrorCode } from './problems.ts';

export const UNINSTALL_HOOKS_FLAG = '--escritorio-uninstall-hooks';

export type UninstallExitCode = 0 | 1;

/** Exact match only (no `=value`, no prefix): any other argument is ignored. */
export function isUninstallHooksMode(argv: readonly string[]): boolean {
  return argv.slice(1).some((arg) => arg === UNINSTALL_HOOKS_FLAG);
}

export interface UninstallModeOptions extends HooksLocationInput {
  /** `%LOCALAPPDATA%\Escritorio` (`resolveControlDataDir`); the backup goes to `<dataDir>\backups`. */
  readonly resolveDataDir: () => string;
  /** One line per run (default stdout / stderr; a packaged GUI app may have neither); codes only. */
  readonly print?: (line: string, failed: boolean) => void;
  readonly now?: () => Date;
}

function defaultPrint(line: string, failed: boolean): void {
  try {
    (failed ? process.stderr : process.stdout).write(`${line}\n`);
  } catch {
    // No console attached (Windows GUI subsystem): the exit code is the answer.
  }
}

export async function runUninstallHooksMode(
  options: UninstallModeOptions,
): Promise<UninstallExitCode> {
  const print = options.print ?? defaultPrint;
  let settingsPath: string;
  let backupDir: string;
  try {
    settingsPath = resolveHooksLocation(options).settingsPath;
    backupDir = path.join(options.resolveDataDir(), 'backups');
  } catch (error) {
    print(
      `[uninstall-hooks] FAILED ${hooksErrorCode(error) === 'UNKNOWN' ? 'ENVIRONMENT' : hooksErrorCode(error)}`,
      true,
    );
    return 1;
  }
  try {
    const r = await uninstallHooks({
      settingsPath,
      backupDir,
      ...(options.now === undefined ? {} : { now: options.now }),
    });
    print(
      r.changed
        ? `[uninstall-hooks] OK removed=${String(r.removed)}`
        : '[uninstall-hooks] OK nothing_to_remove',
      false,
    );
    return 0;
  } catch (error) {
    print(`[uninstall-hooks] FAILED ${hooksErrorCode(error)}`, true);
    return 1;
  }
}
