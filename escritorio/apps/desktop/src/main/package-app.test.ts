// Packager pieces (task O4-IN-02.1): electron-builder configuration of both flavours, the prepared app folder, the
// runtime node_modules, the output folder rules, the hooks check, the hidden child windows and the NSIS include.
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createManifest } from '@escritorio/hooks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  ASAR_UNPACK,
  createBuilderConfig,
  FLAVORS,
  fusesFor,
  HOOK_FILES,
  NSIS_INCLUDE,
} from '../../electron-builder.config.ts';
import { withWindowsHide } from '../../scripts/lib/hide-child-windows.ts';
import {
  copyTree,
  createAppPackageJson,
  hashTree,
  isForbiddenAppFile,
  isOwnedOutputName,
  isSameOrInside,
  prepareOutputDir,
  REQUIRED_DIST_FILES,
  resolveRuntimeModuleDirs,
  RUNTIME_MODULES,
} from '../../scripts/lib/package-app.ts';
import {
  CTL_EXE,
  OBSERVE_EXE,
  parseStageHooksArgs,
  StageHooksError,
  verifyStagedHooks,
} from '../../scripts/lib/stage-hooks.ts';
import { APP_USER_MODEL_ID, TEST_APP_USER_MODEL_ID } from './app-identity.ts';
import { PACKAGED_HOOKS_DIR_NAME } from './hooks-config/paths.ts';
import { PACKAGED_RENDERER_DIR_NAME } from './paths.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..', '..');

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'esc-pkg-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('electron-builder configuration', () => {
  const input = (flavor: 'release' | 'test') => ({
    flavor,
    appDir: path.join(root, 'app'),
    nodeModulesDir: path.join(root, 'nm'),
    hooksDir: path.join(root, 'hooks'),
    outDir: path.join(root, 'out'),
    electronVersion: '45.0.0',
  });

  it('identities: same ids as the app (AppUserModelID), distinct installers', () => {
    expect(FLAVORS.release.appId).toBe(APP_USER_MODEL_ID);
    expect(FLAVORS.test.appId).toBe(TEST_APP_USER_MODEL_ID);
    expect(FLAVORS.release.productName).toBe('Abajur');
    expect(FLAVORS.test.productName).toBe('Abajur Teste');
    // electron-builder validates the package name (no spaces); it is also the install folder.
    expect(FLAVORS.release.packageName).toBe('Abajur');
    expect(FLAVORS.test.packageName).toBe('Abajur-Teste');
    expect(FLAVORS.release.artifactName).toBe('Abajur-Setup-${version}.${ext}');
    expect(FLAVORS.test.artifactName).toBe('Abajur-Teste-Setup-${version}.${ext}');
  });

  it('fuses of SR-134; the test build differs only in EnableNodeCliInspectArguments', () => {
    expect(fusesFor('release')).toEqual({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      onlyLoadAppFromAsar: true,
      enableEmbeddedAsarIntegrityValidation: true,
      enableCookieEncryption: true,
      grantFileProtocolExtraPrivileges: false,
    });
    expect(fusesFor('test')).toEqual({
      ...fusesFor('release'),
      enableNodeCliInspectArguments: true,
    });
  });

  it.each(['release', 'test'] as const)(
    '%s: per-user NSIS, asar, no publish, no rebuild',
    async (flavor) => {
      const config = createBuilderConfig(input(flavor));
      expect(config.appId).toBe(FLAVORS[flavor].appId);
      expect(config.asar).toBe(true);
      expect(config.asarUnpack).toEqual([...ASAR_UNPACK]);
      expect(config.asarUnpack).toEqual(['**/*.node', '**/node_modules/@anthropic-ai/**']);
      expect(config.disableAsarIntegrity).toBeUndefined();
      expect(config.publish).toBeNull();
      expect(config.electronFuses).toEqual(fusesFor(flavor));
      expect(config.npmRebuild).toBeUndefined();
      expect(typeof config.beforeBuild).toBe('function');
      if (typeof config.beforeBuild === 'function') {
        // `false` = node_modules handled outside electron-builder (no rebuild, no collector).
        expect(await config.beforeBuild({} as never)).toBe(false);
      }
      expect(config.nsis).toMatchObject({
        oneClick: true,
        perMachine: false,
        allowElevation: false,
        runAfterFinish: false,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        deleteAppDataOnUninstall: false,
        include: NSIS_INCLUDE,
      });
      expect(config.win?.target).toEqual([{ target: 'nsis', arch: ['x64'] }]);
      expect(config.extraResources).toEqual([
        { from: path.join(root, 'hooks'), to: PACKAGED_HOOKS_DIR_NAME, filter: [...HOOK_FILES] },
        expect.objectContaining({ to: 'THIRD-PARTY-NOTICES.txt' }),
      ]);
      expect(HOOK_FILES).not.toContain('escritorio-hook.json');
      // The renderer is not an extra resource any more (SEC-030 / SR-135): it is inside the asar.
      expect(JSON.stringify(config.extraResources)).not.toContain(PACKAGED_RENDERER_DIR_NAME);
    },
  );

  it('the icon and the NSIS include exist', () => {
    const config = createBuilderConfig(input('release'));
    expect(existsSync(String(config.win?.icon))).toBe(true);
    expect(existsSync(NSIS_INCLUDE)).toBe(true);
  });
});

