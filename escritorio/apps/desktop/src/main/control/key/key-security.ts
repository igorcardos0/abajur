// Owner + mandatory integrity label of the `ctl.key` file (O2-BE-03d, SEC-008, controle-pipe.md v0.3 §4 (a)).
// `icacls /setintegritylevel` writes only NO_WRITE_UP, so the label `S:(ML;;NWNR;;;ME)` (Medium, NO_WRITE_UP |
// NO_READ_UP) is set with `SetNamedSecurityInfoW(LABEL_SECURITY_INFORMATION)` from Windows PowerShell 5.1 (`Add-Type`
// P/Invoke; no native addon). The same call sets the owner to the user (the client refuses another owner:
// `key-owner-mismatch`; an elevated admin would otherwise get BUILTIN\Administrators as owner). The descriptor is
// then read back (`GetNamedSecurityInfoW`) and checked here, in TypeScript, by `verifyKeySecurity`.
//
// The file path and the SID reach the script through environment variables (validated first), never interpolated.
// The script prints `ok|<owner SID>|<SDDL of DACL + label>` or `err:<short code>`; nothing else is read.
import { execFile } from 'node:child_process';
import path from 'node:path';

import {
  ANY_SID_PATTERN,
  SID_ADMINISTRATORS,
  SID_MEDIUM_INTEGRITY,
  SID_SYSTEM,
  isAllowAce,
  isDenyAce,
  isSafeTarget,
  labelPolicy,
  parseSddl,
  readSddlByIcacls,
} from '../../secrets/win-security.ts';

/** What the read-back returns: owner in `S-1-…` form (null when not read) and the SDDL with DACL and label. */
export interface KeySecurity {
  readonly owner: string | null;
  readonly sddl: string;
}

export interface KeySecurityFailure {
  readonly error: string;
}

export interface KeySecurityPort {
  /** Sets owner = `userSid` and the Medium NO_READ_UP label on `file`, then reads owner, DACL and label back. */
  apply(file: string, userSid: string): Promise<KeySecurity | KeySecurityFailure>;
  /** DACL and label of an existing file (no owner), the cheap check of every load. `null` = could not read. */
  inspect(file: string): Promise<KeySecurity | null>;
}

export type KeySecurityVerdict = 'ok' | 'key_label_failed' | 'key_owner_mismatch' | 'key_acl_weak';

/** The label this module writes. */
export const KEY_LABEL_SDDL = 'S:(ML;;NWNR;;;ME)';

const ENV_FILE = 'ESCRITORIO_KEY_FILE';
const ENV_SID = 'ESCRITORIO_KEY_SID';
/** PowerShell 5.1 cold start plus the Add-Type compile: ~0.5 s idle here, far more on a loaded machine. */
const DEFAULT_TIMEOUT_MS = 30_000;

