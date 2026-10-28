// Pieces of the packager (task O4-IN-02.1, scripts/package.ts) that need no electron-builder: the prepared app folder,
// the runtime node_modules as real folders, the input checks and the fingerprints. Tested in src/main/package-app.test.ts.
//
// Layout prepared under `<out>` (removed after a successful build unless --keep-staging):
//   <out>/app/                 -> resources/app.asar
//     package.json             generated (name, productName, version, main, type: module; no dependencies/scripts)
//     dist/**                  the desktop build (bundles, renderer-csp.json, migrations, build-info.json)
//     renderer/**              copy of the static export (apps/web/out), served by app:// from inside the asar
//   <out>/app-node-modules/node_modules/  -> resources/app.asar/node_modules (FileSet of electron-builder.config.ts;
//                              the `node_modules` segment of the source path is what `asarUnpack` patterns match)
//     better-sqlite3/          package.json, LICENSE, lib/**, prebuilds/win32-x64.node
//     @anthropic-ai/claude-agent-sdk/              the SDK (no .d.ts, no nested node_modules)
//     @anthropic-ai/claude-agent-sdk-win32-x64/    claude.exe of Windows x64 (no other platform)
// pnpm × electron-builder (runbook §11.9): the packages are copied from their real folders in the pnpm store
// (`realpath` of apps/desktop/node_modules/<name>), never through symlinks, and electron-builder's own collector is off.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

/** Files that never enter the app: TypeScript sources and declarations, source maps. */
export function isForbiddenAppFile(relative: string): boolean {
  const lower = relative.toLowerCase();
  return lower.endsWith('.map') || /\.[cm]?tsx?$/.test(lower);
}

export interface RuntimeModuleSpec {
  readonly name: string;
  /** `desktop`: resolved from apps/desktop/node_modules; otherwise a sibling of that module in the pnpm store. */
  readonly from: 'desktop' | { readonly siblingOf: string };
  /** Whether a file (POSIX path relative to the package folder) is shipped. */
  readonly keep: (relative: string) => boolean;
  readonly why: string;
}

const isNested = (relative: string): boolean => relative.split('/').includes('node_modules');

/** What the packaged app loads from node_modules at run time (tsdown keeps them external, runbook §12.1/§12.2). */
export const RUNTIME_MODULES: readonly RuntimeModuleSpec[] = [
  {
    name: 'better-sqlite3',
    from: 'desktop',
    // lib/win32-x64.js requires ../prebuilds/win32-x64.node (Node-API, shared by Node 24 and Electron 45, §11.6).
    // binding.gyp, src/ and deps/ (the SQLite sources) are only for compiling; node-addon-api (its only dependency)
    // is a header-only build dependency.
    keep: (relative) =>
      relative === 'package.json' ||
      relative === 'LICENSE' ||
      (relative.startsWith('lib/') && relative.endsWith('.js')) ||
      relative === 'prebuilds/win32-x64.node',
    why: 'native SQLite driver of @escritorio/db (asarUnpack **/*.node)',
  },
  {
    name: '@anthropic-ai/claude-agent-sdk',
    from: 'desktop',
    // sdk.mjs imports only Node built-ins; its peerDependencies are not imported at run time (runbook §12.2).
    keep: (relative) => !isNested(relative) && !isForbiddenAppFile(relative),
    why: 'Claude Agent SDK of the session host (external to dist/session-host/index.mjs)',
  },
  {
    name: '@anthropic-ai/claude-agent-sdk-win32-x64',
    from: { siblingOf: '@anthropic-ai/claude-agent-sdk' },
    keep: (relative) =>
      ['package.json', 'LICENSE.md', 'README.md', 'claude.exe'].includes(relative),
    why: 'claude.exe resolved by resolveBundledClaudeExecutable (src/session-host/options.ts) from the SDK folder',
  },
];

/** Folder that holds `<name>` in a pnpm store entry: `.../node_modules` (one level more for a scoped name). */
function storeNodeModulesOf(realPackageDir: string, name: string): string {
  return name.startsWith('@')
    ? path.dirname(path.dirname(realPackageDir))
    : path.dirname(realPackageDir);
}

/** Real folder (no symlink) of each runtime module, resolved like the app resolves it. */
export async function resolveRuntimeModuleDirs(
  desktopDir: string,
  specs: readonly RuntimeModuleSpec[] = RUNTIME_MODULES,
): Promise<Map<string, string>> {
  const dirs = new Map<string, string>();
  for (const spec of specs) {
    let candidate: string;
    if (spec.from === 'desktop') {
      candidate = path.join(desktopDir, 'node_modules', ...spec.name.split('/'));
    } else {
      const base = dirs.get(spec.from.siblingOf);
      if (base === undefined) throw new Error(`${spec.name}: resolve ${spec.from.siblingOf} first`);
      candidate = path.join(storeNodeModulesOf(base, spec.from.siblingOf), ...spec.name.split('/'));
    }
    if (!existsSync(path.join(candidate, 'package.json'))) {
      throw new Error(`runtime module ${spec.name} not found at ${candidate} (run the install)`);
    }
    dirs.set(spec.name, await realpath(candidate));
  }
  return dirs;
}

export interface CopiedTree {
  readonly files: number;
  readonly bytes: number;
}