describe('prepared app folder', () => {
  it('package.json: main bundle, ESM, no dependencies or scripts', () => {
    const json = createAppPackageJson({
      packageName: 'Abajur',
      productName: 'Abajur',
      version: '0.1.0',
    });
    expect(json).toMatchObject({ main: 'dist/main/index.mjs', type: 'module', version: '0.1.0' });
    for (const key of ['dependencies', 'devDependencies', 'scripts'])
      expect(json).not.toHaveProperty(key);
    expect(REQUIRED_DIST_FILES).toContain('build-info.json');
  });

  it.each([
    ['dist/main/index.mjs', false],
    ['renderer/_next/static/a.js', false],
    ['dist/main/index.mjs.map', true],
    ['sdk.d.ts', true],
    ['x.mts', true],
    ['src/a.ts', true],
    ['a.TSX', true],
  ])('isForbiddenAppFile(%s) = %s', (file, expected) => {
    expect(isForbiddenAppFile(file)).toBe(expected);
  });

  it('runtime modules: only the Windows x64 prebuild of better-sqlite3, no TypeScript of the SDK', () => {
    const keep = (name: string, file: string): boolean =>
      RUNTIME_MODULES.find((spec) => spec.name === name)?.keep(file) ?? false;
    expect(keep('better-sqlite3', 'prebuilds/win32-x64.node')).toBe(true);
    expect(keep('better-sqlite3', 'prebuilds/linux-x64.node')).toBe(false);
    expect(keep('better-sqlite3', 'deps/sqlite3/sqlite3.c')).toBe(false);
    expect(keep('better-sqlite3', 'binding.gyp')).toBe(false);
    expect(keep('better-sqlite3', 'lib/database.js')).toBe(true);
    expect(keep('@anthropic-ai/claude-agent-sdk', 'sdk.mjs')).toBe(true);
    expect(keep('@anthropic-ai/claude-agent-sdk', 'sdk.d.ts')).toBe(false);
    expect(keep('@anthropic-ai/claude-agent-sdk', 'node_modules/.bin/x')).toBe(false);
    expect(keep('@anthropic-ai/claude-agent-sdk-win32-x64', 'claude.exe')).toBe(true);
    expect(RUNTIME_MODULES.map((spec) => spec.name)).toEqual([
      'better-sqlite3',
      '@anthropic-ai/claude-agent-sdk',
      '@anthropic-ai/claude-agent-sdk-win32-x64',
    ]);
  });

  it('runtime modules resolve to real folders of the installed packages', async () => {
    const dirs = await resolveRuntimeModuleDirs(DESKTOP_DIR);
    for (const spec of RUNTIME_MODULES) {
      const dir = dirs.get(spec.name);
      expect(dir, spec.name).toBeDefined();
      const manifest = JSON.parse(readFileSync(path.join(String(dir), 'package.json'), 'utf8')) as {
        name: string;
      };
      expect(manifest.name).toBe(spec.name);
    }
  });

  it('copyTree copies the kept files, skips nested node_modules and refuses a link', async () => {
    const src = path.join(root, 'src');
    await mkdir(path.join(src, 'lib'), { recursive: true });
    await mkdir(path.join(src, 'node_modules', 'dep'), { recursive: true });
    await writeFile(path.join(src, 'lib', 'a.js'), 'a');
    await writeFile(path.join(src, 'lib', 'a.d.ts'), 'd');
    await writeFile(path.join(src, 'node_modules', 'dep', 'x.js'), 'x');
    const copied = await copyTree(
      src,
      path.join(root, 'dest'),
      (file) => !isForbiddenAppFile(file),
    );
    expect(copied).toEqual({ files: 1, bytes: 1 });
    expect(await readdir(path.join(root, 'dest', 'lib'))).toEqual(['a.js']);
    expect(existsSync(path.join(root, 'dest', 'node_modules'))).toBe(false);

    await mkdir(path.join(root, 'elsewhere'));
    await symlink(path.join(root, 'elsewhere'), path.join(src, 'linked'), 'junction');
    await expect(copyTree(src, path.join(root, 'dest2'))).rejects.toThrow(/symbolic link/);
  });

  it('hashTree changes with any byte or name', async () => {
    const dir = path.join(root, 'tree');
    await mkdir(dir);
    await writeFile(path.join(dir, 'a.txt'), 'one');
    const first = await hashTree(dir);
    await writeFile(path.join(dir, 'a.txt'), 'two');
    const second = await hashTree(dir);
    expect(second.sha256).not.toBe(first.sha256);
    expect(second.files).toBe(1);
  });
});

