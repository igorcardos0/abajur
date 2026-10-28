// Staging of the hook executables for the packager (O2-IN-05.1): the folder `apps/desktop/release/resources/hooks/`
// that the installer (task O4) copies to `<resources>\hooks`, where the packaged app looks for them
// (`PACKAGED_HOOKS_DIR_NAME` in src/main/hooks-config/paths.ts).
//
// This module never compiles anything. The only program it runs is `escritorio-hook.exe version` (it prints one JSON
// line and touches nothing). It checks that what `pnpm --filter @escritorio/hooks build:native` and
// `node packages/hooks/scripts/make-manifest.mjs <binDir> <version>` left in `<binDir>` is what ships, then copies it:
//   1. both executables and `manifest.json` exist;
//   2. both executables are the PRODUCTION build, not the `test-args` build (see {@link classifyHookExecutable});
//   3. the manifest matches the executables byte for byte (`verifyManifest` of @escritorio/hooks) and does not list
//      `escritorio-hook.json`, which is per machine and written by the installation of the hooks;
//   4. the hook was built with the redaction catalog of the main process (SEC-038, G-RX-13): `escritorio-hook.exe
//      version` reports the same REDACT_VERSION as `@escritorio/core/redact` and `rules_source: core`. A hook from an
//      older catalog would mask the events of the packaged app with rules that let fixed secrets through, and the
//      manifest cannot see it (its hashes match the old executables too);
//   5. the copy in the staging folder passes the same checks again.
// `escritorio-hook.json` is never copied.
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';

import { REDACT_VERSION } from './core-runtime.mjs';
import { MANIFEST_FILE, verifyManifest } from '@escritorio/hooks';

const execFileAsync = promisify(execFile);

export const OBSERVE_EXE = 'escritorio-hook.exe';
export const CTL_EXE = 'escritorio-hook-ctl.exe';
/** Written by the installation of the hooks, per machine: must never be staged. */
export const PER_MACHINE_CONFIG = 'escritorio-hook.json';
export const STAGED_FILES = [OBSERVE_EXE, CTL_EXE, MANIFEST_FILE] as const;

/** The commands that produce the input, in order (printed in every hint). */
export const BUILD_COMMANDS = [
  'pnpm --filter @escritorio/hooks build:native',
  'node packages/hooks/scripts/make-manifest.mjs <binDir> <version>',
  'pnpm --filter @escritorio/desktop stage:hooks',
] as const;

/**
 * Strings that exist in the binary only when the `test-args` feature was compiled in: the argument parser of
 * `hook-common/src/config.rs` (`apply_args`, compiled with `#[cfg(feature = "test-args")]`). A production binary has
 * none of them (SEC-020: it takes no configuration argument and reads only `escritorio-hook.json`).
 */
export const TEST_ARGS_MARKERS = ['--spool-dir', '--key-file', '--pipe', '--allow'] as const;
/**
 * Exit codes that exist only in the production build: `production_gate` returns them when the configuration file is
 * absent or ignored, and `cfg!(feature = "test-args")` makes the compiler drop that branch from the test build.
 */
export const PRODUCTION_MARKERS = ['config-absent', 'config-ignored'] as const;

export type HookExecutableKind = 'production' | 'test-args' | 'unknown' | 'not-an-executable';

export interface HookExecutableClassification {
  readonly kind: HookExecutableKind;
  /** The markers found, for the message. */
  readonly found: readonly string[];
}

/**
 * Tells the production build from the `test-args` build by looking at the bytes (the executable is never run).
 * `production` needs every production marker and no test marker; any test marker => `test-args`; neither => `unknown`
 * (the code changed and this check must be revisited, so it refuses).
 */
export function classifyHookExecutable(bytes: Uint8Array): HookExecutableClassification {
  if (bytes.length < 2 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
    return { kind: 'not-an-executable', found: [] };
  }
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const testMarkers = TEST_ARGS_MARKERS.filter((marker) => buffer.includes(marker));
  if (testMarkers.length > 0) return { kind: 'test-args', found: testMarkers };
  const productionMarkers = PRODUCTION_MARKERS.filter((marker) => buffer.includes(marker));
  if (productionMarkers.length === PRODUCTION_MARKERS.length) {
    return { kind: 'production', found: productionMarkers };
  }
  return { kind: 'unknown', found: productionMarkers };
}

