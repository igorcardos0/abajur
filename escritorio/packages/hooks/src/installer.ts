import { dirname, join } from 'node:path';

import { atomicWriteFile, type AtomicWriteOptions } from './atomic-write.ts';
import { createBackup, restoreBackup } from './backup.ts';
import { inspectDataDirs, ensureDataDirs } from './data-dirs.ts';
import { errnoCode, HooksInstallError, isHooksInstallError } from './errors.ts';
import { realFs, sha256Hex, type FsOps } from './fs-ops.ts';
import { buildHooksPlan, type HookPlanEntry } from './hooks-block.ts';
import {
  buildHookConfig,
  HOOK_CONFIG_FILE,
  inspectControl,
  writeHookConfig,
  type ControlInspection,
} from './hook-config.ts';
import { jsonEqual, stableStringify, type JsonObject } from './json.ts';
import { maskHandler } from './mask.ts';
import {
  assertManifestOk,
  updateManifestEntry,
  verifyManifest,
  type ManifestVerification,
} from './manifest.ts';
import {
  mergeInstall,
  mergeUninstall,
  protectedValues,
  pruneEmptyHooks,
  removeOurEntries,
} from './merge.ts';
import { collectOurEntries, type OurEntryRecord } from './ours.ts';
import { assertAbsolutePath } from './paths.ts';
import {
  parseSnapshot,
  readSnapshot,
  renderSettings,
  type ParsedSettings,
  type SettingsSnapshot,
} from './settings-file.ts';

/**
 * Install, uninstall, dry-run, verify and status of the Escritorio hooks in a `settings.json`.
 *
 * Every function takes explicit paths: nothing here has a default that points at a real Claude or Escritorio
 * folder. `resolveSettingsPath` (paths.ts) is the one place that knows where the real file is, and the caller
 * decides whether to use it.
 */

/** Attempts of the read -> merge -> write cycle when the file changes under us (SR-018). */
export const MAX_RACE_ATTEMPTS = 3;

/** Test seams. Not part of the supported API. */
export interface InternalOptions {
  readonly fs?: FsOps;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly clock?: () => number;
  /** Called after the backup and before the pre-rename re-read, so a test can play a concurrent writer. */
  readonly beforeRecheck?: (attempt: number) => Promise<void>;
}

export interface InstallOptions extends InternalOptions {
  readonly settingsPath: string;
  readonly backupDir: string;
  readonly binDir: string;
  readonly dataDir: string;
  readonly controlEnabled: boolean;
  /**
   * Absolute path of the executable that serves the control pipe: in production the app itself (the Electron
   * `utilityProcess` runs the same exe, `<install folder>\Escritorio.exe`); in development
   * `node_modules\electron\dist\electron.exe`. Written to `escritorio-hook.json` as the only `allowed_server_images`.
   */
  readonly appExePath: string;
  /** Name of the control pipe (default `escritorio-ctl`), written to `escritorio-hook.json`. */
  readonly pipeName?: string;
  /** Longest pause of the control hook in ms (default and maximum: hook timeout - 30 s). */
  readonly maxWaitMs?: number;
  readonly now?: () => Date;
  /**
   * Skips the integrity-manifest check and update (the configuration is still written). For tests of the merge
   * only.
   */
  readonly skipManifest?: boolean;
}

export interface UninstallOptions extends InternalOptions {
  readonly settingsPath: string;
  readonly backupDir: string;
  readonly now?: () => Date;
}

export interface DryRunOptions {
  readonly settingsPath: string;
  readonly binDir: string;
  readonly controlEnabled: boolean;
  readonly fs?: FsOps;
}

export interface VerifyOptions {
  readonly settingsPath: string;
  readonly binDir: string;
  readonly controlEnabled: boolean;
  readonly fs?: FsOps;
}

export interface StatusOptions extends VerifyOptions {
  readonly dataDir: string;
}

export type SettingsVerification = 'ok' | 'missing' | 'outdated' | 'partial';

/**
 * Whether the control hook will accept the app as the server of its pipe (`escritorio-hook.json`,
 * `allowed_server_images`). See `ControlWarning` in `hook-config.ts`.
 */
export type ControlStatus = ControlInspection;