describe('output folder', () => {
  it('names an earlier run wrote', () => {
    for (const name of [
      'app',
      'app-node-modules',
      'win-unpacked',
      'build-info.json',
      'Abajur-Setup-0.1.0.exe',
      'Abajur-Teste-Setup-0.1.0.exe',
      '__uninstaller-nsis-abajur.exe',
    ]) {
      expect(isOwnedOutputName(name), name).toBe(true);
    }
    for (const name of ['notes.txt', 'Other-Setup-1.exe', 'src'])
      expect(isOwnedOutputName(name), name).toBe(false);
  });

  it('prepareOutputDir empties its own output and refuses foreign files', async () => {
    const out = path.join(root, 'out');
    await mkdir(path.join(out, 'win-unpacked'), { recursive: true });
    await writeFile(path.join(out, 'Abajur-Setup-0.1.0.exe'), 'x');
    await prepareOutputDir(out);
    expect(await readdir(out)).toEqual([]);
    await writeFile(path.join(out, 'mine.txt'), 'keep');
    await expect(prepareOutputDir(out)).rejects.toThrow(/did not write: mine.txt/);
    expect(existsSync(path.join(out, 'mine.txt'))).toBe(true);
  });

  it('isSameOrInside', () => {
    expect(isSameOrInside(root, path.join(root, 'a'))).toBe(true);
    expect(isSameOrInside(root, root)).toBe(true);
    expect(isSameOrInside(path.join(root, 'a'), root)).toBe(false);
    expect(isSameOrInside(path.join(root, 'a'), path.join(root, 'ab'))).toBe(false);
  });
});