export type StageHooksErrorCode =
  | 'BIN_DIR_MISSING'
  | 'FILES_MISSING'
  | 'NOT_PRODUCTION_BUILD'
  | 'MANIFEST_MISMATCH'
  | 'HOOK_VERSION_UNREADABLE'
  | 'REDACT_VERSION_MISMATCH'
  | 'PER_MACHINE_CONFIG_LISTED'
  | 'DEST_NOT_EMPTY'
  | 'STAGED_COPY_DIFFERS';

export class StageHooksError extends Error {
  readonly code: StageHooksErrorCode;
  /** Lines with the exact commands to run (no secret, no user data). */
  readonly hint: readonly string[];
  constructor(code: StageHooksErrorCode, message: string, hint: readonly string[] = []) {
    super(message);
    this.name = 'StageHooksError';
    this.code = code;
    this.hint = hint;
  }
}

const REBUILD_HINT: readonly string[] = [
  'Build the production executables and the manifest, in this order, then stage:',
  ...BUILD_COMMANDS.map((command) => `  ${command}`),
];

/** What `escritorio-hook.exe version` prints (the fields this module reads). */
export interface HookVersionInfo {
  readonly redactVersion: string;
  readonly rulesSource: string;
}

/** Runs `<exe> version` (hidden window, 10 s) and parses its JSON line. Throws when it does not run or parse. */
export async function runHookVersion(exeFile: string): Promise<HookVersionInfo> {
  const exe = path.resolve(exeFile);
  const { stdout } = await execFileAsync(exe, ['version'], {
    windowsHide: true,
    timeout: 10_000,
    cwd: path.dirname(exe),
    encoding: 'utf8',
  });
  const parsed: unknown = JSON.parse(stdout.trim().split(/\r?\n/).at(-1) ?? '');
  const record = parsed as { redact_version?: unknown; rules_source?: unknown } | null;
  if (typeof record?.redact_version !== 'string' || typeof record.rules_source !== 'string') {
    throw new Error('the output has no redact_version/rules_source');
  }
  return { redactVersion: record.redact_version, rulesSource: record.rules_source };
}

export interface StageHooksOptions {
  /** Folder with `escritorio-hook.exe`, `escritorio-hook-ctl.exe` and `manifest.json` (cargo `target/release`). */
  readonly binDir: string;
  /** Staging folder (`apps/desktop/release/resources/hooks`). It holds only the files this module writes. */
  readonly destDir: string;
  /** REDACT_VERSION the hook must report. Default: the one of `@escritorio/core/redact` (the main process). */
  readonly expectedRedactVersion?: string;
  /** Reads the version of an executable. Default: {@link runHookVersion}. Replaced in tests (fake executables). */
  readonly readHookVersion?: (exe: string) => Promise<HookVersionInfo>;
}

export interface StagedFile {
  readonly name: string;
  readonly bytes: number;
}

export interface StageHooksResult {
  readonly destDir: string;
  /** `version` recorded in the manifest. */
  readonly version: string;
  readonly files: readonly StagedFile[];
  /** REDACT_VERSION of the staged hook (equal to the one of the main process). */
  readonly redactVersion: string;
  readonly kinds: Readonly<Record<string, HookExecutableKind>>;
}

async function exists(file: string): Promise<boolean> {
  try {
    await readFile(file);
    return true;
  } catch {
    return false;
  }
}

/** Throws unless both executables in `dir` are the production build. */
async function assertProduction(dir: string): Promise<Record<string, HookExecutableKind>> {
  const kinds: Record<string, HookExecutableKind> = {};
  for (const name of [OBSERVE_EXE, CTL_EXE]) {
    const classification = classifyHookExecutable(await readFile(path.join(dir, name)));
    kinds[name] = classification.kind;
    if (classification.kind === 'production') continue;
    const why =
      classification.kind === 'test-args'
        ? `it contains the test-only argument parser (${classification.found.join(', ')}): this is the build made with the "test-args" feature (build:native:test, test:native or bench:native)`
        : classification.kind === 'not-an-executable'
          ? 'it is not a Windows executable'
          : 'it has no production marker, so the check cannot vouch for it';
    throw new StageHooksError(
      'NOT_PRODUCTION_BUILD',
      `${name} in ${dir} is not the production build: ${why}.`,
      REBUILD_HINT,
    );
  }
  return kinds;
}

/**
 * SEC-038: throws unless the observe hook in `dir` was built with the catalog the main process uses. The catalog is
 * compiled into the executable (`build.rs` reads packages/core/redact/rules.json), so the only fix is to rebuild it.
 */
