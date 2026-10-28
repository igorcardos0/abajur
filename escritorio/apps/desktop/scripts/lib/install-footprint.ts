// What an installed Abajur leaves on the user's session outside its folder: shortcuts (Desktop and Start menu), the
// HKCU Add/Remove Programs entry and running processes (task O4-IN-02, fix after the 2026-10-28 incident: the installed
// smoke left a REAL desktop shortcut for a few seconds, the user opened it, and the smoke's cleanup killed every
// `Abajur.exe` by image name). Everything here is read-only except `removeShortcutsInto` and `killProcessesUnder`,
// which only touch shortcuts/processes whose target/executable is INSIDE the given folder (the smoke's temp install).
import { spawnSync } from 'node:child_process';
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
  readonly path: string;
}

/** Case-insensitive "file is inside dir" (Windows paths, both normalized). */
export function isInside(file: string, dir: string): boolean {
  if (file === '' || dir === '') return false;
  const f = path.win32.normalize(file).toLowerCase();
  const d = path.win32.normalize(dir).replace(/\\+$/, '').toLowerCase();
  return f.startsWith(`${d}\\`);
}

/** Display names the per-user NSIS of electron-builder writes for `productName` (`Abajur`, `Abajur 0.1.0`). */
export function isProductName(displayName: string, productName: string): boolean {
  if (displayName === productName) return true;
  return displayName.startsWith(`${productName} `) && /^\d/.test(displayName.slice(productName.length + 1));
}

function powershellJson(script: string): unknown {
  const encoded = Buffer.from(`$ErrorActionPreference='SilentlyContinue'; ${script}`, 'utf16le').toString(
    'base64',
  );
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true, encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 },
  );
  if (r.status !== 0 || typeof r.stdout !== 'string') {
    throw new Error(`powershell failed (${String(r.status)}): ${String(r.stderr).slice(0, 300)}`);
  }
  const text = r.stdout.trim();
  if (text === '') return [];
  const parsed: unknown = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** Shortcuts named `<productName>.lnk` on the Desktop (user and public) and anywhere under the Start menu programs. */
export function shortcutsOf(productName: string): ShortcutInfo[] {
  const name = `${productName}.lnk`.replace(/'/g, "''");
  const rows = powershellJson(
    [
      "$roots = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'))",
      '$sh = New-Object -ComObject WScript.Shell',
      `$out = @(foreach ($r in $roots) { if ($r) { Get-ChildItem -LiteralPath $r -Recurse -Filter '${name}' -File | ForEach-Object { [pscustomobject]@{ file = $_.FullName; target = [string]$sh.CreateShortcut($_.FullName).TargetPath } } } })`,
      'ConvertTo-Json -InputObject $out -Compress -Depth 3',
    ].join('; '),
  ) as { file?: unknown; target?: unknown }[];
  return rows.flatMap((r) =>
    typeof r.file === 'string' ? [{ file: r.file, target: typeof r.target === 'string' ? r.target : '' }] : [],
  );
}

/** HKCU Add/Remove Programs entries of `productName` (read only). */
export function uninstallEntriesOf(productName: string): UninstallEntry[] {
  const rows = powershellJson(
    [
      "$out = @(Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall' | ForEach-Object { $p = Get-ItemProperty -LiteralPath $_.PSPath; [pscustomobject]@{ key = $_.PSChildName; name = [string]$p.DisplayName; location = [string]$p.InstallLocation; uninstall = [string]$p.UninstallString } })",
      'ConvertTo-Json -InputObject $out -Compress -Depth 3',
    ].join('; '),
  ) as Partial<UninstallEntry>[];
  return rows
    .filter((r): r is UninstallEntry => typeof r.key === 'string' && typeof r.name === 'string')
    .map((r) => ({
      key: r.key,
      name: r.name,
      location: typeof r.location === 'string' ? r.location : '',
      uninstall: typeof r.uninstall === 'string' ? r.uninstall : '',
    }))
    .filter((r) => isProductName(r.name, productName));
}

/** Running processes whose image name is `exeName`, with their executable path. */
export function processesOf(exeName: string): ProcessEntry[] {
  const image = exeName.replace(/'/g, "''");
  const rows = powershellJson(
    `$out = @(Get-CimInstance Win32_Process -Filter "Name = '${image}'" | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId; path = [string]$_.ExecutablePath } }); ConvertTo-Json -InputObject $out -Compress -Depth 3`,
  ) as { pid?: unknown; path?: unknown }[];
  return rows.flatMap((r) =>
    typeof r.pid === 'number' ? [{ pid: r.pid, path: typeof r.path === 'string' ? r.path : '' }] : [],
  );
}

/** A file inside the install of an entry: its InstallLocation, else the quoted exe of its UninstallString. */
export function entryPath(e: UninstallEntry): string {
  if (e.location !== '') return path.win32.join(e.location, 'x');
  return /^"([^"]+)"/.exec(e.uninstall)?.[1] ?? e.uninstall;
}

/** An entry, shortcut or process that does NOT belong to a smoke install under `smokeRoot` (the user's own). */
export interface ForeignFootprint {
  readonly entries: readonly UninstallEntry[];
  readonly shortcuts: readonly ShortcutInfo[];
  readonly processes: readonly ProcessEntry[];
}

/**
 * What of `productName` exists outside `smokeRoot`: a real install (its uninstaller would be run by our silent install,
 * which uninstalls the previous version of the same appId), a real shortcut (ours would overwrite it) or a running app
 * (the installer closes it). Any of them means the smoke must not install this flavour.
 */
export function foreignFootprint(productName: string, exeName: string, smokeRoot: string): ForeignFootprint {
  return {
    entries: uninstallEntriesOf(productName).filter((e) => !isInside(entryPath(e), smokeRoot)),
    shortcuts: shortcutsOf(productName).filter((s) => !isInside(s.target, smokeRoot)),
    processes: processesOf(exeName).filter((p) => !isInside(p.path, smokeRoot)),
  };
}

export function isEmptyFootprint(f: ForeignFootprint): boolean {
  return f.entries.length === 0 && f.shortcuts.length === 0 && f.processes.length === 0;
}

/** Deletes the `<productName>.lnk` shortcuts whose target is inside `instDir`; returns the files removed. */
export function removeShortcutsInto(productName: string, instDir: string): string[] {
  const ours = shortcutsOf(productName).filter((s) => isInside(s.target, instDir));
  const removed: string[] = [];
  for (const s of ours) {
    const file = s.file.replace(/'/g, "''");
    powershellJson(`Remove-Item -LiteralPath '${file}' -Force; ConvertTo-Json -InputObject @() -Compress`);
    removed.push(s.file);
  }
  return removed;
}

/** Kills (tree) only the processes of `exeName` whose executable is inside `instDir`. Returns the PIDs killed. */
export function killProcessesUnder(exeName: string, instDir: string): number[] {
  const ours = processesOf(exeName).filter((p) => isInside(p.path, instDir));
  for (const p of ours) {
    spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true, timeout: 15_000 });
  }
  return ours.map((p) => p.pid);
}

/** Whether any process of `exeName` runs from inside `instDir`. */
export function anyProcessUnder(exeName: string, instDir: string): boolean {
  return processesOf(exeName).some((p) => isInside(p.path, instDir));
}
