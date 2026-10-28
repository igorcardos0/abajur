// electron-builder configuration of the Windows installer (task O4-IN-02.1). Two flavours, one function:
//   release  "Abajur",       appId app.escritorio.desktop       -> Abajur-Setup-<version>.exe
//   test     "Abajur Teste", appId app.escritorio.desktop.test  -> Abajur-Teste-Setup-<version>.exe (GT-18)
// Identical except the product identity and the fuse EnableNodeCliInspectArguments (ON only in the test build, so
// Playwright's `_electron.launch` can attach; src/main/debug-switches.ts lets exactly its two switches through there).
//
// It is NOT a file for the electron-builder CLI: scripts/package.ts prepares the app folder and calls the programmatic
// `build()` with `createBuilderConfig(...)`. Decisions (runbook §11.9, §12.2, §12.9, §12.11; SR-134, SEC-030/SR-135):
//   - NSIS one-click, PER USER: `%LOCALAPPDATA%\Programs\<productName>` (never Program Files), no elevation, `/S` and
//     `/D=<dir>` work, nothing runs after a (silent) install, desktop + Start menu shortcuts, the uninstaller keeps the
//     app data unless the user says otherwise (build/installer.nsh). The hooks folder `<resources>\hooks` stays
//     writable for the hooks installation (runbook §12.11 option a).
//   - asar with embedded integrity (electron-builder writes the header hash into the exe resource INTEGRITY/ELECTRONASAR,
//     app-builder-lib out/electron/electronWin.js `addWinAsarIntegrity`, called from ElectronFramework
//     `beforeCopyExtraFiles` unless `disableAsarIntegrity`) and the renderer INSIDE the asar (`renderer/`).
//   - Native code out of the asar: `**/*.node` (better-sqlite3) and the Agent SDK with `claude.exe`.
//   - No rebuild and no node_modules collection by electron-builder: `beforeBuild` resolves to `false`, which
//     app-builder-lib (out/packager.js `installAppDependencies`) reads as "node_modules handled externally": it skips
//     both the rebuild and its own collector (pnpm `list` / traversal). `npmRebuild: false` alone would skip only the
//     rebuild: it returns before `beforeBuild`, so the collector would still run against the pnpm workspace and could
//     copy `@escritorio/*` TypeScript sources into the asar. better-sqlite3 13 is Node-API (runbook §11.6), so nothing
//     needs a rebuild. The runtime node_modules (real folders, no pnpm symlinks) are prepared by scripts/package.ts
//     and added with a FileSet (`to: node_modules`).
//   - publish: null (no update feed), no code signing (assumption of the user); the exe still gets icon and metadata.
import path from 'node:path';

import type { Configuration } from 'electron-builder';

export type InstallerFlavor = 'release' | 'test';

export interface FlavorIdentity {
  readonly productName: string;
  /** AppUserModelID of the shortcuts = APP_USER_MODEL_ID / TEST_APP_USER_MODEL_ID of src/main/app-identity.ts. */
  readonly appId: string;
  /**
   * `name` of the packaged package.json: a valid package name (electron-builder refuses spaces). The one-click
   * per-user installer uses it as the folder: `%LOCALAPPDATA%\Programs\<name>`.
   */
  readonly packageName: string;
  /** Installer file name (`${version}` and `${ext}` are expanded by electron-builder). */
  readonly artifactName: string;
}

export const FLAVORS: Readonly<Record<InstallerFlavor, FlavorIdentity>> = {
  release: {
    productName: 'Abajur',
    appId: 'app.escritorio.desktop',
    packageName: 'Abajur',
    artifactName: 'Abajur-Setup-${version}.${ext}',
  },
  test: {
    productName: 'Abajur Teste',
    appId: 'app.escritorio.desktop.test',
    packageName: 'Abajur-Teste',
    artifactName: 'Abajur-Teste-Setup-${version}.${ext}',
  },
};

/** Fuses of SR-134 (runbook §11.9). The test build differs ONLY in EnableNodeCliInspectArguments (GT-18). */
export function fusesFor(flavor: InstallerFlavor): NonNullable<Configuration['electronFuses']> {
  return {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: flavor === 'test',
    onlyLoadAppFromAsar: true,
    enableEmbeddedAsarIntegrityValidation: true,
    enableCookieEncryption: true,
    grantFileProtocolExtraPrivileges: false,
  };
}