/**
 * Copies the files of `src` accepted by `keep` (POSIX relative path) into `dest`, as real files. Nested `node_modules`
 * folders are never walked (pnpm's links of the package's own dependencies); any other symbolic link or junction is
 * refused (the asar must not depend on the layout of the build machine).
 */
export async function copyTree(
  src: string,
  dest: string,
  keep: (relative: string) => boolean = () => true,
): Promise<CopiedTree> {
  let files = 0;
  let bytes = 0;
  const walk = async (relative: string): Promise<void> => {
    const from = path.join(src, ...relative.split('/').filter(Boolean));
    for (const entry of await readdir(from, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const child = relative === '' ? entry.name : `${relative}/${entry.name}`;
      const info = await lstat(path.join(from, entry.name));
      if (info.isSymbolicLink()) throw new Error(`refusing a symbolic link in ${src}: ${child}`);
      if (info.isDirectory()) {
        await walk(child);
        continue;
      }
      if (!info.isFile() || !keep(child)) continue;
      const target = path.join(dest, ...child.split('/'));
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(path.join(from, entry.name), target);
      files++;
      bytes += info.size;
    }
  };
  await walk('');
  return { files, bytes };
}

export interface AppPackageJsonInput {
  readonly packageName: string;
  readonly productName: string;
  readonly version: string;
}

/** The package.json of `resources/app.asar`. */
export function createAppPackageJson(input: AppPackageJsonInput): Record<string, unknown> {
  return {
    name: input.packageName,
    productName: input.productName,
    version: input.version,
    description: 'Abajur: o escritório dos seus agentes do Claude Code.',
    author: 'Abajur',
    license: 'UNLICENSED',
    private: true,
    type: 'module',
    main: 'dist/main/index.mjs',
  };
}

/** Bundles and files of the desktop build the packaged app needs (runbook §12.1). */
export const REQUIRED_DIST_FILES = [
  'main/index.mjs',
  'main/control-server.mjs',
  'main/ingest-worker.mjs',
  'session-host/index.mjs',
  'preload/index.cjs',
  'renderer-csp.json',
  'migrations/0001_init/up.sql',
  'build-info.json',
] as const;

export function missingFiles(root: string, relatives: readonly string[]): string[] {
  return relatives.filter((relative) => !existsSync(path.join(root, ...relative.split('/'))));
}

/** SHA-256 of a file (hex). */
export async function sha256File(file: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
}

/**
 * Fingerprint of a folder: SHA-256 over the sorted list of `relative path + NUL + sha256 of the content`. Used to
 * prove that the packager left its inputs (dist, renderer, hooks) byte-for-byte as it found them.
 */
export async function hashTree(root: string): Promise<{ sha256: string; files: number }> {
  const entries: string[] = [];
  const walk = async (relative: string): Promise<void> => {
    const dir = path.join(root, ...relative.split('/').filter(Boolean));
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const child = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) await walk(child);
      else if (entry.isFile())
        entries.push(`${child}\0${await sha256File(path.join(dir, entry.name))}`);
    }
  };
  await walk('');
  entries.sort();
  return {
    sha256: createHash('sha256').update(entries.join('\n')).digest('hex'),
    files: entries.length,
  };
}

/** True when `child` is `parent` or inside it (resolved, case-insensitive on Windows). */
export function isSameOrInside(parent: string, child: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Names the packager may find (and replace) in its output folder from an earlier run. */
export const OWNED_OUTPUT_NAMES = new Set([
  'app',
  'app-node-modules',
  'win-unpacked',
  'build-info.json',
  'builder-debug.yml',
  'builder-effective-config.yaml',
]);

/**
 * Installer exes (and blockmaps) of either flavour, and what electron-builder leaves next to them on a failed run: the
 * 7z payload of NSIS (`Abajur-0.1.0-x64.nsis.7z`) and the intermediate uninstaller (`<installer>.__uninstaller.exe`).
 */
export function isOwnedOutputName(name: string): boolean {
  return (
    OWNED_OUTPUT_NAMES.has(name) ||
    /^Abajur(-Teste)?-Setup-[0-9A-Za-z.+-]+\.exe(\.blockmap)?$/.test(name) ||
    /^Abajur(-Teste)?-Setup-[0-9A-Za-z.+-]+\.__uninstaller\.exe$/.test(name) ||
    /^Abajur( Teste|-Teste)?-[0-9A-Za-z.+-]+-x64\.nsis\.7z$/.test(name) ||
    /^__uninstaller-nsis-[^\\/]+\.exe$/.test(name)
  );
}

/**
 * Empties `outDir` when it holds only what an earlier run of the packager wrote (OWNED_OUTPUT_NAMES and the installer
 * exes); refuses anything else, so a wrong `--out` never deletes foreign files.
 */
export async function prepareOutputDir(outDir: string): Promise<void> {
  let entries: string[] = [];
  try {
    entries = await readdir(outDir);
  } catch {
    // does not exist yet
  }
  const foreign = entries.filter((name) => !isOwnedOutputName(name));
  if (foreign.length > 0) {
    throw new Error(`${outDir} holds files the packager did not write: ${foreign.join(', ')}`);
  }
  for (const name of entries) await rm(path.join(outDir, name), { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}
