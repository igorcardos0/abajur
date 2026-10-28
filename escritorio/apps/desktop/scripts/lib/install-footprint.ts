// What an installed Abajur leaves on the user's session OUTSIDE its own folder, and the guards of the installed smoke
// (task O4-IN-02). Incident of 2026-10-28: the smoke's silent install left a REAL desktop shortcut for a few seconds,
// the user opened it, and the smoke's cleanup killed every `Abajur.exe` by image name, closing the user's app.
//
// What the per-user one-click NSIS of electron-builder 26.18.0 touches outside $INSTDIR (templates/nsis, read):
//   - shortcuts `$DESKTOP\<shortcutName>.lnk` and `$SMPROGRAMS\<shortcutName>.lnk` (shell folders: the environment of
//     the installer cannot redirect them). The smoke installs with `--no-desktop-shortcut --escritorio-no-shortcuts`
//     (build/installer.nsh) and uninstalls with `--keep-shortcuts`, so it neither creates nor deletes any shortcut;
//   - `HKCU\Software\<guid>` and `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\<guid>`, <guid> = UUID v5
//     of the appId (NsisTarget.js). A key that exists BEFORE the smoke belongs to a real install, and installing the
//     same appId runs THAT uninstaller (installUtil.nsh `uninstallOldVersion`), so the smoke refuses the flavour;
//   - `%LOCALAPPDATA%\<name>-updater\installer.exe`: the installer copies itself there (include/installer.nsh,
//     APP_INSTALLER_STORE_FILE; $LOCALAPPDATA is the shell folder, not the environment variable);
//   - the uninstaller starts `<exe> --escritorio-uninstall-hooks`, which runs before the app sets its userData, so
//     Chromium creates its default profile `%APPDATA%\<productName>` (Local State and GPU caches only).
// The two side folders are removed at the end only when the smoke created them and they hold only those files.
// Processes: NSIS itself matches the running app by PATH under $INSTDIR when PowerShell is available
// (include/allowOnlyOneInstallerInstance.nsh); the smoke kills only what runs from INSIDE its own folder.
//
// Everything here is read-only except the remove/kill helpers, which act only on what points INSIDE the given folder.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

export interface ShortcutInfo {
  readonly file: string;
  readonly target: string;
}
export interface UninstallEntry {
  readonly key: string;
  readonly name: string;
  readonly location: string;
  readonly uninstall: string;
}
export interface ProcessEntry {
  readonly pid: number;
  readonly name: string;
  readonly path: string;
}
/** The two registry keys electron-builder's per-user NSIS writes for one appId. */
export interface RegistryFootprint {
  readonly installKey: boolean;
  readonly installLocation: string;
  readonly uninstallKey: boolean;
  readonly displayName: string;
  readonly uninstallString: string;
}
/** Shell folders as NSIS resolves them (SHGetFolderPath), never from the environment. */
export interface ShellFolders {
  readonly desktop: string;
  readonly commonDesktop: string;
  readonly programs: string;
  readonly commonPrograms: string;
  readonly localAppData: string;
  readonly appData: string;
}

/** Namespace of app-builder-lib 26.18.0 (out/targets/nsis/NsisTarget.js, ELECTRON_BUILDER_NS_UUID). */
const ELECTRON_BUILDER_NS_UUID = '50e065bc-3134-11e6-9bab-38c9862bdaf3';

/**
 * The GUID electron-builder derives from the appId when `nsis.guid` is not set: UUID v5 (SHA-1 of the namespace bytes
 * and the UTF-8 name, version 5, RFC 4122 variant), lower case, as builder-util-runtime `UUID.v5` formats it.
 */
