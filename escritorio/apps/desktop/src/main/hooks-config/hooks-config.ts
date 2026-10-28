// Hooks configuration of the main (O2-BE-03c.3): implements `HooksConfig` (ports.ts) on top of @escritorio/hooks.
//
// - status  = `status()` + `verify()` of the package, re-run on every call (L-05: the integrity of the binaries is
//             checked again each time), mapped to the contract states and issues.
// - preview = `dryRun()` as readable, masked lines: event, matcher, executable NAME and arguments (never a path other than
//             the settings file the user owns, SR-021/SR-022).
// - install = the package `install()` with `allowed_server_images = [appExePath]` (pedido O2-BE-03b §3) and the control
//             hook on. The package already runs, in this order, the manifest check, `ensureDataDirs`, `writeHookConfig`
//             (+ its manifest entry) and the merge; calling `writeHookConfig` here as well would leave the manifest out of
//             step with the file. Over `broken`/`outdated` it repairs (same merge).
// - uninstall = the package `uninstall()` (backup first).
// - install/preview(install) first check the executables and their manifest (`verifyManifest`): absent => the specific
//   `HOOKS_BINARIES_MISSING` problem (O2-BE-03e.1, P-6) BEFORE the confirmation dialog.
// - QA-210 (O3-CORR-2.2): an executable that does not match its manifest (hash/size, "Adulterado ou quebrado") is
//   REPAIRED by `install` from the copy that ships with the app (`sourceDir`), when that copy matches its own manifest:
//   both executables and the manifest are copied over (temp file + rename), verified again, then the normal install
//   runs (config, manifest entry, merge, its own post-write verification). Without a usable copy (packaged: the app's
//   copy IS the installed one; or the copy is tampered too) the answer is `HOOKS_BINARIES_TAMPERED` (412), before the
//   dialog when it comes from `preview`; never `CONFLICT`.
// Errors become problems by code, without paths (problems.ts). Diagnostics: stable codes only.
import { copyFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';

import {
  HOOK_CONFIG_FILE,
  dryRun,
  install,
  status as hooksStatus,
  uninstall,
  verify,
  verifyManifest,
  type DryRunEntry,
  type InstallState,
  type ManifestMismatchReason,
  type ManifestVerification,
  type StatusResult,
} from '@escritorio/hooks';
import { problem, type Problem, type Result } from '@escritorio/contracts';

import type {
  HooksConfig,
  HooksIssue,
  HooksPreview,
  HooksState,
  HooksStatusView,
} from './ports.ts';
import {
  binariesMissingDetail,
  binariesTamperedProblem,
  hooksErrorCode,
  hooksProblem,
} from './problems.ts';

export interface HooksConfigOptions {
  /** The `settings.json` of Claude Code (paths.ts; a temporary file in tests). */
  readonly settingsPath: string;
  /** Folder of `escritorio-hook.exe`, `escritorio-hook-ctl.exe`, `manifest.json` and `escritorio-hook.json`. */
  readonly binDir: string;
  /**
   * QA-210: the copy of the executables (with its `manifest.json`) that ships with the app, used to repair a tampered
   * `binDir`. Absent or equal to `binDir` = nothing to repair from (`HOOKS_BINARIES_TAMPERED`).
   */
  readonly sourceDir?: string;
  /** `%LOCALAPPDATA%\Escritorio`: spool and control key (written to `escritorio-hook.json`). */
  readonly dataDir: string;
  /** Default `<dataDir>\backups`. */
  readonly backupDir?: string;
  /** The exe that serves the control pipe: `process.execPath` (the app; `electron.exe` in development). */
  readonly appExePath: string;
  /** Registers the synchronous control hook (default true). */
  readonly controlEnabled?: boolean;
  /** `app.isPackaged`: picks the text of `HOOKS_BINARIES_MISSING` (reinstall vs. build commands). Default false. */
  readonly packaged?: boolean;
  /** Stable codes only; each distinct code is reported once (default `console.warn('[hooks] <code>')`). */
  readonly warn?: (code: string) => void;
  /** Test seam passed to the package (`skipManifest` only for merge tests). */
  readonly skipManifest?: boolean;
  readonly now?: () => Date;
}

const STATE_OF: Readonly<Record<InstallState, HooksState>> = {
  ausente: 'not_installed',
  instalado_integro: 'installed',
  instalado_desatualizado: 'outdated',
  instalado_corrompido: 'broken',
};

/** Mismatches that mean "the files are not there" (`hash_mismatch`/`size_mismatch` are integrity: `CONFLICT`). */
const MISSING_REASONS: ReadonlySet<ManifestMismatchReason> = new Set([
  'manifest_missing',
  'manifest_invalid',
  'file_missing',
  'not_listed',
]);

/** Mismatches that mean "the file changed" (integrity), repaired from `sourceDir`. */
const TAMPER_REASONS: ReadonlySet<ManifestMismatchReason> = new Set([
  'hash_mismatch',
  'size_mismatch',
]);
/** What a repair copies from `sourceDir`, executables first and the manifest last. */
const REPAIR_FILES = ['escritorio-hook.exe', 'escritorio-hook-ctl.exe', 'manifest.json'] as const;
const REPAIR_SUFFIX = '.repair-tmp';

type TamperCheck =
  | { readonly kind: 'intact' }
  | { readonly kind: 'repairable'; readonly sourceDir: string }
  | { readonly kind: 'problem'; readonly problem: Problem };

const MAX_LINE = 200;
const MARKER_PREFIX = '--escritorio-hook=';

function printable(value: string): string {
  let out = '';
  for (const ch of value) {
    const cp = ch.codePointAt(0) ?? 0;
    out += cp < 0x20 || (cp >= 0x7f && cp < 0xa0) ? ' ' : ch;
  }
  return out;
}

/** `+ PreToolUse (*)  escritorio-hook-ctl.exe ctl` from a masked dry-run entry. */
export function previewLine(sign: '+' | '-', entry: DryRunEntry): string {
  const command = entry.handler.command;
  const exe =
    typeof command === 'string' && command.trim() !== ''
      ? path.win32.basename(command.replaceAll('/', '\\'))
      : '(comando)';
  const rawArgs = entry.handler.args;
  const args = Array.isArray(rawArgs)
    ? rawArgs
        .filter((a): a is string => typeof a === 'string' && !a.startsWith(MARKER_PREFIX))
        .filter((a) => !/^[A-Za-z]:[\\/]|^[\\/]{2}/.test(a))
    : [];
  const matcher = entry.matcher === undefined ? '' : ` (${entry.matcher})`;
  const line = printable(`${sign} ${entry.event}${matcher}  ${[exe, ...args].join(' ')}`);
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line;
}

function sameImage(a: string, b: string): boolean {
  return path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase();
}

function issuesOf(status: StatusResult, manifest: ManifestVerification | null): HooksIssue[] {
  const issues = new Set<HooksIssue>();
  for (const reason of status.inactiveReasons) {
    if (reason === 'disableAllHooks') issues.add('disable_all_hooks');
    else if (reason === 'allowManagedHooksOnly') issues.add('allow_managed_hooks_only');
    else if (reason.startsWith('settings_invalido:')) issues.add('settings_unreadable');
  }
  for (const mismatch of manifest?.mismatches ?? []) {
    if (mismatch.reason === 'file_missing' || mismatch.reason === 'manifest_missing') {
      issues.add('executable_missing');
    } else {
      issues.add('executable_hash_mismatch');
    }
  }
  return [...issues];
}

export function createHooksConfig(options: HooksConfigOptions): HooksConfig {
  const controlEnabled = options.controlEnabled ?? true;
  const packaged = options.packaged ?? false;
  const backupDir = options.backupDir ?? path.join(options.dataDir, 'backups');
  const reported = new Set<string>();
  const sink =
    options.warn ??
    ((code: string) => {
      console.warn(`[hooks] ${code}`);
    });
  const warnOnce = (code: string): void => {
    if (reported.has(code)) return;
    reported.add(code);
    sink(code);
  };
  const base = { settingsPath: options.settingsPath, binDir: options.binDir, controlEnabled };

  function failure<T>(op: string, error: unknown): Result<T> {
    sink(`${op}_failed:${hooksErrorCode(error)}`);
    return { ok: false, error: hooksProblem(error, { packaged }) };
  }

  /**
   * `HOOKS_BINARIES_MISSING` when the manifest or an executable is absent (no hash comparison: a tampered file stays
   * `CONFLICT` through `install`). `null` when nothing is missing or the check itself cannot run.
   */
  async function binariesMissing(op: string): Promise<Problem | null> {
    let verification: ManifestVerification;
    try {
      verification = await verifyManifest({ binDir: options.binDir, ignore: [HOOK_CONFIG_FILE] });
    } catch {
      return null;
    }
    const missing = verification.mismatches.find((m) => MISSING_REASONS.has(m.reason));
    if (missing === undefined) return null;
    const manifestProblem =
      missing.reason === 'manifest_missing' || missing.reason === 'manifest_invalid';
    const code = manifestProblem ? 'MANIFEST_MISSING' : 'EXECUTABLE_MISSING';
    sink(`${op}_failed:${code}`);
    return problem('HOOKS_BINARIES_MISSING', {
      detail: binariesMissingDetail(packaged),
      errors: [
        {
          path: 'hooks',
          code,
          message: manifestProblem
            ? 'manifest.json dos hooks ausente ou inválido'
            : 'executável dos hooks ausente ou não listado no manifesto',
        },
      ],
    });
  }

  /**
   * QA-210: is `binDir` tampered (an executable with another hash/size than its manifest) and, if so, can the app's copy
   * repair it? `intact` also when the check itself cannot run (the package's install verifies again anyway).
   */
  async function tamperCheck(op: string): Promise<TamperCheck> {
    let installed: ManifestVerification;
    try {
      installed = await verifyManifest({ binDir: options.binDir, ignore: [HOOK_CONFIG_FILE] });
    } catch {
      return { kind: 'intact' };
    }
    if (!installed.mismatches.some((m) => TAMPER_REASONS.has(m.reason))) return { kind: 'intact' };
    const source = options.sourceDir;
    if (source === undefined || sameImage(source, options.binDir)) {
      sink(`${op}_failed:EXECUTABLE_TAMPERED`);
      return { kind: 'problem', problem: binariesTamperedProblem('EXECUTABLE_TAMPERED', packaged) };
    }
    let original: ManifestVerification;
    try {
      original = await verifyManifest({ binDir: source, ignore: [HOOK_CONFIG_FILE] });
    } catch {
      original = { ok: false, mismatches: [], manifest: null };
    }
    if (!original.ok) {
      sink(`${op}_failed:SOURCE_TAMPERED`);
      return { kind: 'problem', problem: binariesTamperedProblem('SOURCE_TAMPERED', packaged) };
    }
    return { kind: 'repairable', sourceDir: source };
  }

  /** Copies the app's executables and manifest over `binDir` (temp file + rename each) and verifies the result. */
  async function repairBinaries(sourceDir: string): Promise<Problem | null> {
    for (const name of REPAIR_FILES) {
      const target = path.join(options.binDir, name);
      const temp = `${target}${REPAIR_SUFFIX}`;
      try {
        await copyFile(path.join(sourceDir, name), temp);
        await rename(temp, target);
      } catch {
        await rm(temp, { force: true }).catch(() => undefined);
        sink('install_failed:REPAIR_WRITE_FAILED');
        return problem('INTERNAL_ERROR', {
          detail:
            'Não foi possível restaurar os programas dos hooks agora (algum pode estar em uso). Feche as sessões do Claude Code e tente de novo.',
          errors: [
            { path: 'hooks', code: 'REPAIR_WRITE_FAILED', message: 'falha ao copiar os programas' },
          ],
        });
      }
    }
    let after: ManifestVerification;
    try {
      after = await verifyManifest({ binDir: options.binDir, ignore: [HOOK_CONFIG_FILE] });
    } catch {
      after = { ok: false, mismatches: [], manifest: null };
    }
    if (!after.ok) {
      sink('install_failed:REPAIR_VERIFICATION_FAILED');
      return binariesTamperedProblem('REPAIR_VERIFICATION_FAILED', packaged);
    }
    sink('install_repaired_binaries');
    return null;
  }

  async function readStatus(): Promise<HooksStatusView> {
    const status = await hooksStatus({ ...base, dataDir: options.dataDir });
    let manifest: ManifestVerification | null;
    try {
      manifest = (await verify(base)).manifest;
    } catch {
      // `verify` refuses a settings file it cannot parse; the binaries are still checked on their own.
      manifest = await verifyManifest({ binDir: options.binDir }).catch(() => null);
    }
    let state = STATE_OF[status.state];
    const images = status.control.allowedServerImages;
    if (
      controlEnabled &&
      state === 'installed' &&
      !images.some((i) => sameImage(i, options.appExePath))
    ) {
      // The control hook would refuse this app as the server of its pipe: reinstalling writes the current exe.
      state = 'outdated';
      warnOnce('control_image_mismatch');
    }
    if (status.control.warnings.includes('image_dev_electron'))
      warnOnce('control_image_dev_electron');
    if (status.control.warnings.includes('image_not_found')) warnOnce('control_image_not_found');
    if (status.inactiveReasons.includes('spool_ausente')) warnOnce('spool_missing');
    const version = manifest?.manifest?.version ?? null;
    return {
      state,
      version: version !== null && version.length <= 64 ? version : null,
      issues: issuesOf(status, manifest),
    };
  }

  return {
    async status() {
      try {
        return { ok: true, data: await readStatus() };
      } catch (error) {
        return failure('status', error);
      }
    },

    async preview(action) {
      try {
        if (action === 'install' && options.skipManifest !== true) {
          const missing = await binariesMissing('preview');
          if (missing !== null) return { ok: false, error: missing };
          // Before the dialog: a tampered executable without a usable copy cannot be repaired by confirming.
          const tamper = await tamperCheck('preview');
          if (tamper.kind === 'problem') return { ok: false, error: tamper.problem };
        }
        const dry = await dryRun(base);
        const data: HooksPreview =
          action === 'install'
            ? {
                settingsPath: options.settingsPath,
                added: dry.diff.added.map((e) => previewLine('+', e)),
                removed: dry.diff.removed.map((e) => previewLine('-', e)),
              }
            : {
                settingsPath: options.settingsPath,
                added: [],
                removed: dry.ourEntriesBefore.map((e) => previewLine('-', e)),
              };
        return { ok: true, data };
      } catch (error) {
        return failure('preview', error);
      }
    },

    async install() {
      try {
        if (options.skipManifest !== true) {
          const missing = await binariesMissing('install');
          if (missing !== null) return { ok: false, error: missing };
          const tamper = await tamperCheck('install');
          if (tamper.kind === 'problem') return { ok: false, error: tamper.problem };
          if (tamper.kind === 'repairable') {
            const failed = await repairBinaries(tamper.sourceDir);
            if (failed !== null) return { ok: false, error: failed };
          }
        }
        const r = await install({
          settingsPath: options.settingsPath,
          backupDir,
          binDir: options.binDir,
          dataDir: options.dataDir,
          controlEnabled,
          appExePath: options.appExePath,
          ...(options.skipManifest === undefined ? {} : { skipManifest: options.skipManifest }),
          ...(options.now === undefined ? {} : { now: options.now }),
        });
        return {
          ok: true,
          data: {
            backupCreated: r.backupPath !== null,
            backupFileName: r.backupPath === null ? null : path.win32.basename(r.backupPath),
          },
        };
      } catch (error) {
        return failure('install', error);
      }
    },

    async uninstall() {
      try {
        const r = await uninstallHooks({
          settingsPath: options.settingsPath,
          backupDir,
          ...(options.now === undefined ? {} : { now: options.now }),
        });
        return {
          ok: true,
          data: {
            backupCreated: r.backupPath !== null,
            backupFileName: r.backupPath === null ? null : path.win32.basename(r.backupPath),
          },
        };
      } catch (error) {
        return failure('uninstall', error);
      }
    },
  };
}

/** The same routine for the UI and for `--escritorio-uninstall-hooks` (SR-023): merge-safe removal, backup first. */
export async function uninstallHooks(input: {
  readonly settingsPath: string;
  readonly backupDir: string;
  readonly now?: () => Date;
}): Promise<{
  readonly changed: boolean;
  readonly backupPath: string | null;
  readonly removed: number;
}> {
  return uninstall({
    settingsPath: input.settingsPath,
    backupDir: input.backupDir,
    ...(input.now === undefined ? {} : { now: input.now }),
  });
}
