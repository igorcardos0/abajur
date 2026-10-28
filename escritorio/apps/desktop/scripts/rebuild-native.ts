// Native modules for Electron without breaking them for Node (Vitest), and vice versa.
//
//   pnpm --filter @escritorio/desktop rebuild:native   # check every module; build an Electron copy if needed
//   pnpm --filter @escritorio/desktop check:native     # check only (exit 1 if a module does not load in Electron)
//
// Options: --force-build (build the Electron copy even for compatible modules, e.g. to test the toolchain),
//          --from <dir> (where modules are resolved, default apps/desktop), --out <dir> (default apps/desktop/native),
//          --modules a,b (override the list, for experiments only).
//
// Strategy (docs/infra/runbook.md §11.6):
// 1. A Node-API module (e.g. better-sqlite3 >= 13) has ONE binary that loads in Node and in Electron:
//    nothing is rebuilt, node_modules stays as pnpm installed it, and this script only proves it loads in both.
// 2. A module bound to the V8/Node ABI (NODE_MODULE_VERSION) cannot be shared. Instead of recompiling
//    node_modules in place (which would break Vitest on Node), the module is copied to a staging directory,
//    rebuilt there for Electron with @electron/rebuild, and only the resulting `.node` is kept in
//    native/<module>/electron-<abi>-<platform>-<arch>/. The Electron runtime loads it explicitly (better-sqlite3:
//    `nativeBinding` option) using native/manifest.json; Node keeps using node_modules.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { rebuild } from '@electron/rebuild';

import { runDbProbe, type DbProbeMode } from './lib/db-probe.ts';
import { electronAbi, electronExecutable, electronVersion } from './lib/electron.ts';
import { log } from './lib/log.ts';
import { copyMigrations } from './lib/migrations.ts';

interface NativeModuleSpec {
  /** npm package name (as resolved from --from). */
  readonly name: string;
  /** File name of the addon produced by node-gyp (build/Release/<binary>). */
  readonly binary: string;
  /** Source run with `-e` under Node and Electron; env PROBE_PKG = package dir, PROBE_BINDING = addon path. */
  readonly probe: string;
}

const BETTER_SQLITE3_PROBE = `
const Database = require(process.env.PROBE_PKG);
const options = process.env.PROBE_BINDING ? { nativeBinding: process.env.PROBE_BINDING } : {};
const db = new Database(':memory:', options);
const row = db.prepare('select 1 as x').get();
db.close();
if (row.x !== 1) throw new Error('select 1 returned ' + JSON.stringify(row));
`;

/**
 * Explicit list of native modules used by the Electron main process. Add a module here (and to
 * NATIVE_MODULES in tsdown.config.ts) when a package of the app starts depending on it.
 */
const NATIVE_MODULES: readonly NativeModuleSpec[] = [
  { name: 'better-sqlite3', binary: 'better_sqlite3.node', probe: BETTER_SQLITE3_PROBE },
];

/** Probe of a module that is not in the list: loading the package (and the addon, when given) must work. */
const GENERIC_PROBE = `
require(process.env.PROBE_PKG);
if (process.env.PROBE_BINDING) process.dlopen({ exports: {} }, process.env.PROBE_BINDING);
`;

const REPORT_VERSIONS = `
;process.stdout.write('\\n@@' + JSON.stringify({ runtime: process.versions.electron ? 'electron ' + process.versions.electron : 'node ' + process.versions.node, node: process.versions.node, modules: process.versions.modules, napi: process.versions.napi }));
`;

interface ProbeResult {
  readonly ok: boolean;
  readonly runtime: string;
  readonly modules: string;
  readonly error: string;
}

type BinaryKind = 'node-api' | `v8-abi-${string}` | 'unknown';

interface ManifestEntry {
  readonly version: string;
  /** `shared`: the binary in node_modules loads in Node and Electron. `electron-copy`: use `binding`. */
  readonly mode: 'shared' | 'electron-copy';
  /** Relative to the manifest directory (only for electron-copy). */
  readonly binding?: string;
  /** How the Electron copy was produced (only for electron-copy). */
  readonly source?: 'compiled' | 'prebuilt';
}