export function appGuid(appId: string): string {
  const namespace = Buffer.from(ELECTRON_BUILDER_NS_UUID.replace(/-/g, ''), 'hex');
  const bytes = createHash('sha1').update(namespace).update(appId, 'utf8').digest().subarray(0, 16);
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x50, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Case-insensitive "file is strictly inside dir" (Windows paths, both normalized). */
export function isInside(file: string, dir: string): boolean {
  if (file === '' || dir === '') return false;
  const f = path.win32.normalize(file).toLowerCase();
  const d = path.win32.normalize(dir).replace(/\\+$/, '').toLowerCase();
  return f.startsWith(`${d}\\`);
}

/** Same folder, case-insensitive, ignoring a trailing backslash. */
export function isSameDir(a: string, b: string): boolean {
  if (a === '' || b === '') return false;
  const norm = (p: string): string => path.win32.normalize(p).replace(/\\+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

/** Display names the per-user NSIS of electron-builder writes for `productName` (`Abajur`, `Abajur 0.1.0`). */
export function isProductName(displayName: string, productName: string): boolean {
  if (displayName === productName) return true;
  return (
    displayName.startsWith(`${productName} `) &&
    /^\d/.test(displayName.slice(productName.length + 1))
  );
}

/** The executable of an UninstallString (`"C:\x\Uninstall Abajur.exe" /currentuser`), or the string itself. */
export function uninstallExe(uninstallString: string): string {
  return /^"([^"]+)"/.exec(uninstallString)?.[1] ?? uninstallString;
}

/**
 * Files Chromium creates in its default profile when the app runs `--escritorio-uninstall-hooks` (it exits before
 * `app.setPath('userData')`). A folder holding only these is the smoke's leftover and may be removed.
 */
export const CHROMIUM_DEFAULT_PROFILE_ENTRIES: ReadonlySet<string> = new Set([
  'Local State',
  'GPUPersistentCache',
  'ShaderCache',
  'GrShaderCache',
  'GraphiteDawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'DawnCache',
  'Crashpad',
]);

/** Whether a folder listing is only Chromium's default-profile leftovers (an empty folder counts). */
export function isOnlyChromiumLeftovers(entries: readonly string[]): boolean {
  return entries.every((name) => CHROMIUM_DEFAULT_PROFILE_ENTRIES.has(name));
}

/** Whether an updater cache listing is only the installer copy (`installer.exe`; an empty folder counts). */
export function isOnlyInstallerCopy(entries: readonly string[]): boolean {
  return entries.every((name) => name.toLowerCase() === 'installer.exe');
}

/** PowerShell single-quoted literal. */
function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function powershellJson(script: string): unknown[] {
  const encoded = Buffer.from(
    `$ErrorActionPreference='SilentlyContinue'; ${script}`,
    'utf16le',
  ).toString('base64');
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true, encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 },
  );
  if (r.status !== 0 || typeof r.stdout !== 'string') {
    throw new Error(`powershell failed (${String(r.status)}): ${r.stderr.slice(0, 300)}`);
  }
  const text = r.stdout.trim();
  if (text === '') return [];
  const parsed: unknown = JSON.parse(text);
  return Array.isArray(parsed) ? (parsed as unknown[]) : [parsed];
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function shellFolders(): ShellFolders {
  const [row] = powershellJson(
    "ConvertTo-Json -Compress -InputObject ([pscustomobject]@{ desktop = [Environment]::GetFolderPath('Desktop'); commonDesktop = [Environment]::GetFolderPath('CommonDesktopDirectory'); programs = [Environment]::GetFolderPath('Programs'); commonPrograms = [Environment]::GetFolderPath('CommonPrograms'); localAppData = [Environment]::GetFolderPath('LocalApplicationData'); appData = [Environment]::GetFolderPath('ApplicationData') })",
  ) as Record<string, unknown>[];
  const folders: ShellFolders = {
    desktop: str(row?.desktop),
    commonDesktop: str(row?.commonDesktop),
    programs: str(row?.programs),
    commonPrograms: str(row?.commonPrograms),
    localAppData: str(row?.localAppData),
    appData: str(row?.appData),
  };
  if (folders.desktop === '' || folders.programs === '' || folders.localAppData === '') {
    throw new Error('could not read the shell folders');
  }
  return folders;
}

/**
 * Every `Abajur*.lnk` (both flavours) on the Desktops (top level, where NSIS writes) and anywhere under the Start menu
 * programs, with its target.
 */