const CSHARP = `using System;
using System.Runtime.InteropServices;
public static class EscritorioKeySecurity {
  const int SE_FILE_OBJECT = 1;
  const uint OWNER = 0x1, DACL = 0x4, LABEL = 0x10, SDDL_REVISION_1 = 1;
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string sddl, uint revision, out IntPtr sd, IntPtr size);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool GetSecurityDescriptorSacl(IntPtr sd, out bool present, out IntPtr sacl, out bool defaulted);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool ConvertStringSidToSidW(string sid, out IntPtr psid);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool ConvertSidToStringSidW(IntPtr psid, out IntPtr str);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
  static extern uint SetNamedSecurityInfoW(string name, int type, uint info, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
  static extern uint GetNamedSecurityInfoW(string name, int type, uint info, out IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl, out IntPtr sd);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd, uint revision, uint info, out IntPtr str, IntPtr len);
  [DllImport("kernel32.dll")]
  static extern IntPtr LocalFree(IntPtr mem);

  public static string Apply(string path, string userSid) {
    IntPtr labelSd = IntPtr.Zero, owner = IntPtr.Zero;
    try {
      if (!ConvertStringSecurityDescriptorToSecurityDescriptorW("${KEY_LABEL_SDDL}", SDDL_REVISION_1, out labelSd, IntPtr.Zero)) return "err:label_sddl";
      bool present, defaulted; IntPtr sacl;
      if (!GetSecurityDescriptorSacl(labelSd, out present, out sacl, out defaulted) || !present || sacl == IntPtr.Zero) return "err:label_sacl";
      if (!ConvertStringSidToSidW(userSid, out owner)) return "err:owner_sid";
      uint rc = SetNamedSecurityInfoW(path, SE_FILE_OBJECT, OWNER | LABEL, owner, IntPtr.Zero, IntPtr.Zero, sacl);
      if (rc != 0) return "err:set_" + rc;
    } finally {
      if (labelSd != IntPtr.Zero) LocalFree(labelSd);
      if (owner != IntPtr.Zero) LocalFree(owner);
    }
    return Read(path);
  }

  public static string Read(string path) {
    IntPtr owner, sd;
    uint rc = GetNamedSecurityInfoW(path, SE_FILE_OBJECT, OWNER | DACL | LABEL, out owner, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, out sd);
    if (rc != 0) return "err:get_" + rc;
    try {
      IntPtr ownerStr, sddlStr;
      if (owner == IntPtr.Zero || !ConvertSidToStringSidW(owner, out ownerStr)) return "err:owner_string";
      string o = Marshal.PtrToStringUni(ownerStr);
      LocalFree(ownerStr);
      if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, SDDL_REVISION_1, DACL | LABEL, out sddlStr, IntPtr.Zero)) return "err:sddl_string";
      string s = Marshal.PtrToStringUni(sddlStr);
      LocalFree(sddlStr);
      return "ok|" + o + "|" + s;
    } finally {
      LocalFree(sd);
    }
  }
}`;

const SCRIPT = `$ErrorActionPreference = 'Stop'
try {
  Add-Type -TypeDefinition @'
${CSHARP}
'@
  $r = [EscritorioKeySecurity]::Apply($env:${ENV_FILE}, $env:${ENV_SID})
  [Console]::Out.Write($r)
  if (-not $r.StartsWith('ok|')) { exit 3 }
} catch {
  $e = $_.Exception; while ($e.InnerException -ne $null) { $e = $e.InnerException }
  [Console]::Out.Write('err:ps_' + $e.GetType().Name); exit 3
}`;

const ENCODED = Buffer.from(SCRIPT, 'utf16le').toString('base64');

function powershellPath(systemRoot: string | undefined): string | null {
  if (systemRoot === undefined || !path.win32.isAbsolute(systemRoot)) return null;
  return path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/** `ok|<sid>|<sddl>` → KeySecurity; `err:<code>` → failure with that code (letters, digits, `_` only). */
export function parseApplyOutput(stdout: string): KeySecurity | KeySecurityFailure {
  const out = stdout.trim();
  const ok = /^ok\|(S-1-[0-9-]+)\|(\S{1,65536})$/.exec(out);
  if (ok !== null) {
    const owner = ok[1] ?? '';
    const sddl = ok[2] ?? '';
    if (ANY_SID_PATTERN.test(owner) && parseSddl(sddl) !== null) return { owner, sddl };
    return { error: 'output_invalid' };
  }
  const err = /^err:([A-Za-z0-9_]{1,48})/.exec(out);
  return { error: err?.[1] ?? 'output_invalid' };
}

/**
 * QA-106: environment for Windows PowerShell 5.1 (`powershell.exe`). A `PSModulePath` inherited from PowerShell 7
 * (the shell this project uses) points 5.1 at the 7.x module folders and `Get-Acl`/`Set-Acl` fail to load; without the
 * variable, 5.1 builds its own default. Every other variable is kept. Case-insensitive, like Windows.
 */
export function windowsPowerShellEnv(
  env: Readonly<Record<string, string | undefined>>,
  extra: Readonly<Record<string, string>> = {},
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() !== 'psmodulepath') out[key] = value;
  }
  return { ...out, ...extra };
}