interface Manifest {
  readonly electron: string;
  readonly abi: string;
  readonly platform: string;
  readonly arch: string;
  readonly generatedAt: string;
  readonly modules: Record<string, ManifestEntry>;
}

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const DB_PACKAGE_DIR = path.resolve(DESKTOP_DIR, '..', '..', 'packages', 'db');

const { values: args } = parseArgs({
  options: {
    check: { type: 'boolean', default: false },
    'force-build': { type: 'boolean', default: false },
    from: { type: 'string', default: DESKTOP_DIR },
    out: { type: 'string', default: path.join(DESKTOP_DIR, 'native') },
    modules: { type: 'string' },
  },
});
const fromDir = path.resolve(args.from);
const outDir = path.resolve(args.out);

function selectedModules(): readonly NativeModuleSpec[] {
  if (args.modules === undefined) return NATIVE_MODULES;
  return args.modules.split(',').map((name) => {
    const known = NATIVE_MODULES.find((spec) => spec.name === name);
    return known ?? { name, binary: `${name.replaceAll('-', '_')}.node`, probe: GENERIC_PROBE };
  });
}

function probe(
  runtime: 'node' | 'electron',
  spec: NativeModuleSpec,
  pkgDir: string,
  binding?: string,
): ProbeResult {
  const executable = runtime === 'node' ? process.execPath : electronExecutable();
  const env: Record<string, string | undefined> = {
    ...process.env,
    PROBE_PKG: pkgDir,
    PROBE_BINDING: binding ?? '',
  };
  if (runtime === 'electron') env.ELECTRON_RUN_AS_NODE = '1';
  else delete env.ELECTRON_RUN_AS_NODE;
  const code = spec.probe + REPORT_VERSIONS;
  const result = spawnSync(executable, ['-e', code], {
    env,
    encoding: 'utf8',
    timeout: 60_000,
    windowsHide: true,
  });
  const stdout = result.stdout;
  const marker = stdout.lastIndexOf('@@');
  const versions =
    marker === -1
      ? { runtime, modules: '?' }
      : (JSON.parse(stdout.slice(marker + 2)) as { runtime: string; modules: string });
  // Keep the informative lines (e.g. "NODE_MODULE_VERSION 137 ... requires NODE_MODULE_VERSION 150").
  const stderr = result.stderr.trim() === '' ? (result.error?.message ?? '') : result.stderr;
  const lines = stderr.split(/\r?\n/).map((line) => line.trim());
  const error = lines
    .filter((line) => /error|NODE_MODULE_VERSION|compiled against/i.test(line))
    .slice(0, 4)
    .join(' | ');
  return { ok: result.status === 0, runtime: versions.runtime, modules: versions.modules, error };
}

async function findAddons(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await findAddons(full)));
    else if (entry.name.endsWith('.node')) found.push(full);
  }
  return found;
}

async function binaryKind(file: string): Promise<BinaryKind> {
  const text = (await readFile(file)).toString('latin1');
  const v8 = /node_register_module_v(\d+)/.exec(text);
  if (v8?.[1] !== undefined) return `v8-abi-${v8[1]}`;
  return text.includes('napi_register_module_v1') ? 'node-api' : 'unknown';
}

/** Top-level entries of a package that are not copied to the staging directory. */
const STAGING_EXCLUDED = new Set(['node_modules', 'build', 'prebuilds']);

/** Directory whose node_modules siblings are the package's own dependencies (pnpm and hoisted layouts). */
function dependencyRoot(pkgDir: string, name: string): string {
  return path.resolve(pkgDir, ...name.split('/').map(() => '..'));
}

async function readManifest(): Promise<Manifest | undefined> {
  const file = path.join(outDir, 'manifest.json');
  if (!existsSync(file)) return undefined;
  return JSON.parse(await readFile(file, 'utf8')) as Manifest;
}