export function abajurShortcuts(folders: ShellFolders): ShortcutInfo[] {
  const flat = [folders.desktop, folders.commonDesktop].filter((d) => d !== '').map(psQuote);
  const deep = [folders.programs, folders.commonPrograms].filter((d) => d !== '').map(psQuote);
  const rows = powershellJson(
    [
      '$sh = New-Object -ComObject WScript.Shell',
      `$files = @(foreach ($r in @(${flat.join(',')})) { Get-ChildItem -LiteralPath $r -Filter 'Abajur*.lnk' -File -Force }) + @(foreach ($r in @(${deep.join(',')})) { Get-ChildItem -LiteralPath $r -Filter 'Abajur*.lnk' -File -Force -Recurse })`,
      '$out = @($files | ForEach-Object { [pscustomobject]@{ file = $_.FullName; target = [string]$sh.CreateShortcut($_.FullName).TargetPath } })',
      'ConvertTo-Json -InputObject $out -Compress -Depth 3',
    ].join('; '),
  ) as Record<string, unknown>[];
  return rows.flatMap((r) =>
    typeof r.file === 'string' ? [{ file: r.file, target: str(r.target) }] : [],
  );
}

/** The two HKCU keys of `guid` (read only). */
export function registryOf(guid: string): RegistryFootprint {
  const install = `HKCU:\\Software\\${guid}`;
  const uninstall = `HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${guid}`;
  const [row] = powershellJson(
    [
      `$a = Get-ItemProperty -LiteralPath ${psQuote(install)}`,
      `$b = Get-ItemProperty -LiteralPath ${psQuote(uninstall)}`,
      `ConvertTo-Json -Compress -InputObject ([pscustomobject]@{ installKey = [bool](Test-Path -LiteralPath ${psQuote(install)}); installLocation = [string]$a.InstallLocation; uninstallKey = [bool](Test-Path -LiteralPath ${psQuote(uninstall)}); displayName = [string]$b.DisplayName; uninstallString = [string]$b.UninstallString })`,
    ].join('; '),
  ) as Record<string, unknown>[];
  return {
    installKey: row?.installKey === true,
    installLocation: str(row?.installLocation),
    uninstallKey: row?.uninstallKey === true,
    displayName: str(row?.displayName),
    uninstallString: str(row?.uninstallString),
  };
}

/** HKCU Add/Remove Programs entries whose DisplayName is `productName` (read only). */
export function uninstallEntriesOf(productName: string): UninstallEntry[] {
  const rows = powershellJson(
    [
      "$out = @(Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall' | ForEach-Object { $p = Get-ItemProperty -LiteralPath $_.PSPath; [pscustomobject]@{ key = $_.PSChildName; name = [string]$p.DisplayName; location = [string]$p.InstallLocation; uninstall = [string]$p.UninstallString } })",
      'ConvertTo-Json -InputObject $out -Compress -Depth 3',
    ].join('; '),
  ) as Record<string, unknown>[];
  return rows
    .filter((r) => typeof r.key === 'string' && typeof r.name === 'string')
    .map((r) => ({
      key: str(r.key),
      name: str(r.name),
      location: str(r.location),
      uninstall: str(r.uninstall),
    }))
    .filter((r) => isProductName(r.name, productName));
}

function processRows(filter: string): ProcessEntry[] {
  const rows = powershellJson(
    `$out = @(Get-CimInstance Win32_Process ${filter} | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId; name = [string]$_.Name; path = [string]$_.ExecutablePath } }); ConvertTo-Json -InputObject $out -Compress -Depth 3`,
  ) as Record<string, unknown>[];
  return rows.flatMap((r) =>
    typeof r.pid === 'number' ? [{ pid: r.pid, name: str(r.name), path: str(r.path) }] : [],
  );
}

/** Running processes whose image name is `exeName`, with their executable path. */
export function processesNamed(exeName: string): ProcessEntry[] {
  return processRows(`-Filter "Name = '${exeName.replace(/'/g, "''")}'"`);
}

/** Running processes (any image) whose executable is inside `dir`. */
export function processesUnder(dir: string): ProcessEntry[] {
  const prefix = `${path.win32.normalize(dir).replace(/\\+$/, '')}\\`;
  return processRows(
    `| Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith(${psQuote(prefix)}, [StringComparison]::OrdinalIgnoreCase) }`,
  ).filter((p) => isInside(p.path, dir));
}