function applyWithPowerShell(
  file: string,
  userSid: string,
  systemRoot: string | undefined,
  timeoutMs: number,
): Promise<KeySecurity | KeySecurityFailure> {
  const exe = powershellPath(systemRoot);
  if (exe === null) return Promise.resolve({ error: 'system_root_missing' });
  const target = path.win32.resolve(file);
  if (!isSafeTarget(target)) return Promise.resolve({ error: 'path_invalid' });
  if (!ANY_SID_PATTERN.test(userSid)) return Promise.resolve({ error: 'sid_invalid' });
  return new Promise((resolve) => {
    try {
      execFile(
        exe,
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-EncodedCommand',
          ENCODED,
        ],
        {
          windowsHide: true,
          timeout: timeoutMs,
          killSignal: 'SIGKILL',
          encoding: 'utf8',
          maxBuffer: 256 * 1024,
          env: windowsPowerShellEnv(process.env, { [ENV_FILE]: target, [ENV_SID]: userSid }),
        },
        (error, stdout) => {
          const e = error as (NodeJS.ErrnoException & { killed?: boolean }) | null;
          if (e?.code === 'ENOENT') resolve({ error: 'powershell_missing' });
          else if (e?.killed === true) resolve({ error: 'timeout' });
          else resolve(parseApplyOutput(stdout));
        },
      );
    } catch {
      resolve({ error: 'spawn_failed' });
    }
  });
}

/** The production port: PowerShell for the label, icacls for the per-load check. */
export function createKeySecurity(
  opts: { readonly systemRoot?: string; readonly timeoutMs?: number } = {},
): KeySecurityPort {
  const systemRoot = opts.systemRoot ?? process.env.SystemRoot;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    apply: (file, userSid) => applyWithPowerShell(file, userSid, systemRoot, timeoutMs),
    async inspect(file) {
      const sddl = await readSddlByIcacls(file, systemRoot === undefined ? {} : { systemRoot });
      return sddl === null ? null : { owner: null, sddl };
    },
  };
}

/**
 * What the client (`hook-common/src/win.rs`, `file_security_ok`) and SEC-008 need from the key file:
 * - owner == the user (checked only when `security.owner` was read; icacls cannot read it);
 * - a protected DACL (no inheritance) whose allow ACEs are only for {user, SYSTEM, Administrators}, with one for the
 *   user that applies to the file itself; no NULL DACL, no ACE type we do not know;
 * - exactly one mandatory label: Medium (`S-1-16-8192`) with NO_WRITE_UP and NO_READ_UP. A higher label would lock
 *   the Medium client out; a lower one, or one without NR, lets a Low/AppContainer process of the user read the key.
 */
export function verifyKeySecurity(security: KeySecurity, userSid: string): KeySecurityVerdict {
  const parsed = parseSddl(security.sddl);
  if (parsed === null) return 'key_label_failed';
  if (security.owner !== null && security.owner !== userSid) return 'key_owner_mismatch';
  const dacl = parsed.dacl;
  if (dacl === undefined || dacl === 'null' || !dacl.flags.includes('P')) return 'key_acl_weak';
  const allowed = new Set([userSid, SID_SYSTEM, SID_ADMINISTRATORS]);
  let userCanRead = false;
  for (const ace of dacl.aces) {
    if (isDenyAce(ace)) continue;
    if (!isAllowAce(ace) || ace.type !== 'A' || ace.sid === null || !allowed.has(ace.sid))
      return 'key_acl_weak';
    if (ace.sid === userSid && !ace.flags.includes('IO')) userCanRead = true;
  }
  if (!userCanRead) return 'key_acl_weak';
  const sacl = parsed.sacl;
  if (sacl === undefined || sacl === 'null') return 'key_label_failed';
  const labels = sacl.aces.filter((ace) => ace.type === 'ML');
  if (labels.length !== 1 || labels.length !== sacl.aces.length) return 'key_label_failed';
  const label = labels[0];
  const policy = label === undefined ? null : labelPolicy(label.rights);
  if (
    label?.sid !== SID_MEDIUM_INTEGRITY ||
    policy === null ||
    !policy.noReadUp ||
    !policy.noWriteUp
  ) {
    return 'key_label_failed';
  }
  return 'ok';
}