export interface VerifyResult {
  readonly settings: SettingsVerification;
  readonly manifest: ManifestVerification;
  readonly control: ControlStatus;
}

export type InstallState =
  'ausente' | 'instalado_integro' | 'instalado_desatualizado' | 'instalado_corrompido';

export interface StatusResult {
  readonly state: InstallState;
  /**
   * Why installed hooks would not run: `disableAllHooks`, `allowManagedHooksOnly`, `spool_ausente`, and
   * `controle_sem_imagem` (control enabled but no server image configured: the control hook stays silent).
   */
  readonly inactiveReasons: string[];
  readonly settingsPath: string;
  readonly binDir: string;
  readonly dataDirsOk: boolean;
  readonly controlEnabled: boolean;
  readonly control: ControlStatus;
}

export interface InstallResult {
  readonly changed: boolean;
  /** Path of the backup of the previous file; `null` when there was no previous file. */
  readonly backupPath: string | null;
  readonly status: StatusResult;
}

export interface UninstallResult {
  readonly changed: boolean;
  readonly backupPath: string | null;
  /** Number of our handlers removed. */
  readonly removed: number;
}

export interface DryRunEntry {
  readonly event: string;
  readonly matcher: string | undefined;
  /** Masked copy of the handler. */
  readonly handler: JsonObject;
}