async function assertRedactVersion(
  dir: string,
  expected: string,
  read: (exe: string) => Promise<HookVersionInfo>,
  hint: readonly string[],
): Promise<void> {
  let info: HookVersionInfo;
  try {
    info = await read(path.join(dir, OBSERVE_EXE));
  } catch (error) {
    throw new StageHooksError(
      'HOOK_VERSION_UNREADABLE',
      `${OBSERVE_EXE} in ${dir} did not answer "version": ${error instanceof Error ? error.message : String(error)}.`,
      hint,
    );
  }
  if (info.redactVersion !== expected) {
    throw new StageHooksError(
      'REDACT_VERSION_MISMATCH',
      `${OBSERVE_EXE} in ${dir} masks with REDACT_VERSION ${info.redactVersion}, but the main process uses ${expected}: ` +
        'the hook was built from another version of packages/core/redact/rules.json.',
      hint,
    );
  }
  if (info.rulesSource !== 'core') {
    throw new StageHooksError(
      'REDACT_VERSION_MISMATCH',
      `${OBSERVE_EXE} in ${dir} reports rules_source "${info.rulesSource}" (expected "core": the catalog of packages/core/redact).`,
      hint,
    );
  }
}

/** Throws unless the manifest in `dir` matches the files in it and lists no per-machine file. */
async function assertManifest(dir: string, hint: readonly string[]): Promise<string> {
  let listed: string[] = [];
  try {
    const parsed: unknown = JSON.parse(await readFile(path.join(dir, MANIFEST_FILE), 'utf8'));
    const files = (parsed as { files?: Record<string, unknown> }).files;
    listed = files === undefined ? [] : Object.keys(files);
  } catch {
    // verifyManifest reports a missing or invalid manifest with its own reason below.
  }
  if (listed.includes(PER_MACHINE_CONFIG)) {
    throw new StageHooksError(
      'PER_MACHINE_CONFIG_LISTED',
      `${MANIFEST_FILE} lists ${PER_MACHINE_CONFIG}, which is written per machine by the installation of the hooks and must not ship.`,
      [
        `Delete ${PER_MACHINE_CONFIG} from ${dir} (an unpackaged run of the app wrote it) and run make-manifest again.`,
        ...hint,
      ],
    );
  }
  const verification = await verifyManifest({ binDir: dir });
  if (!verification.ok) {
    const detail = verification.mismatches
      .map((mismatch) => `${mismatch.file} (${mismatch.reason})`)
      .join(', ');
    throw new StageHooksError(
      'MANIFEST_MISMATCH',
      `${MANIFEST_FILE} in ${dir} does not match the executables: ${detail}.`,
      hint,
    );
  }
  return verification.manifest?.version ?? '';
}

/** Copies the verified executables and manifest to `destDir`. Nothing is compiled or run. */
export async function stageHooks(options: StageHooksOptions): Promise<StageHooksResult> {
  const { binDir, destDir } = options;
  let entries: string[];
  try {
    entries = await readdir(binDir);
  } catch {
    throw new StageHooksError(
      'BIN_DIR_MISSING',
      `The folder ${binDir} does not exist.`,
      REBUILD_HINT,
    );
  }
  const missing = STAGED_FILES.filter((name) => !entries.includes(name));
  if (missing.length > 0) {
    throw new StageHooksError(
      'FILES_MISSING',
      `${binDir} is missing: ${missing.join(', ')}.`,
      REBUILD_HINT,
    );
  }

  const kinds = await assertProduction(binDir);
  const version = await assertManifest(binDir, REBUILD_HINT);
  const expectedRedact = options.expectedRedactVersion ?? REDACT_VERSION;
  const readHookVersion = options.readHookVersion ?? runHookVersion;
  await assertRedactVersion(binDir, expectedRedact, readHookVersion, REBUILD_HINT);

  // The staging folder is owned by this module: it may hold the files below (from an earlier run) and nothing else.
  let present: string[] = [];
  try {
    present = await readdir(destDir);
  } catch {
    // does not exist yet
  }
  const owned = new Set<string>([...STAGED_FILES, PER_MACHINE_CONFIG]);
  const foreign = present.filter((name) => !owned.has(name));
  if (foreign.length > 0) {
    throw new StageHooksError(
      'DEST_NOT_EMPTY',
      `${destDir} holds files this script did not write: ${foreign.join(', ')}.`,
      [`Delete the folder ${destDir} and run stage:hooks again.`],
    );
  }

  await mkdir(destDir, { recursive: true });
  for (const name of owned) await rm(path.join(destDir, name), { force: true });
  for (const name of STAGED_FILES)
    await copyFile(path.join(binDir, name), path.join(destDir, name));

  // The copy is what ships: check it the way the app will (manifest hashes), and that it is still production.
  try {
    await assertProduction(destDir);
    await assertManifest(destDir, REBUILD_HINT);
    await assertRedactVersion(destDir, expectedRedact, readHookVersion, REBUILD_HINT);
    if (await exists(path.join(destDir, PER_MACHINE_CONFIG))) {
      throw new Error(`${PER_MACHINE_CONFIG} must not be staged`);
    }
  } catch (error) {
    for (const name of owned) await rm(path.join(destDir, name), { force: true });
    throw new StageHooksError(
      'STAGED_COPY_DIFFERS',
      `The staged copy failed verification: ${error instanceof Error ? error.message : String(error)}`,
      REBUILD_HINT,
    );
  }

  const files: StagedFile[] = [];
  for (const name of STAGED_FILES) {
    files.push({ name, bytes: (await readFile(path.join(destDir, name))).length });
  }
  return { destDir, version, redactVersion: expectedRedact, files, kinds };
}

