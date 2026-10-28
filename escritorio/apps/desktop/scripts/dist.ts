// Release pipeline of the Windows installers (task O4-IN-02.1). Run from the repository root:
//
//   pnpm dist            in place: rebuilds apps/web/out and apps/desktop/dist (the stamped `pnpm build`), so ONLY
//                        when the techlead releases the final build
//   pnpm dist:snapshot   the same pipeline in a COPY of the repository (the files git sees), outside the tree; the
//                        artifacts come back to apps/desktop/release/{release,test}/. apps/web/out and apps/desktop/dist
//                        of the working tree are never written.
//       [--copy-dir <dir>]  default %LOCALAPPDATA%\Temp\esc-rel (short path: MSBuild/NSIS dislike long ones)
//       [--keep-copy]       keep the copy afterwards (default: removed)
//
// Steps (in the work root: the repository, or the copy):
//   0. snapshot only: copy `git ls-files -co --exclude-standard`, `git init` the copy (scripts/build-stamp.mjs lists the
//      sources with git), `pnpm install --frozen-lockfile --offline` under the pnpm lock of _regras-paralelo.md §1
//   1. stamped build: build-stamp begin -> turbo run build --concurrency=2 -> build-stamp end (= `pnpm build`)
//   2. hooks: cargo build --release --locked --offline -j 4 --target-dir <own dir> (production, no test-args)
//      -> make-manifest -> stage:hooks --dest apps/desktop/release/build/hooks (refuses REDACT_VERSION drift)
//   3. package the release flavour from apps/desktop/dist
//   4. rebuild the desktop with ESCRITORIO_TEST_BUILD=1 into apps/desktop/release/build/test-dist and package the test
//      flavour (GT-18) from there
//   5. add the provenance to <out>/build-info.json: HEAD and source hash (as scripts/build-stamp.mjs computes them),
//      REDACT_VERSION of @escritorio/core
// Every child process runs with windowsHide; nothing opens a window and no Electron app is started.
import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { REDACT_VERSION } from './lib/core-runtime.mjs';
import { log } from './lib/log.ts';
import { isOwnedOutputName } from './lib/package-app.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const REPO_ROOT = path.resolve(DESKTOP_DIR, '..', '..');
/** Marker written in a snapshot copy: only a folder with it may be emptied by a later run. */
const COPY_MARKER = '.escritorio-dist-snapshot';
/** Folder of the pnpm install lock (regras-paralelo §1). */
const PNPM_LOCK = path.join(
  process.env.LOCALAPPDATA ?? os.tmpdir(),
  'Temp',
  'escritorio-pnpm.lock',
);
/** Variables that select a build flavour or location: removed from every step, set only where meant. */
const FLAVOR_VARIABLES = [
  'ESCRITORIO_TEST_BUILD',
  'ESCRITORIO_DESKTOP_DIST_DIR',
  'ESCRITORIO_DEV_BUILD',
];
const FLAVORS = ['release', 'test'] as const;

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    'in-place': { type: 'boolean', default: false },
    snapshot: { type: 'boolean', default: false },
    'copy-dir': { type: 'string' },
    'keep-copy': { type: 'boolean', default: false },
  },
  strict: true,
});
if (values['in-place'] === values.snapshot) {
  console.error(
    'usage: node apps/desktop/scripts/dist.ts --in-place | --snapshot [--copy-dir <dir>] [--keep-copy]',
  );
  process.exit(2);
}

function fail(message: string): never {
  console.error(`[dist] FAILED: ${message}`);
  process.exit(1);
}

function baseEnv(workRoot: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !FLAVOR_VARIABLES.includes(name)),
  );
  // node_modules/.bin of the work root first (turbo is a .cmd shim there), like `pnpm run` does.
  const bin = path.join(workRoot, 'node_modules', '.bin');
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  env[pathKey] = `${bin}${path.delimiter}${env[pathKey] ?? ''}`;
  return { ...env, NEXT_TELEMETRY_DISABLED: '1', TURBO_TELEMETRY_DISABLED: '1', ...extra };
}

function run(
  label: string,
  command: string,
  args: readonly string[],
  options: SpawnSyncOptions,
): void {
  log(`[dist] ${label}: ${command} ${args.join(' ')}`);
  const started = Date.now();
  const result = spawnSync(command, args, { stdio: 'inherit', windowsHide: true, ...options });
  if (result.error) fail(`${label}: ${result.error.message}`);
  if (result.status !== 0) fail(`${label}: exit code ${String(result.status)}`);
  log(`[dist] ${label}: ok in ${String(Math.round((Date.now() - started) / 1000))} s`);
}