interface ElectronCopy {
  readonly binding: string;
  readonly source: 'compiled' | 'prebuilt';
}

async function buildElectronCopy(
  spec: NativeModuleSpec,
  pkgDir: string,
  version: string,
  abi: string,
): Promise<ElectronCopy> {
  // Short staging path in %TEMP%: MSBuild still fails on paths longer than 260 characters.
  const staging = await mkdtemp(path.join(tmpdir(), 'esc-native-'));
  try {
    const stagedPkg = path.join(staging, 'node_modules', ...spec.name.split('/'));
    await mkdir(path.dirname(stagedPkg), { recursive: true });
    await writeFile(
      path.join(staging, 'package.json'),
      JSON.stringify(
        { name: 'native-staging', private: true, dependencies: { [spec.name]: version } },
        null,
        2,
      ),
    );
    // Copy the sources without previous build output or bundled prebuilds, so the result is built for
    // Electron (a package that ships prebuilds skips compilation when it finds one for the host).
    await cp(pkgDir, stagedPkg, {
      recursive: true,
      dereference: true,
      filter: (source) =>
        !STAGING_EXCLUDED.has(path.relative(pkgDir, source).split(path.sep)[0] ?? ''),
    });
    // Build-time dependencies of the addon (e.g. node-addon-api headers) stay resolvable from the copy.
    process.env.NODE_PATH = dependencyRoot(pkgDir, spec.name);

    const electron = electronVersion();
    log(
      `  building ${spec.name}@${version} for Electron ${electron} (ABI ${abi}, ${process.arch})...`,
    );
    await rebuild({
      buildPath: staging,
      electronVersion: electron,
      arch: process.arch,
      onlyModules: [spec.name],
      force: true,
      buildFromSource: args['force-build'],
      mode: 'sequential',
    });

    const built = path.join(stagedPkg, 'build', 'Release', spec.binary);
    if (!existsSync(built)) throw new Error(`build finished but ${built} does not exist`);
    const compiled = existsSync(path.join(stagedPkg, 'build', 'config.gypi'));
    const relative = path.join(
      spec.name,
      `electron-${abi}-${process.platform}-${process.arch}`,
      spec.binary,
    );
    const target = path.join(outDir, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(built, target);
    return {
      binding: relative.split(path.sep).join('/'),
      source: compiled ? 'compiled' : 'prebuilt',
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function main(): Promise<number> {
  const require = createRequire(path.join(fromDir, 'package.json'));
  const modules: Record<string, ManifestEntry> = { ...(await readManifest())?.modules };
  let failures = 0;

  log(`Native modules (from ${fromDir}, Electron ${electronVersion()})`);
  let processed = 0;
  for (let spec of selectedModules()) {
    let pkgDir: string;
    try {
      pkgDir = await realpath(path.dirname(require.resolve(`${spec.name}/package.json`)));
    } catch {
      log(`- ${spec.name}: not installed here, skipped`);
      continue;
    }
    const pkg = JSON.parse(await readFile(path.join(pkgDir, 'package.json'), 'utf8')) as {
      name: string;
      version: string;
    };
    const { version } = pkg;
    // An aliased install (`alias@npm:better-sqlite3@x`) keeps the probe and binary name of the real package.
    const known = NATIVE_MODULES.find((module) => module.name === pkg.name);
    if (known !== undefined) spec = { ...known, name: spec.name };
    processed++;
    const addons = await Promise.all(
      (await findAddons(pkgDir)).map(
        async (file) => `${path.relative(pkgDir, file)} (${await binaryKind(file)})`,
      ),
    );
    log(`- ${spec.name}@${version}: ${addons.join(', ') || 'no prebuilt addon in the package'}`);

    const onNode = probe('node', spec, pkgDir);
    const onElectron = probe('electron', spec, pkgDir);

    log(
      `  node_modules binary on ${onNode.runtime} (ABI ${onNode.modules}): ${onNode.ok ? 'OK' : `FAIL ${onNode.error}`}`,
    );
    log(
      `  node_modules binary on ${onElectron.runtime} (ABI ${onElectron.modules}): ${onElectron.ok ? 'OK' : `FAIL ${onElectron.error}`}`,
    );

    if (onElectron.ok && !args['force-build']) {
      modules[spec.name] = { version, mode: 'shared' };
      log('  => shared: the same binary serves Node and Electron, nothing to build');
      continue;
    }
    if (args.check) {
      const entry = modules[spec.name];
      const copy = entry?.binding === undefined ? undefined : path.join(outDir, entry.binding);
      const copyOk =
        copy !== undefined && existsSync(copy) && probe('electron', spec, pkgDir, copy).ok;
      log(
        copyOk
          ? `  => Electron copy OK (${copy})`
          : '  => FAIL: run "pnpm --filter @escritorio/desktop rebuild:native"',
      );
      if (!copyOk) failures++;
      continue;
    }

    const copy = await buildElectronCopy(spec, pkgDir, version, electronAbi());
    const copyPath = path.join(outDir, copy.binding);
    const copyOnElectron = probe('electron', spec, pkgDir, copyPath);
    const nodeAfter = probe('node', spec, pkgDir);
    log(
      `  Electron copy (${copy.source}) on ${copyOnElectron.runtime}: ${copyOnElectron.ok ? 'OK' : `FAIL ${copyOnElectron.error}`}`,
    );
    log(
      `  node_modules binary on ${nodeAfter.runtime} after the build: ${nodeAfter.ok ? 'OK (untouched)' : `FAIL ${nodeAfter.error}`}`,
    );
    if (!copyOnElectron.ok) failures++;
    modules[spec.name] = {
      version,
      mode: 'electron-copy',
      binding: copy.binding,
      source: copy.source,
    };
  }

  if (!args.check && processed > 0) {
    const manifest: Manifest = {
      electron: electronVersion(),
      abi: electronAbi(),
      platform: process.platform,
      arch: process.arch,
      generatedAt: new Date().toISOString(),
      modules,
    };
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    log(`Manifest: ${path.join(outDir, 'manifest.json')}`);
  }
  return failures;
}

/**
 * Opens the real database (@escritorio/db + the migrations copied the way the build copies them) inside Electron,
 * in the two ways the app runs code: Electron's Node (utilityProcess/worker) and a real main process. No window.
 */
async function databaseProbes(): Promise<number> {
  const tmp = await mkdtemp(path.join(tmpdir(), 'esc-migrations-'));
  let failures = 0;
  try {
    const migrations = path.join(tmp, 'migrations');
    await copyMigrations(path.join(DB_PACKAGE_DIR, 'src', 'migrations'), migrations);
    log('Database probe (@escritorio/db + copied migrations, inside Electron, no window):');
    for (const mode of [
      'electron-node',
      'electron-main',
    ] as const satisfies readonly DbProbeMode[]) {
      const result = runDbProbe(mode, migrations);
      const report = result.report;
      log(
        result.ok && report !== undefined
          ? `  ${mode}: OK (${report.runtime}, process ${report.processType}, ABI ${report.abi}, SQLite ${report.sqliteVersion}, ` +
              `${String(report.migrations)} migration(s), ${String(report.tables)} tables, ${report.journalMode}, down/up round trip; ` +
              `worker_thread #${String(report.workerThread.threadId)} (process ${report.workerThread.processType}, ABI ${report.workerThread.abi}) ` +
              `opened a file db, migrated to v${String(report.workerThread.version)} and wrote ${String(report.workerThread.writtenRows)} row(s))`
          : `  ${mode}: FAIL ${result.error ?? ''} ${result.stderr}`,
      );
      if (!result.ok) failures++;
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  return failures;
}

let failures = await main();
// Only for the default module list: an experiment with --modules/--from does not say anything about the database.
if (args.modules === undefined && args.from === DESKTOP_DIR) failures += await databaseProbes();
process.exitCode = failures === 0 ? 0 : 1;