export interface StageHooksPaths {
  readonly binDir: string;
  readonly destDir: string;
}

/**
 * Command line of scripts/stage-hooks.ts: `[--bin-dir <dir>] [--dest <dir>]` (O4-IN-02.1 added `--dest`, so the
 * installer pipeline stages into its own folder). Relative paths resolve against `cwd`; defaults are the cargo
 * `target/release` of the monorepo and `apps/desktop/release/resources/hooks`. Unknown options throw.
 */
export function parseStageHooksArgs(
  argv: readonly string[],
  defaults: StageHooksPaths,
  cwd: string = process.cwd(),
): StageHooksPaths {
  const { values } = parseArgs({
    args: [...argv],
    options: { 'bin-dir': { type: 'string' }, dest: { type: 'string' } },
    strict: true,
    allowPositionals: false,
  });
  return {
    binDir: path.resolve(cwd, values['bin-dir'] ?? defaults.binDir),
    destDir: path.resolve(cwd, values.dest ?? defaults.destDir),
  };
}

export interface VerifyStagedHooksOptions {
  /** REDACT_VERSION the hook must report. Default: the one of `@escritorio/core/redact`. */
  readonly expectedRedactVersion?: string;
  /** Reads the version of an executable. Default: {@link runHookVersion}. */
  readonly readHookVersion?: (exe: string) => Promise<HookVersionInfo>;
}

/**
 * Read-only check of an already staged folder (the packager, O4-IN-02.1): exactly the three {@link STAGED_FILES},
 * both executables the production build, the manifest matching them, no `escritorio-hook.json`, and the REDACT_VERSION
 * of the main process. Nothing is copied or deleted. Throws {@link StageHooksError}.
 */
export async function verifyStagedHooks(
  dir: string,
  options: VerifyStagedHooksOptions = {},
): Promise<Omit<StageHooksResult, 'destDir'>> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    throw new StageHooksError('BIN_DIR_MISSING', `The folder ${dir} does not exist.`, REBUILD_HINT);
  }
  const missing = STAGED_FILES.filter((name) => !entries.includes(name));
  if (missing.length > 0) {
    throw new StageHooksError(
      'FILES_MISSING',
      `${dir} is missing: ${missing.join(', ')}.`,
      REBUILD_HINT,
    );
  }
  const extra = entries.filter((name) => !(STAGED_FILES as readonly string[]).includes(name));
  if (extra.length > 0) {
    throw new StageHooksError(
      'DEST_NOT_EMPTY',
      `${dir} holds files that must not ship: ${extra.join(', ')}.`,
      [`Stage the hooks again into an empty folder (stage:hooks --dest <dir>).`],
    );
  }
  const kinds = await assertProduction(dir);
  const version = await assertManifest(dir, REBUILD_HINT);
  const expectedRedact = options.expectedRedactVersion ?? REDACT_VERSION;
  await assertRedactVersion(
    dir,
    expectedRedact,
    options.readHookVersion ?? runHookVersion,
    REBUILD_HINT,
  );
  const files: StagedFile[] = [];
  for (const name of STAGED_FILES) {
    files.push({ name, bytes: (await readFile(path.join(dir, name))).length });
  }
  return { version, files, redactVersion: expectedRedact, kinds };
}
