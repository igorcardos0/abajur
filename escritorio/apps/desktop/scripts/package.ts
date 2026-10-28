// Packager of the Windows installer (task O4-IN-02.1). Builds ONE flavour from already built inputs, which it only
// READS (their fingerprints are compared before and after):
//
//   pnpm --filter @escritorio/desktop package -- --flavor release|test --app-dist <dir> --renderer <dir> \
//        --hooks <dir> --out <dir> [--keep-staging]
//
//   --app-dist  the desktop build (`dist/`, or ESCRITORIO_DESKTOP_DIST_DIR); its build-info.json must say this
//               flavour and `dev: false`, every bundle of runbook §12.1 must exist and pass check-bundles again
//   --renderer  the static export (apps/web/out)
//   --hooks     the staged hooks (stage:hooks --dest): exactly the 3 files, production build, manifest and
//               REDACT_VERSION verified again
//   --out       output folder (created; may only hold what an earlier run wrote): <out>/<installer>.exe,
//               <out>/win-unpacked/, <out>/build-info.json
//
// What it does: prepares <out>/app and <out>/app-node-modules (scripts/lib/package-app.ts), runs electron-builder with
// createBuilderConfig (electron-builder.config.ts), checks build/THIRD-PARTY-NOTICES.txt is current, and writes
// <out>/build-info.json (flavour, identity, version, sizes and SHA-256 of the installer, the exe and app.asar).
// Every child process electron-builder starts (makensis) inherits windowsHide from builder-util; nothing opens a window.
import { readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import builder from 'electron-builder';

import {
  createBuilderConfig,
  FLAVORS,
  fusesFor,
  HOOK_FILES,
  NOTICES_FILE,
} from '../electron-builder.config.ts';
import {
  BUILD_INFO_FILE,
  checkBuildFlavor,
  checkBundles,
  checkReleaseHygiene,
  parseBuildInfo,
} from './lib/bundle-checks.ts';
import { checkExecutableFuses, formatFuseCheck } from './lib/fuse-check.ts';
import { log } from './lib/log.ts';
import {
  copyTree,
  createAppPackageJson,
  hashTree,
  isForbiddenAppFile,
  isSameOrInside,
  missingFiles,
  prepareOutputDir,
  REQUIRED_DIST_FILES,
  resolveRuntimeModuleDirs,
  RUNTIME_MODULES,
  sha256File,
  writeJson,
} from './lib/package-app.ts';
import { verifyStagedHooks } from './lib/stage-hooks.ts';
import { checkNoticesCurrent } from './lib/third-party-notices.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');

function fail(message: string): never {
  console.error(`package failed: ${message}`);
  process.exit(1);
}

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    flavor: { type: 'string' },
    'app-dist': { type: 'string' },
    renderer: { type: 'string' },
    hooks: { type: 'string' },
    out: { type: 'string' },
    'keep-staging': { type: 'boolean', default: false },
  },
  strict: true,
});
const flavor = values.flavor;
if (flavor !== 'release' && flavor !== 'test') fail('--flavor must be release or test');
const required = (name: 'app-dist' | 'renderer' | 'hooks' | 'out'): string => {
  const value = values[name];
  if (value === undefined || value.trim() === '') fail(`--${name} <dir> is required`);
  return path.resolve(value);
};
const appDist = required('app-dist');
const rendererDir = required('renderer');
const hooksDir = required('hooks');
const outDir = required('out');
const identity = FLAVORS[flavor];

for (const [name, dir] of [
  ['--app-dist', appDist],
  ['--renderer', rendererDir],
  ['--hooks', hooksDir],
] as const) {
  if (isSameOrInside(outDir, dir) || isSameOrInside(dir, outDir)) {
    fail(`--out must not overlap ${name} (${dir})`);
  }
}