function capture(command: string, args: readonly string[], cwd: string): string {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) fail(`${command} ${args.join(' ')}: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} ${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** `pnpm install --frozen-lockfile --offline` in `cwd`, holding the shared pnpm lock (mkdir is atomic). */
async function lockedInstall(cwd: string): Promise<void> {
  const deadline = Date.now() + 30 * 60 * 1000;
  for (;;) {
    try {
      await mkdir(PNPM_LOCK);
      break;
    } catch {
      if (Date.now() > deadline) fail(`the pnpm lock ${PNPM_LOCK} is busy for 30 min`);
      await sleep(5000);
    }
  }
  try {
    run('pnpm install (copy, offline)', 'pnpm', ['install', '--frozen-lockfile', '--offline'], {
      cwd,
      env: baseEnv(cwd),
    });
  } finally {
    await rm(PNPM_LOCK, { recursive: true, force: true });
  }
}

/** Copies the files git sees (tracked and untracked, not ignored) of `REPO_ROOT` into `copyDir`. */
async function makeSnapshot(copyDir: string): Promise<{ files: number }> {
  if (existsSync(copyDir)) {
    const entries = await readdir(copyDir);
    if (entries.length > 0 && !entries.includes(COPY_MARKER)) {
      fail(
        `${copyDir} exists and is not a snapshot of this pipeline (no ${COPY_MARKER}); choose another --copy-dir`,
      );
    }
    log(`[dist] removing the previous snapshot ${copyDir}`);
    await rm(copyDir, { recursive: true, force: true });
  }
  await mkdir(copyDir, { recursive: true });
  await writeFile(
    path.join(copyDir, COPY_MARKER),
    'Copy made by apps/desktop/scripts/dist.ts --snapshot.\n',
  );
  const listed = capture(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    REPO_ROOT,
  )
    .split('\0')
    .filter((line) => line.length > 0);
  let files = 0;
  for (const relative of [...new Set(listed)].sort()) {
    const from = path.join(REPO_ROOT, relative);
    if (!existsSync(from)) continue; // tracked but deleted in the working tree
    const to = path.join(copyDir, relative);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
    files++;
  }
  // scripts/build-stamp.mjs lists the sources with `git ls-files`: a repository without commits is enough.
  run('git init (copy)', 'git', ['init', '--quiet'], { cwd: copyDir });
  return { files };
}

interface Provenance {
  readonly head: string;
  readonly headDirty: boolean;
  readonly sourcesHash: string;
  readonly sourceFiles: number;
  readonly builtAt: string;
  readonly stableDuringBuild: boolean;
  readonly mode: 'in-place' | 'snapshot';
  /** Snapshot: hash of the working tree's sources when the copy was made (equal to `sourcesHash` = faithful copy). */
  readonly sourcesHashAtCopy?: string;
}

/** `hashSources()` of scripts/build-stamp.mjs for `root` (a child process: the module is plain JavaScript). */
function sourcesHashOf(root: string): string {
  const out = capture(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { hashSources } from './scripts/build-stamp.mjs'; process.stdout.write(hashSources().hash);",
    ],
    root,
  );
  return out.trim();
}

async function pipeline(
  workRoot: string,
  mode: Provenance['mode'],
  sourcesHashAtCopy?: string,
): Promise<void> {
  const desktop = path.join(workRoot, 'apps', 'desktop');
  const releaseDir = path.join(desktop, 'release');
  const buildDir = path.join(releaseDir, 'build');
  const cargoTarget = path.join(buildDir, 'cargo-target');
  const stagedHooks = path.join(buildDir, 'hooks');
  const testDist = path.join(buildDir, 'test-dist');
  const desktopVersion = (
    JSON.parse(await readFile(path.join(desktop, 'package.json'), 'utf8')) as { version: string }
  ).version;

  // 1. Stamped build (= `pnpm build`, with turbo limited to 2 tasks).
  const env = baseEnv(workRoot);
  run('build-stamp begin', process.execPath, ['scripts/build-stamp.mjs', 'begin'], {
    cwd: workRoot,
    env,
  });
  run(
    'turbo run build',
    process.execPath,
    ['scripts/no-telemetry.mjs', 'turbo', 'run', 'build', '--concurrency=2'],
    {
      cwd: workRoot,
      env,
    },
  );
  run('build-stamp end', process.execPath, ['scripts/build-stamp.mjs', 'end'], {
    cwd: workRoot,
    env,
  });

  // 2. Hooks: production executables in an own target dir, manifest, staging (with the REDACT_VERSION check).
  run(
    'cargo build (hooks, production)',
    'cargo',
    [
      'build',
      '--release',
      '--locked',
      '--offline',
      '-j',
      '4',
      '--manifest-path',
      path.join(workRoot, 'packages', 'hooks', 'native', 'Cargo.toml'),
      '--target-dir',
      cargoTarget,
    ],
    { cwd: workRoot, env },
  );
  const binDir = path.join(cargoTarget, 'release');
  run(
    'make-manifest',
    process.execPath,
    ['packages/hooks/scripts/make-manifest.mjs', binDir, desktopVersion],
    {
      cwd: workRoot,
      env,
    },
  );
  await rm(stagedHooks, { recursive: true, force: true });
  run(
    'stage:hooks',
    process.execPath,
    ['scripts/stage-hooks.ts', '--bin-dir', binDir, '--dest', stagedHooks],
    {
      cwd: desktop,
      env,
    },
  );

  // 3. Release flavour.
  run(
    'package release',
    process.execPath,
    [
      'scripts/package.ts',
      '--flavor',
      'release',
      '--app-dist',
      path.join(desktop, 'dist'),
      '--renderer',
      path.join(workRoot, 'apps', 'web', 'out'),
      '--hooks',
      stagedHooks,
      '--out',
      path.join(releaseDir, 'release'),
    ],
    { cwd: desktop, env },
  );

  // 4. Test flavour (GT-18): its own desktop build, never over dist/.
  run('desktop build (test flavour)', 'pnpm', ['run', 'build'], {
    cwd: desktop,
    env: baseEnv(workRoot, {
      ESCRITORIO_TEST_BUILD: '1',
      ESCRITORIO_DESKTOP_DIST_DIR: path.relative(desktop, testDist),
    }),
  });
  run(
    'package test',
    process.execPath,
    [
      'scripts/package.ts',
      '--flavor',
      'test',
      '--app-dist',
      testDist,
      '--renderer',
      path.join(workRoot, 'apps', 'web', 'out'),
      '--hooks',
      stagedHooks,
      '--out',
      path.join(releaseDir, 'test'),
    ],
    { cwd: desktop, env },
  );

  // 5. Provenance.
  const stamp = JSON.parse(readFileSync(path.join(workRoot, '.build-stamp.json'), 'utf8')) as {
    builtAt: string;
    sourcesHash: string;
    sourceFiles: number;
    stableDuringBuild: boolean;
  };
  const head = capture('git', ['rev-parse', 'HEAD'], REPO_ROOT).trim();
  const status = capture('git', ['status', '--porcelain', '--', '.'], REPO_ROOT).trim();
  const provenance: Provenance = {
    head,
    headDirty: status.length > 0,
    sourcesHash: stamp.sourcesHash,
    sourceFiles: stamp.sourceFiles,
    builtAt: stamp.builtAt,
    stableDuringBuild: stamp.stableDuringBuild,
    mode,
    ...(sourcesHashAtCopy === undefined ? {} : { sourcesHashAtCopy }),
  };
  if (sourcesHashAtCopy !== undefined && sourcesHashAtCopy !== stamp.sourcesHash) {
    log(
      '[dist] WARNING: the sources of the copy differ from the working tree at copy time (see build-info.json)',
    );
  }
  for (const flavor of FLAVORS) {
    const file = path.join(releaseDir, flavor, 'build-info.json');
    const info = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    await writeFile(
      file,
      `${JSON.stringify({ ...info, source: provenance, redactVersion: REDACT_VERSION }, null, 2)}\n`,
    );
  }
}

/** Copies `<copy>/apps/desktop/release/<flavor>` over `apps/desktop/release/<flavor>` of the working tree. */
async function bringBack(copyRoot: string): Promise<void> {
  for (const flavor of FLAVORS) {
    const from = path.join(copyRoot, 'apps', 'desktop', 'release', flavor);
    const to = path.join(DESKTOP_DIR, 'release', flavor);
    let entries: string[] = [];
    try {
      entries = await readdir(to);
    } catch {
      // first run
    }
    const foreign = entries.filter((name) => !isOwnedOutputName(name));
    if (foreign.length > 0)
      fail(`${to} holds files the pipeline did not write: ${foreign.join(', ')}`);
    await rm(to, { recursive: true, force: true });
    await copyTreePlain(from, to);
    log(`[dist] artifacts of ${flavor} -> ${to}`);
  }
}

async function copyTreePlain(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) await copyTreePlain(source, target);
    else if (entry.isFile()) await copyFile(source, target);
  }
}

const started = Date.now();
if (values['in-place']) {
  log('[dist] IN PLACE: apps/web/out and apps/desktop/dist will be rebuilt (final build).');
  await pipeline(REPO_ROOT, 'in-place');
} else {
  const copyDir = path.resolve(
    values['copy-dir'] ?? path.join(process.env.LOCALAPPDATA ?? os.tmpdir(), 'Temp', 'esc-rel'),
  );
  if (
    copyDir === REPO_ROOT ||
    copyDir.startsWith(`${REPO_ROOT}${path.sep}`) ||
    REPO_ROOT.startsWith(`${copyDir}${path.sep}`)
  ) {
    fail(`--copy-dir must be outside the repository (${copyDir})`);
  }
  log(`[dist] SNAPSHOT in ${copyDir} (the working tree's out/ and dist/ are not touched)`);
  const atCopy = sourcesHashOf(REPO_ROOT);
  const { files } = await makeSnapshot(copyDir);
  log(`[dist] snapshot: ${String(files)} files copied (sources hash ${atCopy})`);
  await lockedInstall(copyDir);
  await pipeline(copyDir, 'snapshot', atCopy);
  await bringBack(copyDir);
  if (values['keep-copy']) log(`[dist] copy kept at ${copyDir}`);
  else {
    await rm(copyDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 });
    log(`[dist] copy removed (${copyDir})`);
  }
}
log(`[dist] done in ${String(Math.round((Date.now() - started) / 1000))} s`);