/** Kills (tree) only the processes whose executable is inside `dir`. Returns what was killed. */
export function killProcessesUnder(dir: string): ProcessEntry[] {
  const ours = processesUnder(dir);
  for (const p of ours) {
    spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], {
      windowsHide: true,
      timeout: 15_000,
    });
  }
  return ours;
}

/** Deletes the `Abajur*.lnk` whose target is inside `dir`; returns the files removed. */
export function removeShortcutsInto(folders: ShellFolders, dir: string): string[] {
  const ours = abajurShortcuts(folders).filter((s) => isInside(s.target, dir));
  for (const s of ours) {
    powershellJson(
      `Remove-Item -LiteralPath ${psQuote(s.file)} -Force; ConvertTo-Json -InputObject @() -Compress`,
    );
  }
  return ours.map((s) => s.file);
}

/**
 * Deletes the HKCU keys of `guid` only when they point INSIDE `dir` (InstallLocation / UninstallString). Returns the
 * keys removed. A key pointing anywhere else is never touched.
 */
export function removeRegistryInto(guid: string, dir: string): string[] {
  const reg = registryOf(guid);
  const removed: string[] = [];
  if (reg.installKey && isInside(path.win32.join(reg.installLocation, 'x'), dir)) {
    const key = `HKCU:\\Software\\${guid}`;
    powershellJson(
      `Remove-Item -LiteralPath ${psQuote(key)} -Recurse -Force; ConvertTo-Json -InputObject @() -Compress`,
    );
    removed.push(key);
  }
  if (reg.uninstallKey && isInside(uninstallExe(reg.uninstallString), dir)) {
    const key = `HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${guid}`;
    powershellJson(
      `Remove-Item -LiteralPath ${psQuote(key)} -Recurse -Force; ConvertTo-Json -InputObject @() -Compress`,
    );
    removed.push(key);
  }
  return removed;
}

/** What of a flavour exists outside the smoke's folder: any of it means the smoke must not install that flavour. */
export interface ForeignFootprint {
  /** HKCU\Software\<guid> or Uninstall\<guid> (a real install, or a smoke run that did not clean up). */
  readonly registry: readonly string[];
  /** Add/Remove entries with the product's display name. */
  readonly entries: readonly UninstallEntry[];
  /** Running processes with the app's image name (NSIS without PowerShell would close them by name). */
  readonly processes: readonly ProcessEntry[];
}

export function foreignFootprint(
  productName: string,
  exeName: string,
  guid: string,
): ForeignFootprint {
  const reg = registryOf(guid);
  const registry: string[] = [];
  if (reg.installKey)
    registry.push(`HKCU\\Software\\${guid} (InstallLocation ${reg.installLocation})`);
  if (reg.uninstallKey) {
    registry.push(
      `HKCU\\...\\Uninstall\\${guid} (${reg.displayName}, ${uninstallExe(reg.uninstallString)})`,
    );
  }
  return {
    registry,
    entries: uninstallEntriesOf(productName),
    processes: processesNamed(exeName),
  };
}

export function isEmptyFootprint(f: ForeignFootprint): boolean {
  return f.registry.length === 0 && f.entries.length === 0 && f.processes.length === 0;
}

/** Entries of a folder, or `undefined` when it does not exist. */
export function listDir(dir: string): string[] | undefined {
  try {
    return readdirSync(dir).sort();
  } catch {
    return undefined;
  }
}

/**
 * Removes a side folder of the real profile the smoke created (`existedBefore` false), only when its content is what
 * `isExpected` allows. Returns 'absent' | 'removed' | 'kept-preexisting' | 'kept-unexpected' (with the listing).
 */
export function removeSideFolder(
  dir: string,
  existedBefore: boolean,
  isExpected: (entries: readonly string[]) => boolean,
): {
  readonly outcome: 'absent' | 'removed' | 'kept-preexisting' | 'kept-unexpected';
  readonly entries: readonly string[];
} {
  const entries = listDir(dir);
  if (entries === undefined) return { outcome: 'absent', entries: [] };
  if (existedBefore) return { outcome: 'kept-preexisting', entries };
  if (!isExpected(entries)) return { outcome: 'kept-unexpected', entries };
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  return listDir(dir) === undefined
    ? { outcome: 'removed', entries }
    : { outcome: 'kept-unexpected', entries };
}