// ---- 1. Inputs -------------------------------------------------------------------------------------------------
let buildInfo;
try {
  buildInfo = parseBuildInfo(await readFile(path.join(appDist, BUILD_INFO_FILE), 'utf8'));
} catch (error) {
  fail(
    `${path.join(appDist, BUILD_INFO_FILE)}: ${error instanceof Error ? error.message : String(error)} (build the desktop with "pnpm build" or the dist pipeline)`,
  );
}
if (buildInfo.dev) fail('the desktop build is a development build (build:dev): never packaged');
if (buildInfo.flavor !== flavor) {
  fail(
    `the desktop build is the "${buildInfo.flavor}" flavour, not "${flavor}" (ESCRITORIO_TEST_BUILD=1 makes the test flavour)`,
  );
}
const missingDist = missingFiles(appDist, REQUIRED_DIST_FILES);
if (missingDist.length > 0) fail(`missing in ${appDist}: ${missingDist.join(', ')}`);
const bundleProblems = [
  ...checkBundles(appDist).flatMap((report) => report.problems),
  ...checkReleaseHygiene(appDist).problems,
  ...checkBuildFlavor(appDist, flavor).problems,
];
if (bundleProblems.length > 0)
  fail(`the desktop build fails check-bundles:\n  ${bundleProblems.join('\n  ')}`);
if (missingFiles(rendererDir, ['index.html', '404.html']).length > 0) {
  fail(
    `${rendererDir} is not the static export (index.html / 404.html missing): build @escritorio/web`,
  );
}
let hooks;
try {
  hooks = await verifyStagedHooks(hooksDir);
} catch (error) {
  fail(`hooks in ${hooksDir}: ${error instanceof Error ? error.message : String(error)}`);
}
const notices = await checkNoticesCurrent(DESKTOP_DIR);
if (!notices.ok)
  fail(
    `${NOTICES_FILE} is out of date: ${notices.reason}. Run: node scripts/third-party-notices.ts`,
  );

const desktopPackage = JSON.parse(
  await readFile(path.join(DESKTOP_DIR, 'package.json'), 'utf8'),
) as {
  version: string;
};
const electronPackage = JSON.parse(
  await readFile(path.join(DESKTOP_DIR, 'node_modules', 'electron', 'package.json'), 'utf8'),
) as { version: string };
const builderVersion = (
  JSON.parse(
    await readFile(
      path.join(DESKTOP_DIR, 'node_modules', 'electron-builder', 'package.json'),
      'utf8',
    ),
  ) as { version: string }
).version;
const version = desktopPackage.version;

const fingerprintsBefore = {
  appDist: await hashTree(appDist),
  renderer: await hashTree(rendererDir),
  hooks: await hashTree(hooksDir),
};
log(
  `[package] ${identity.productName} ${version} (${flavor}), electron ${electronPackage.version}, electron-builder ${builderVersion}`,
);
log(
  `[package] inputs: dist ${String(fingerprintsBefore.appDist.files)} files, renderer ${String(fingerprintsBefore.renderer.files)} files, hooks ${String(hooks.files.length)} files (REDACT_VERSION ${hooks.redactVersion})`,
);

// ---- 2. Prepared app folder ------------------------------------------------------------------------------------
await prepareOutputDir(outDir);
const appDir = path.join(outDir, 'app');
// The folder is named node_modules on purpose: electron-builder matches `asarUnpack` against the SOURCE path of the
// files of a FileSet, so `**/node_modules/@anthropic-ai/**` only matches when the source path has that segment.
const nodeModulesDir = path.join(outDir, 'app-node-modules', 'node_modules');
await writeJson(
  path.join(appDir, 'package.json'),
  createAppPackageJson({
    packageName: identity.packageName,
    productName: identity.productName,
    version,
  }),
);
const distCopy = await copyTree(
  appDist,
  path.join(appDir, 'dist'),
  (relative) => !isForbiddenAppFile(relative),
);
const rendererCopy = await copyTree(
  rendererDir,
  path.join(appDir, 'renderer'),
  (relative) => !isForbiddenAppFile(relative),
);
log(
  `[package] app/dist ${String(distCopy.files)} files, app/renderer ${String(rendererCopy.files)} files`,
);
const moduleDirs = await resolveRuntimeModuleDirs(DESKTOP_DIR);
const modules: { name: string; version: string; files: number; bytes: number; why: string }[] = [];
for (const spec of RUNTIME_MODULES) {
  const source = moduleDirs.get(spec.name);
  if (source === undefined) fail(`runtime module ${spec.name} was not resolved`);
  const copied = await copyTree(
    source,
    path.join(nodeModulesDir, ...spec.name.split('/')),
    spec.keep,
  );
  const moduleVersion = (
    JSON.parse(await readFile(path.join(source, 'package.json'), 'utf8')) as { version: string }
  ).version;
  modules.push({
    name: spec.name,
    version: moduleVersion,
    files: copied.files,
    bytes: copied.bytes,
    why: spec.why,
  });
  log(
    `[package] node_modules/${spec.name}@${moduleVersion}: ${String(copied.files)} files, ${String(copied.bytes)} bytes`,
  );
}