describe('stage:hooks --dest and the read-only check of a staged folder', () => {
  const PRODUCTION = Buffer.concat([
    Buffer.from('MZ\x90\x00'),
    Buffer.from('\0config-absent\0config-ignored\0'),
  ]);
  const fakeVersion = (): Promise<{ redactVersion: string; rulesSource: string }> =>
    Promise.resolve({ redactVersion: '9.9.9+test', rulesSource: 'core' });

  it('parses --bin-dir and --dest (relative to the cwd), with defaults', () => {
    const defaults = { binDir: path.join(root, 'bin'), destDir: path.join(root, 'staged') };
    expect(parseStageHooksArgs([], defaults, root)).toEqual(defaults);
    expect(parseStageHooksArgs(['--dest', 'x/hooks'], defaults, root)).toEqual({
      binDir: defaults.binDir,
      destDir: path.join(root, 'x', 'hooks'),
    });
    expect(
      parseStageHooksArgs(['--bin-dir', 'b', '--dest', path.join(root, 'd')], defaults, root),
    ).toEqual({
      binDir: path.join(root, 'b'),
      destDir: path.join(root, 'd'),
    });
    expect(() => parseStageHooksArgs(['--destination', 'x'], defaults, root)).toThrow();
  });

  it('verifyStagedHooks accepts exactly the three files and changes nothing', async () => {
    const dir = path.join(root, 'hooks');
    await mkdir(dir);
    await writeFile(path.join(dir, OBSERVE_EXE), PRODUCTION);
    await writeFile(path.join(dir, CTL_EXE), Buffer.concat([PRODUCTION, Buffer.from('ctl')]));
    await createManifest({ binDir: dir, version: '0.1.0' });
    const before = await hashTree(dir);
    const result = await verifyStagedHooks(dir, {
      expectedRedactVersion: '9.9.9+test',
      readHookVersion: fakeVersion,
    });
    expect(result.files.map((file) => file.name)).toEqual([OBSERVE_EXE, CTL_EXE, 'manifest.json']);
    expect((await hashTree(dir)).sha256).toBe(before.sha256);

    await writeFile(path.join(dir, 'escritorio-hook.json'), '{}');
    await expect(
      verifyStagedHooks(dir, { expectedRedactVersion: '9.9.9+test', readHookVersion: fakeVersion }),
    ).rejects.toBeInstanceOf(StageHooksError);
    await rm(path.join(dir, 'escritorio-hook.json'));
    await expect(
      verifyStagedHooks(dir, {
        expectedRedactVersion: '1.0.0+other',
        readHookVersion: fakeVersion,
      }),
    ).rejects.toThrow(/REDACT_VERSION/);
  });
});

describe('hidden child windows', () => {
  it('adds windowsHide: true to every call shape, without overriding an explicit value', () => {
    const cb = (): void => undefined;
    expect(withWindowsHide(['makensis'], 1)).toEqual(['makensis', { windowsHide: true }]);
    expect(withWindowsHide(['a', ['-x']], 2)).toEqual(['a', ['-x'], { windowsHide: true }]);
    expect(withWindowsHide(['a', ['-x'], cb], 2)).toEqual(['a', ['-x'], { windowsHide: true }, cb]);
    expect(withWindowsHide(['a', { cwd: 'c' }], 1)).toEqual(['a', { windowsHide: true, cwd: 'c' }]);
    expect(withWindowsHide(['a', { windowsHide: false }], 1)).toEqual([
      'a',
      { windowsHide: false },
    ]);
    expect(withWindowsHide(['a', null], 1)).toEqual(['a', { windowsHide: true }]);
  });
});