/** Patterns kept out of the asar (runbook §12.9): native addons, and the Agent SDK with claude.exe (§12.2). */
export const ASAR_UNPACK = ['**/*.node', '**/node_modules/@anthropic-ai/**'] as const;

/** Files of the staged hooks folder that ship in `resources\hooks` (never escritorio-hook.json, runbook §12.8). */
export const HOOK_FILES = [
  'escritorio-hook.exe',
  'escritorio-hook-ctl.exe',
  'manifest.json',
] as const;

export const BUILD_RESOURCES_DIR = path.join(import.meta.dirname, 'build');
export const APP_ICON = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  'packages',
  'brand-assets',
  'app-icon',
  'app.ico',
);
export const NOTICES_FILE = path.join(BUILD_RESOURCES_DIR, 'THIRD-PARTY-NOTICES.txt');
export const NSIS_INCLUDE = path.join(BUILD_RESOURCES_DIR, 'installer.nsh');

export interface BuilderConfigInput {
  readonly flavor: InstallerFlavor;
  /** Prepared app folder (package.json, dist/, renderer/); becomes `resources\app.asar`. */
  readonly appDir: string;
  /**
   * Prepared runtime node_modules (real folders), copied into the asar as `node_modules/`. Its own name must be
   * `node_modules`: electron-builder matches `asarUnpack` against the source path of FileSet files.
   */
  readonly nodeModulesDir: string;
  /** Staged hooks folder (the three HOOK_FILES). */
  readonly hooksDir: string;
  /** Output folder of electron-builder (installer + win-unpacked/). */
  readonly outDir: string;
  /** Electron version of the catalog (45.0.0): the app's package.json does not declare electron. */
  readonly electronVersion: string;
}

export function createBuilderConfig(input: BuilderConfigInput): Configuration {
  const identity = FLAVORS[input.flavor];
  return {
    appId: identity.appId,
    productName: identity.productName,
    executableName: identity.productName,
    copyright: 'Copyright © 2026 Abajur',
    electronVersion: input.electronVersion,
    // `app` is not set: scripts/package.ts passes the prepared app folder as `projectDir` (one package.json layout).
    directories: {
      output: input.outDir,
      buildResources: BUILD_RESOURCES_DIR,
    },
    files: ['**/*', { from: input.nodeModulesDir, to: 'node_modules', filter: ['**/*'] }],
    asar: true,
    asarUnpack: [...ASAR_UNPACK],
    extraResources: [
      { from: input.hooksDir, to: 'hooks', filter: [...HOOK_FILES] },
      { from: NOTICES_FILE, to: 'THIRD-PARTY-NOTICES.txt' },
    ],
    // See the header: `false` = node_modules handled by scripts/package.ts (no rebuild, no collector).
    beforeBuild: () => Promise.resolve(false),
    nodeGypRebuild: false,
    buildDependenciesFromSource: false,
    includePdb: false,
    // The app is in Portuguese; Chromium falls back to en-US. The other .pak locales are not shipped.
    electronLanguages: ['pt-BR', 'en-US'],
    electronFuses: fusesFor(input.flavor),
    publish: null,
    forceCodeSigning: false,
    win: {
      target: [{ target: 'nsis', arch: ['x64'] }],
      icon: APP_ICON,
      // No signing (no certificate is configured), but the exe still gets the icon and the version metadata.
      signAndEditExecutable: true,
      verifyUpdateCodeSignature: false,
      requestedExecutionLevel: 'asInvoker',
    },
    nsis: {
      oneClick: true,
      perMachine: false,
      allowElevation: false,
      packElevateHelper: false,
      runAfterFinish: false,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: identity.productName,
      uninstallDisplayName: identity.productName,
      deleteAppDataOnUninstall: false,
      installerIcon: APP_ICON,
      uninstallerIcon: APP_ICON,
      include: NSIS_INCLUDE,
      artifactName: identity.artifactName,
      installerLanguages: ['pt_BR'],
      language: '1046',
      multiLanguageInstaller: false,
      differentialPackage: false,
      warningsAsErrors: true,
      unicode: true,
    },
  };
}