// ---- 3. electron-builder ---------------------------------------------------------------------------------------
const config = createBuilderConfig({
  flavor,
  appDir,
  nodeModulesDir,
  hooksDir,
  outDir,
  electronVersion: electronPackage.version,
});
await builder.build({
  targets: builder.Platform.WINDOWS.createTarget('nsis', builder.Arch.x64),
  config,
  projectDir: appDir,
  publish: 'never',
});

// ---- 4. Outputs --------------------------------------------------------------------------------------------------
const installerName = identity.artifactName.replace('${version}', version).replace('${ext}', 'exe');
const installer = path.join(outDir, installerName);
const unpacked = path.join(outDir, 'win-unpacked');
const exe = path.join(unpacked, `${identity.productName}.exe`);
const asar = path.join(unpacked, 'resources', 'app.asar');
const missingOut = missingFiles(outDir, [
  installerName,
  `win-unpacked/${identity.productName}.exe`,
  'win-unpacked/resources/app.asar',
  ...HOOK_FILES.map((name) => `win-unpacked/resources/hooks/${name}`),
  'win-unpacked/resources/THIRD-PARTY-NOTICES.txt',
]);
if (missingOut.length > 0) fail(`electron-builder did not produce: ${missingOut.join(', ')}`);

// Fuse gate (O4-IN-02.2, SR-134): the executable electron-builder wrote must carry exactly fusesFor(flavor). Read only.
const fuseCheck = await checkExecutableFuses(exe, flavor);
for (const line of formatFuseCheck(fuseCheck)) log(`[package] fuses: ${line}`);
if (!fuseCheck.ok) {
  fail(`the fuses of ${exe} differ from fusesFor("${flavor}") (see scripts/check-fuses.ts)`);
}

const fingerprintsAfter = {
  appDist: await hashTree(appDist),
  renderer: await hashTree(rendererDir),
  hooks: await hashTree(hooksDir),
};
for (const key of ['appDist', 'renderer', 'hooks'] as const) {
  if (fingerprintsAfter[key].sha256 !== fingerprintsBefore[key].sha256) {
    fail(`the input ${key} changed during packaging (it must only be read)`);
  }
}
if (!values['keep-staging']) {
  await rm(appDir, { recursive: true, force: true });
  await rm(path.dirname(nodeModulesDir), { recursive: true, force: true });
}

const fileInfo = async (
  file: string,
): Promise<{ file: string; bytes: number; sha256: string }> => ({
  file: path.relative(outDir, file).split(path.sep).join('/'),
  bytes: (await stat(file)).size,
  sha256: await sha256File(file),
});
const info = {
  flavor,
  productName: identity.productName,
  appId: identity.appId,
  version,
  electron: electronPackage.version,
  electronBuilder: builderVersion,
  installer: await fileInfo(installer),
  executable: await fileInfo(exe),
  asar: await fileInfo(asar),
  fuses: fusesFor(flavor),
  fusesVerified: fuseCheck.fuses.map((fuse) => `${fuse.name}=${fuse.actual}`),
  hooks: { redactVersion: hooks.redactVersion, manifestVersion: hooks.version, files: hooks.files },
  runtimeModules: modules,
  inputs: {
    appDist: { dir: appDist, ...fingerprintsBefore.appDist, buildInfo },
    renderer: { dir: rendererDir, ...fingerprintsBefore.renderer },
    hooks: { dir: hooksDir, ...fingerprintsBefore.hooks },
  },
  createdAt: new Date().toISOString(),
};
await writeJson(path.join(outDir, BUILD_INFO_FILE), info);
log(
  `[package] ${info.installer.file}: ${String(info.installer.bytes)} bytes, sha256 ${info.installer.sha256}`,
);
log(`[package] ${info.executable.file}: sha256 ${info.executable.sha256}`);
log(`[package] build info: ${path.join(outDir, BUILD_INFO_FILE)}`);