describe('NSIS include (build/installer.nsh)', () => {
  const nsh = readFileSync(NSIS_INCLUDE, 'utf8');
  const testOnly = (text: string): string => {
    // Everything between `!ifdef ESCRITORIO_TEST_BUILD` and its `!else`/`!endif` (one level, as written).
    const blocks = [...text.matchAll(/!ifdef ESCRITORIO_TEST_BUILD([\s\S]*?)!(?:else|endif)/g)];
    return blocks.map((match) => match[1] ?? '').join('\n');
  };

  it('defines the two macros the template calls, only in the uninstaller pass', () => {
    expect(nsh).toMatch(
      /!ifdef BUILD_UNINSTALLER[\s\S]*!macro customUnInit[\s\S]*!macro customUnInstall/,
    );
    expect(nsh).not.toMatch(/!macro customRemoveFiles/);
    expect(nsh).toContain('--escritorio-uninstall-hooks');
  });

  it('the test flavour is chosen at compile time by APP_ID, and reads its roots only from the test variable', () => {
    expect(nsh).toContain(`"\${APP_ID}" S== "${TEST_APP_USER_MODEL_ID}"`);
    expect(nsh).toContain(`"\${APP_ID}" S!= "${APP_USER_MODEL_ID}"`);
    const test = testOnly(nsh);
    expect(test).toContain('ESCRITORIO_TEST_UNINSTALL_DATA_ROOT');
    expect(test).toContain('--escritorio-test-delete-data');
    // The real roots are read in the !else branch only.
    expect(test).not.toMatch(/ReadEnvStr \S+ LOCALAPPDATA\s*\n\s*StrCpy \$escritorioLocalDir/);
    expect(test).not.toContain('$APPDATA');
  });

  it('one deletion function for both flavours, with the database globs and the check afterwards', () => {
    expect(nsh.match(/Function un\.escritorioDeleteData\b/g)).toHaveLength(1);
    for (const pattern of ['escritorio.db.bak-v*', '*.db-wal', '*.db-shm', '*.bak-v*']) {
      expect(nsh).toContain(pattern);
    }
    // Silent release uninstall never deletes data; the data prompt defaults to NO.
    expect(nsh).toMatch(/MB_YESNO\|MB_ICONQUESTION\|MB_DEFBUTTON2 "Apagar também os seus dados/);
    expect(nsh).toMatch(/A silent uninstall never deletes personal data/);
  });

  it('an update keeps hooks and data (--updated or /KEEP_APP_DATA)', () => {
    expect(nsh).toContain('${isUpdated}');
    expect(nsh).toContain('/KEEP_APP_DATA');
    expect(nsh).toMatch(/\$escritorioUpdate == "1"[\s\S]*preservados/);
  });

  it('after --escritorio-uninstall-hooks it waits for the processes of that exact exe before files go', () => {
    const removeHooks =
      /Function un\.escritorioRemoveHooks([\s\S]*?)FunctionEnd/.exec(nsh)?.[1] ?? '';
    const execAt = removeHooks.indexOf('--escritorio-uninstall-hooks');
    const waitAt = removeHooks.indexOf('Call un.escritorioWaitAppExit');
    expect(execAt).toBeGreaterThan(-1);
    expect(waitAt).toBeGreaterThan(execAt);
    const wait = /Function un\.escritorioWaitAppExit([\s\S]*?)FunctionEnd/.exec(nsh)?.[1] ?? '';
    // Exact path (not a prefix of $INSTDIR): the in-place uninstaller also lives there and must not be awaited.
    expect(wait).toContain("$$_.Path -eq '$INSTDIR\\${PRODUCT_FILENAME}.exe'");
    expect(wait).not.toContain('StartsWith');
    expect(wait).toMatch(/\$R8 >= 20/);
  });

  it('installer pass: --escritorio-no-shortcuts turns the template shortcut macros into no-ops (smoke)', () => {
    const installerPass = /!ifndef BUILD_UNINSTALLER([\s\S]*?)!endif/.exec(nsh)?.[1] ?? '';
    expect(installerPass).toMatch(/!macro customFiles_x64[\s\S]*!macroend/);
    expect(installerPass).toContain('${StdUtils.TestParameter} $R9 "escritorio-no-shortcuts"');
    expect(installerPass).toContain('StrCpy $keepShortcuts "true"');
    // Only that macro in the installer pass; nothing else of the template is replaced.
    expect(installerPass.match(/!macro /g)).toHaveLength(1);
    const uninstallerPass = nsh.slice(nsh.indexOf('!ifdef BUILD_UNINSTALLER'));
    expect(uninstallerPass).not.toContain('customFiles_x64');
    expect(nsh).not.toMatch(/!macro (customCheckAppRunning|customUnInstallCheck|customInstall)\b/);
  });
});
