// Pure helpers of the installed smoke's footprint module (scripts/lib/install-footprint.ts, task O4-IN-02).
import { describe, expect, it } from 'vitest';

import { FLAVORS } from '../../electron-builder.config.ts';
import {
  appGuid,
  isInside,
  isOnlyChromiumLeftovers,
  isOnlyInstallerCopy,
  isProductName,
  isSameDir,
  uninstallExe,
} from '../../scripts/lib/install-footprint.ts';

describe('appGuid (electron-builder UUID v5 of the appId)', () => {
  it('matches builder-util-runtime UUID.v5 for both flavours', () => {
    // Computed with app-builder-lib 26.18.0's own builder-util-runtime 9.7.0:
    // UUID.v5(appId, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3')).
    expect(appGuid(FLAVORS.release.appId)).toBe('06cd82bb-984a-5f85-a11c-66dba9bfbf43');
    expect(appGuid(FLAVORS.test.appId)).toBe('c3a77d8c-14b0-548c-b3b2-95e245243aba');
  });

  it('is a lower-case RFC 4122 version 5 UUID', () => {
    expect(appGuid('x')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe('paths', () => {
  const tmp = 'C:\\Users\\u\\AppData\\Local\\Temp\\esc-smoke-inst-release-abc';

  it('isInside is strict, case-insensitive and not fooled by a shared prefix', () => {
    expect(isInside(`${tmp}\\inst\\Abajur.exe`, tmp)).toBe(true);
    expect(isInside(`${tmp.toUpperCase()}\\INST\\ABAJUR.EXE`, tmp)).toBe(true);
    expect(isInside(`${tmp}\\inst\\Abajur.exe`, `${tmp}\\`)).toBe(true);
    expect(isInside(tmp, tmp)).toBe(false);
    expect(isInside(`${tmp}-other\\Abajur.exe`, tmp)).toBe(false);
    expect(isInside('C:\\Users\\u\\AppData\\Local\\Programs\\Abajur\\Abajur.exe', tmp)).toBe(false);
    expect(isInside('', tmp)).toBe(false);
    expect(isInside(`${tmp}\\x`, '')).toBe(false);
  });

  it('isSameDir ignores case and a trailing backslash', () => {
    expect(isSameDir(`${tmp}\\inst`, `${tmp.toLowerCase()}\\INST\\`)).toBe(true);
    expect(isSameDir(`${tmp}\\inst`, `${tmp}\\inst2`)).toBe(false);
    expect(isSameDir('', '')).toBe(false);
  });

  it('uninstallExe takes the quoted executable of an UninstallString', () => {
    expect(uninstallExe('"C:\\x y\\Uninstall Abajur.exe" /currentuser')).toBe(
      'C:\\x y\\Uninstall Abajur.exe',
    );
    expect(uninstallExe('C:\\x\\u.exe')).toBe('C:\\x\\u.exe');
  });
});

describe('names and side folders', () => {
  it('isProductName accepts the bare name and "name version", not other products', () => {
    expect(isProductName('Abajur', 'Abajur')).toBe(true);
    expect(isProductName('Abajur 0.1.0', 'Abajur')).toBe(true);
    expect(isProductName('Abajur Teste', 'Abajur')).toBe(false);
    expect(isProductName('Abajur Teste', 'Abajur Teste')).toBe(true);
    expect(isProductName('Abajurx', 'Abajur')).toBe(false);
  });

  it('only Chromium default-profile leftovers may be removed from %APPDATA%\\<productName>', () => {
    expect(isOnlyChromiumLeftovers(['GPUPersistentCache', 'Local State', 'ShaderCache'])).toBe(
      true,
    );
    expect(isOnlyChromiumLeftovers([])).toBe(true);
    expect(isOnlyChromiumLeftovers(['Local State', 'Preferences'])).toBe(false);
    expect(isOnlyChromiumLeftovers(['Local Storage'])).toBe(false);
  });

  it('only the installer copy may be removed from %LOCALAPPDATA%\\<name>-updater', () => {
    expect(isOnlyInstallerCopy(['installer.exe'])).toBe(true);
    expect(isOnlyInstallerCopy([])).toBe(true);
    expect(isOnlyInstallerCopy(['installer.exe', 'pending'])).toBe(false);
  });
});