export interface DryRunResult {
  readonly ourEntriesBefore: DryRunEntry[];
  readonly ourEntriesAfter: DryRunEntry[];
  readonly diff: {
    readonly added: DryRunEntry[];
    readonly removed: DryRunEntry[];
    readonly unchanged: number;
  };
  /** The file would be written. */
  readonly willChange: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Helpers

function withPath(error: unknown, path: string): unknown {
  if (isHooksInstallError(error) && error.path === undefined) {
    return new HooksInstallError(error.code, `settings file ${path}: ${error.message}`, {
      path,
      cause: error,
    });
  }
  return error;
}

function entryKey(event: string, matcher: string | undefined, handler: JsonObject): string {
  return `${event}\u0000${matcher ?? '\u0001'}\u0000${stableStringify(handler)}`;
}

function planKeys(plan: readonly HookPlanEntry[]): string[] {
  return plan.map((entry) => entryKey(entry.event, entry.matcher, entry.handler)).sort();
}

function recordKeys(records: readonly OurEntryRecord[]): string[] {
  return records.map((r) => entryKey(r.event, r.matcher, r.handler)).sort();
}

function toDryRunEntry(
  event: string,
  matcher: string | undefined,
  handler: JsonObject,
): DryRunEntry {
  return { event, matcher, handler: maskHandler(handler) };
}

function readParsed(snapshot: SettingsSnapshot, path: string): ParsedSettings {
  return parseSnapshot(snapshot, path);
}

// ---------------------------------------------------------------------------------------------------------------
// Transaction: read -> merge -> backup -> re-read -> atomic write -> verify (-> rollback)

interface TransactParams extends InternalOptions {
  readonly settingsPath: string;
  readonly backupDir: string;
  readonly now: () => Date;
  /** Returns the new settings, or `null`/the same object when nothing changes. */
  readonly compute: (parsed: ParsedSettings) => JsonObject | null;
  /** The entries that must be present afterwards (install) or `[]` (uninstall). */
  readonly expected: readonly HookPlanEntry[];
}

interface TransactResult {
  readonly changed: boolean;
  readonly backupPath: string | null;
}

function verifyAfterWrite(
  settingsPath: string,
  before: ParsedSettings,
  after: SettingsSnapshot,
  expected: readonly HookPlanEntry[],
): string | null {
  if (!after.exists) return 'the file disappeared after the write';
  let parsed: ParsedSettings;
  try {
    parsed = parseSnapshot(after, settingsPath);
  } catch (error) {
    return isHooksInstallError(error)
      ? `the written file does not parse (${error.code})`
      : 'the written file does not parse';
  }
  if (parsed.state !== 'content') return 'the written file is empty';
  const ours = recordKeys(collectOurEntries(parsed.value));
  const wanted = planKeys(expected);
  if (ours.length !== wanted.length || ours.some((key, index) => key !== wanted[index])) {
    return 'our entries are not as expected';
  }
  if (!jsonEqual(protectedValues(parsed.value), protectedValues(before.value))) {
    return 'protected keys changed';
  }
  const restBefore = pruneEmptyHooks(removeOurEntries(before.value).settings);
  const restAfter = pruneEmptyHooks(removeOurEntries(parsed.value).settings);
  if (!jsonEqual(restBefore, restAfter))
    return 'the rest of the file is not equal to the previous one';
  return null;
}

/**
 * SEC-015: the file read back is not the one we wrote. Our entries are removed from the **current** content (best
 * effort, one atomic write, no further verification); the backup is never put back over somebody else's write.
 * Returns the sentence appended to the `CONCURRENT_MODIFICATION` error.
 */
async function withdrawOurEntries(
  settingsPath: string,
  fs: FsOps,
  sleepOptions: Pick<AtomicWriteOptions, 'sleep' | 'clock'>,
): Promise<string> {
  const current = await readSnapshot(settingsPath, fs);
  if (!current.exists) return 'the file no longer exists';
  let parsed: ParsedSettings;
  try {
    parsed = parseSnapshot(current, settingsPath);
  } catch {
    return 'the current content cannot be parsed, so it was left alone';
  }
  if (parsed.state !== 'content') return 'the current file is empty';
  const removal = mergeUninstall(parsed.value);
  if (removal.removed === 0) return 'nothing of ours is in the current content';
  try {
    await atomicWriteFile(settingsPath, renderSettings(parsed, removal.settings), {
      fs,
      ...sleepOptions,
    });
    return `${String(removal.removed)} handler(s) of ours were withdrawn from the current content`;
  } catch {
    return `${String(removal.removed)} handler(s) of ours are still in the current content and could not be withdrawn`;
  }
}

async function transact(params: TransactParams): Promise<TransactResult> {
  const fs = params.fs ?? realFs;
  const { settingsPath, backupDir } = params;
  const sleepOptions = {
    ...(params.sleep === undefined ? {} : { sleep: params.sleep }),
    ...(params.clock === undefined ? {} : { clock: params.clock }),
  };

  for (let attempt = 1; attempt <= MAX_RACE_ATTEMPTS; attempt++) {
    const snapshot = await readSnapshot(settingsPath, fs);
    const parsed = readParsed(snapshot, settingsPath);
    let next: JsonObject | null;
    try {
      next = params.compute(parsed);
    } catch (error) {
      throw withPath(error, settingsPath);
    }
    if (next === null || next === parsed.value) return { changed: false, backupPath: null };

    const bytes = renderSettings(parsed, next);

    let backupPath: string | null = null;
    if (snapshot.exists) {
      backupPath = (await createBackup({ backupDir, bytes: snapshot.bytes, now: params.now, fs }))
        .backupPath;
    }

    await params.beforeRecheck?.(attempt);

    // SR-018: re-read right before the rename. A changed file means somebody else wrote it: merge again on top.
    const current = await readSnapshot(settingsPath, fs);
    if (current.exists !== snapshot.exists || current.sha256 !== snapshot.sha256) {
      if (backupPath !== null) await fs.unlink(backupPath).catch(() => undefined);
      continue;
    }

    if (!snapshot.exists) {
      try {
        await fs.mkdir(dirname(settingsPath));
      } catch (error) {
        throw new HooksInstallError(
          'WRITE_FAILED',
          'could not create the folder of the settings file',
          {
            path: dirname(settingsPath),
            cause: error,
          },
        );
      }
    }
    await atomicWriteFile(settingsPath, bytes, { fs, ...sleepOptions });

    // SR-019: read it back and check it. Otherwise restore the backup and say where it is.
    const after = await readSnapshot(settingsPath, fs);
    const problem = verifyAfterWrite(settingsPath, parsed, after, params.expected);
    if (problem !== null) {
      // SEC-015 (SR-018, SR-019): only our own bytes may be rolled back. A different content means another process
      // wrote right after us (or the disk did not keep what we wrote): putting the backup back would erase that
      // write. Our entries are withdrawn from the current content instead, and the caller is told to retry.
      if (!after.exists || after.sha256 !== sha256Hex(bytes)) {
        const detail = await withdrawOurEntries(settingsPath, fs, sleepOptions);
        throw new HooksInstallError(
          'CONCURRENT_MODIFICATION',
          `the settings file changed right after it was written (${problem}); it was not rolled back${
            backupPath === null ? '' : ` and the backup is at ${backupPath}`
          }; ${detail}`,
          { path: settingsPath, backupPath: backupPath ?? undefined },
        );
      }
      try {
        if (backupPath !== null) {
          await restoreBackup({ backupPath, settingsPath, fs, ...sleepOptions });
        } else {
          await fs.unlink(settingsPath);
        }
      } catch (cause) {
        throw new HooksInstallError(
          'ROLLBACK_FAILED',
          `post-write verification failed (${problem}) and the previous file could not be restored; ${
            backupPath === null ? 'there was no previous file' : `the backup is at ${backupPath}`
          }`,
          { path: settingsPath, backupPath: backupPath ?? undefined, cause },
        );
      }
      throw new HooksInstallError(
        'POST_WRITE_VERIFICATION_FAILED',
        `post-write verification failed (${problem}); the previous file was restored${
          backupPath === null ? '' : ` from ${backupPath}`
        }`,
        { path: settingsPath, backupPath: backupPath ?? undefined },
      );
    }
    return { changed: true, backupPath };
  }
  throw new HooksInstallError(
    'CONCURRENT_MODIFICATION',
    `the settings file kept changing while it was being updated (${String(MAX_RACE_ATTEMPTS)} attempts); nothing was written`,
    { path: settingsPath },
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Public operations

/** Options of `writeHookConfig`/`buildHookConfig` taken from the install options. */
function hookConfigOptions(options: InstallOptions) {
  return {
    binDir: options.binDir,
    dataDir: options.dataDir,
    appExePath: options.appExePath,
    ...(options.pipeName === undefined ? {} : { pipeName: options.pipeName }),
    ...(options.maxWaitMs === undefined ? {} : { maxWaitMs: options.maxWaitMs }),
  };
}

async function readIfPresent(path: string, fs: FsOps): Promise<Uint8Array | null> {
  try {
    return await fs.readFile(path);
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') return null;
    throw new HooksInstallError(
      'HOOK_CONFIG_WRITE_FAILED',
      'could not read the previous configuration',
      {
        path,
        cause: error,
      },
    );
  }
}

/** Best effort: puts back the configuration that was there before (or removes the one we created). */
async function restoreHookConfig(
  path: string,
  previous: Uint8Array | null,
  fs: FsOps,
): Promise<void> {
  try {
    if (previous === null) await fs.unlink(path);
    else await atomicWriteFile(path, previous, { fs, errorCode: 'HOOK_CONFIG_WRITE_FAILED' });
  } catch {
    /* the manifest still describes the previous file: `status` reports `instalado_corrompido` */
  }
}

/**
 * Steps 3-5 of `install`: writes `escritorio-hook.json`, records it in the manifest (only its entry changes) and
 * checks the whole manifest. When the manifest cannot be updated, the previous configuration is put back, so the
 * manifest and the file on disk still agree.
 */
async function writeControlConfig(
  options: InstallOptions,
  fs: FsOps,
  withManifest: boolean,
): Promise<void> {
  const path = join(options.binDir, HOOK_CONFIG_FILE);
  const previous = withManifest ? await readIfPresent(path, fs) : null;
  await writeHookConfig({ ...hookConfigOptions(options), fs });
  if (!withManifest) return;
  try {
    await updateManifestEntry({ binDir: options.binDir, file: HOOK_CONFIG_FILE, fs });
  } catch (error) {
    await restoreHookConfig(path, previous, fs);
    throw error;
  }
  assertManifestOk(await verifyManifest({ binDir: options.binDir, fs }), options.binDir);
}

/**
 * Order (nothing in `settings.json` is touched when an earlier step fails):
 * 1. the binaries match the manifest (its entry of `escritorio-hook.json` may differ: it is about to be rewritten);
 * 2. the data folders exist and are writable;
 * 3. `escritorio-hook.json` is written with `allowed_server_images: [appExePath]`;
 * 4. its entry in `manifest.json` is updated (nothing else in the manifest changes);
 * 5. the whole manifest verifies;
 * 6. our entries are merged into `settings.json`.
 * `skipManifest` skips 1, 4 and 5.
 */
export async function install(options: InstallOptions): Promise<InstallResult> {
  assertAbsolutePath('settingsPath', options.settingsPath);
  assertAbsolutePath('backupDir', options.backupDir);
  assertAbsolutePath('binDir', options.binDir);
  assertAbsolutePath('dataDir', options.dataDir);
  assertAbsolutePath('appExePath', options.appExePath);
  // Validates pipeName and maxWaitMs before anything is written.
  buildHookConfig(hookConfigOptions(options));
  const fs = options.fs ?? realFs;
  const withManifest = options.skipManifest !== true;

  if (withManifest) {
    assertManifestOk(
      await verifyManifest({ binDir: options.binDir, fs, ignore: [HOOK_CONFIG_FILE] }),
      options.binDir,
    );
  }
  // Before any hook can run: the MSIX virtualisation of Claude Desktop needs the real folders to exist.
  await ensureDataDirs({ dataDir: options.dataDir, fs });
  await writeControlConfig(options, fs, withManifest);

  const plan = buildHooksPlan({ binDir: options.binDir, controlEnabled: options.controlEnabled });
  const result = await transact({
    ...options,
    now: options.now ?? (() => new Date()),
    compute: (parsed) => mergeInstall(parsed.value, plan),
    expected: plan,
  });
  const status = await getStatus({
    settingsPath: options.settingsPath,
    binDir: options.binDir,
    dataDir: options.dataDir,
    controlEnabled: options.controlEnabled,
    fs,
  });
  return { ...result, status };
}

export async function uninstall(options: UninstallOptions): Promise<UninstallResult> {
  assertAbsolutePath('settingsPath', options.settingsPath);
  assertAbsolutePath('backupDir', options.backupDir);
  let removed = 0;
  const result = await transact({
    ...options,
    now: options.now ?? (() => new Date()),
    compute: (parsed) => {
      if (parsed.state !== 'content') return null;
      const outcome = mergeUninstall(parsed.value);
      removed = outcome.removed;
      return outcome.removed === 0 ? null : outcome.settings;
    },
    expected: [],
  });
  return { ...result, removed: result.changed ? removed : 0 };
}

/** What `install` would do, without writing anything. Shows only our entries, with secrets masked. */
export async function dryRun(options: DryRunOptions): Promise<DryRunResult> {
  assertAbsolutePath('settingsPath', options.settingsPath);
  assertAbsolutePath('binDir', options.binDir);
  const fs = options.fs ?? realFs;
  const plan = buildHooksPlan({ binDir: options.binDir, controlEnabled: options.controlEnabled });
  const parsed = readParsed(await readSnapshot(options.settingsPath, fs), options.settingsPath);
  let merged: JsonObject;
  try {
    merged = mergeInstall(parsed.value, plan);
  } catch (error) {
    throw withPath(error, options.settingsPath);
  }
  const before = collectOurEntries(parsed.value);
  const after = collectOurEntries(merged);
  const beforeKeys = new Set(recordKeys(before));
  const afterKeys = new Set(recordKeys(after));
  const toEntry = (r: OurEntryRecord): DryRunEntry => toDryRunEntry(r.event, r.matcher, r.handler);
  return {
    ourEntriesBefore: before.map(toEntry),
    ourEntriesAfter: after.map(toEntry),
    diff: {
      added: after
        .filter((r) => !beforeKeys.has(entryKey(r.event, r.matcher, r.handler)))
        .map(toEntry),
      removed: before
        .filter((r) => !afterKeys.has(entryKey(r.event, r.matcher, r.handler)))
        .map(toEntry),
      unchanged: after.filter((r) => beforeKeys.has(entryKey(r.event, r.matcher, r.handler)))
        .length,
    },
    willChange: merged !== parsed.value || parsed.state === 'blank',
  };
}

function classify(parsed: ParsedSettings, plan: readonly HookPlanEntry[]): SettingsVerification {
  const current = recordKeys(collectOurEntries(parsed.value));
  if (current.length === 0) return 'missing';
  const wanted = planKeys(plan);
  if (current.length === wanted.length && current.every((key, index) => key === wanted[index]))
    return 'ok';
  const wantedSet = new Set(wanted);
  if (current.every((key) => wantedSet.has(key)) && new Set(current).size === current.length)
    return 'partial';
  return 'outdated';
}

/** Checks the settings file against the current plan and the binaries against their manifest. Writes nothing. */
export async function verify(options: VerifyOptions): Promise<VerifyResult> {
  assertAbsolutePath('settingsPath', options.settingsPath);
  assertAbsolutePath('binDir', options.binDir);
  const fs = options.fs ?? realFs;
  const plan = buildHooksPlan({ binDir: options.binDir, controlEnabled: options.controlEnabled });
  const parsed = readParsed(await readSnapshot(options.settingsPath, fs), options.settingsPath);
  return {
    settings: classify(parsed, plan),
    manifest: await verifyManifest({ binDir: options.binDir, fs }),
    control: await inspectControl(options.binDir, fs),
  };
}

/** The control hook is registered but cannot authenticate any server: it would stay silent. */
function controlWithoutImage(controlEnabled: boolean, control: ControlStatus): boolean {
  return controlEnabled && !control.configured;
}

function inactiveReasonsOf(
  parsed: ParsedSettings,
  spoolExists: boolean,
  controlInactive: boolean,
): string[] {
  const reasons: string[] = [];
  if (parsed.value.disableAllHooks === true) reasons.push('disableAllHooks');
  if (parsed.value.allowManagedHooksOnly === true) reasons.push('allowManagedHooksOnly');
  if (!spoolExists) reasons.push('spool_ausente');
  if (controlInactive) reasons.push('controle_sem_imagem');
  return reasons;
}

async function getStatus(options: StatusOptions): Promise<StatusResult> {
  const fs = options.fs ?? realFs;
  const dirs = await inspectDataDirs(options.dataDir, fs);
  const control = await inspectControl(options.binDir, fs);
  const controlInactive = controlWithoutImage(options.controlEnabled, control);
  const base = {
    settingsPath: options.settingsPath,
    binDir: options.binDir,
    dataDirsOk: dirs.ok,
    controlEnabled: options.controlEnabled,
    control,
  };

  let parsed: ParsedSettings;
  try {
    parsed = readParsed(await readSnapshot(options.settingsPath, fs), options.settingsPath);
  } catch (error) {
    if (isHooksInstallError(error) && error.code.startsWith('SETTINGS_')) {
      // Claude Code itself ignores a file it cannot parse: nothing of ours is active.
      return {
        ...base,
        state: 'instalado_corrompido',
        inactiveReasons: [
          `settings_invalido:${error.code}`,
          ...(dirs.spoolExists ? [] : ['spool_ausente']),
          ...(controlInactive ? ['controle_sem_imagem'] : []),
        ],
      };
    }
    throw error;
  }

  const plan = buildHooksPlan({ binDir: options.binDir, controlEnabled: options.controlEnabled });
  const settings = classify(parsed, plan);
  const inactiveReasons = inactiveReasonsOf(parsed, dirs.spoolExists, controlInactive);
  if (settings === 'missing') return { ...base, state: 'ausente', inactiveReasons };

  const manifest = await verifyManifest({ binDir: options.binDir, fs });
  let state: InstallState;
  if (!manifest.ok) state = 'instalado_corrompido';
  else if (settings === 'ok') state = 'instalado_integro';
  else state = 'instalado_desatualizado';
  return { ...base, state, inactiveReasons };
}

/**
 * State of the installation (SR-008, SR-019, HI-12): `ausente`, `instalado_integro`, `instalado_desatualizado`
 * (our entries differ from the current plan: other path, timeout, args, control on/off) or `instalado_corrompido`
 * (a file in `<binDir>` - a binary or `escritorio-hook.json` - no longer matches the manifest, or the settings file
 * cannot be parsed). `inactiveReasons` lists what would stop installed hooks from running; `control` says whether
 * the control hook will accept the app as the server of its pipe (it never changes `state`).
 */
export async function status(options: StatusOptions): Promise<StatusResult> {
  assertAbsolutePath('settingsPath', options.settingsPath);
  assertAbsolutePath('binDir', options.binDir);
  assertAbsolutePath('dataDir', options.dataDir);
  return getStatus(options);
}
