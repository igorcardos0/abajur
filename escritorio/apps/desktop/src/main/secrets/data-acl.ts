// SR-012: protected DACL on the data folders (`%LOCALAPPDATA%\Escritorio`, `spool`, `secrets`, and since USO-01 the
// hooks folder `%USERPROFILE%\.abajur` with its spool) and a check at every
// opening (HK-06, KS-03, DB-01). The Node `mode` proves nothing on Windows, so this reads and writes the real DACL with
// `icacls.exe` (absolute path under System32, hidden window, timeout, no shell).
//
// - `protectDataDir(dir, userSid)`: removes inheritance and leaves only the user, SYSTEM and Administrators, all with
//   (OI)(CI) full control (children inherit it); the four broad SIDs of SR-012 and any other explicit trustee are
//   removed. Read back before saying it worked.
// - `checkDataDirAcl(dir)`: `ok` | `broad` (an allow ACE for Everyone, Users, Authenticated Users or Guests, including
//   inherit-only ones) | `unknown` (missing folder, icacls failure, a descriptor we cannot parse).
// - `createDataAclGuard().secure(...)`: the policy used by the ingestor and the API key store. A folder that is `ok` but
//   not yet protected gets protected (first opening, or a folder created by an older version); a `broad` one is NOT
//   changed behind the user's back: the code `data_acl_broad` goes to the warn sink and the result stays readable with
//   `getDataAclFindings()` until the UI can offer the fix (it needs a new contract; see the O2-BE-03d.2 report).
// Results and warnings carry the folder ROLE (`root`, `spool`, `secrets`), never its path.
import path from 'node:path';

import { getCurrentUserSid } from '../control/server/user-sid.ts';

import {
  ANY_SID_PATTERN,
  SID_ADMINISTRATORS,
  SID_AUTHENTICATED_USERS,
  SID_EVERYONE,
  SID_GUESTS,
  SID_SYSTEM,
  SID_USERS,
  isAllowAce,
  isSafeTarget,
  parseSddl,
  readSddlByIcacls,
  runHidden,
  system32Exe,
} from './win-security.ts';

/** The trustees SR-012 forbids on a data folder. */
export const BROAD_SIDS: readonly string[] = [
  SID_EVERYONE,
  SID_USERS,
  SID_AUTHENTICATED_USERS,
  SID_GUESTS,
];

export type DataAclStatus =
  | { readonly status: 'ok' }
  | { readonly status: 'broad'; readonly sids: readonly string[] }
  | { readonly status: 'unknown' };

export interface DataDirInspection {
  readonly result: DataAclStatus;
  /** The DACL is protected (`D:P…`): nothing is inherited from the parent folder. */
  readonly protected: boolean;
  /** Explicit allow trustees other than the user, SYSTEM and Administrators (S-1 form; `null` = unknown alias). */
  readonly extraTrustees: readonly (string | null)[];
}

export interface DataAclOptions {
  /** Default `process.env.SystemRoot`. */
  readonly systemRoot?: string;
  readonly timeoutMs?: number;
}

export type ProtectResult =
  { readonly applied: true } | { readonly applied: false; readonly code: string };

const PROTECT_TIMEOUT_MS = 60_000;

const UNKNOWN: DataDirInspection = {
  result: { status: 'unknown' },
  protected: false,
  extraTrustees: [],
};

/** Reads the DACL of `dir` and classifies it. Never throws. */
export async function inspectDataDir(
  dir: string,
  opts: DataAclOptions & { readonly userSid?: string } = {},
): Promise<DataDirInspection> {
  const sddl = await readSddlByIcacls(dir, opts);
  if (sddl === null) return UNKNOWN;
  const parsed = parseSddl(sddl);
  const dacl = parsed?.dacl;
  if (dacl === undefined) return UNKNOWN;
  if (dacl === 'null') {
    // A NULL DACL grants everyone everything.
    return {
      result: { status: 'broad', sids: [SID_EVERYONE] },
      protected: false,
      extraTrustees: [],
    };
  }
  const broad = new Set<string>();
  const extra: (string | null)[] = [];
  const known = new Set([
    SID_SYSTEM,
    SID_ADMINISTRATORS,
    ...(opts.userSid === undefined ? [] : [opts.userSid]),
  ]);
  for (const ace of dacl.aces) {
    if (!isAllowAce(ace)) continue;
    if (ace.sid !== null && BROAD_SIDS.includes(ace.sid)) broad.add(ace.sid);
    else if (!ace.flags.includes('ID') && (ace.sid === null || !known.has(ace.sid)))
      extra.push(ace.sid);
  }
  const isProtected = dacl.flags.includes('P');
  if (broad.size > 0) {
    return {
      result: { status: 'broad', sids: BROAD_SIDS.filter((sid) => broad.has(sid)) },
      protected: isProtected,
      extraTrustees: extra,
    };
  }
  return { result: { status: 'ok' }, protected: isProtected, extraTrustees: extra };
}

/** SR-012 check of one folder: `ok`, `broad` (with the offending SIDs) or `unknown`. Never throws. */
export async function checkDataDirAcl(
  dir: string,
  opts: DataAclOptions = {},
): Promise<DataAclStatus> {
  return (await inspectDataDir(dir, opts)).result;
}

/**
 * Protected DACL for `dir`: no inheritance, (OI)(CI)F for the user, SYSTEM and Administrators; every other explicit
 * trustee (the SR-012 broad SIDs included) removed. Verified by reading it back. Never throws.
 */
export async function protectDataDir(
  dir: string,
  userSid: string,
  opts: DataAclOptions = {},
): Promise<ProtectResult> {
  if (!ANY_SID_PATTERN.test(userSid)) return { applied: false, code: 'sid_invalid' };
  const icacls = system32Exe('icacls.exe', opts.systemRoot ?? process.env.SystemRoot);
  if (icacls === null) return { applied: false, code: 'system_root_missing' };
  if (!path.win32.isAbsolute(dir)) return { applied: false, code: 'path_invalid' };
  const target = path.win32.resolve(dir);
  if (!isSafeTarget(target)) return { applied: false, code: 'path_invalid' };
  const before = await inspectDataDir(target, { ...opts, userSid });
  if (before.result.status === 'unknown') return { applied: false, code: 'read_failed' };
  const extra = before.extraTrustees.filter(
    (sid): sid is string => sid !== null && ANY_SID_PATTERN.test(sid),
  );
  if (extra.length !== before.extraTrustees.length)
    return { applied: false, code: 'trustee_unknown' };
  const remove = [...new Set([...BROAD_SIDS, ...extra])];
  const ok = await runHidden(
    icacls,
    [
      target,
      '/inheritance:r',
      '/grant:r',
      `*${userSid}:(OI)(CI)F`,
      `*${SID_SYSTEM}:(OI)(CI)F`,
      `*${SID_ADMINISTRATORS}:(OI)(CI)F`,
      '/remove:g',
      ...remove.map((sid) => `*${sid}`),
    ],
    // icacls also propagates the new inheritable ACEs to every existing child: one-time, but it can take a while on a
    // folder with many files (a kill midway leaves it half done; the next opening runs it again).
    opts.timeoutMs ?? PROTECT_TIMEOUT_MS,
  );
  if (!ok) return { applied: false, code: 'icacls_failed' };
  const after = await inspectDataDir(target, { ...opts, userSid });
  if (after.result.status !== 'ok' || !after.protected || after.extraTrustees.length > 0) {
    return { applied: false, code: 'verify_failed' };
  }
  return { applied: true };
}

// ------------------------------------------------------------------------------------------ policy + findings

/** `hooks` (USO-01): `%USERPROFILE%\.abajur`, where the native hooks write (spool) and read (control key). */
export type DataDirRole = 'root' | 'spool' | 'secrets' | 'hooks';

export interface DataDirTarget {
  readonly role: DataDirRole;
  readonly path: string;
}

export interface DataAclFinding {
  readonly role: DataDirRole;
  readonly status: DataAclStatus['status'];
  /** Only for `broad`. */
  readonly sids?: readonly string[];
  /** The DACL is protected (no inheritance) after this pass. */
  readonly protected: boolean;
  /** Epoch ms of the check. */
  readonly checkedAt: number;
}

export interface DataAclGuard {
  /**
   * Checks each folder in order; protects the ones that are `ok` but not protected yet; reports `broad`/`unknown`.
   * Warn codes: `data_acl_broad`, `data_acl_unknown`, `data_acl_protect_failed`. Never throws.
   */
  secure(
    dirs: readonly DataDirTarget[],
    warn?: (code: string) => void,
  ): Promise<readonly DataAclFinding[]>;
}

export interface DataAclGuardOptions extends DataAclOptions {
  /** Default: `getCurrentUserSid()` (whoami, cached), asked only when a folder needs protection. */
  readonly getUserSid?: () => Promise<string>;
  readonly now?: () => number;
}

/** Last finding per folder role (this process), for the runtime and, later, the UI's "fix it" offer. */
const findings = new Map<DataDirRole, DataAclFinding>();

/** Latest SR-012 result of each data folder checked in this process (roles only, no path). */
export function getDataAclFindings(): readonly DataAclFinding[] {
  return [...findings.values()];
}

/** Test seam: forget the findings of this process. */
export function resetDataAclFindings(): void {
  findings.clear();
}

export function createDataAclGuard(opts: DataAclGuardOptions = {}): DataAclGuard {
  const now = opts.now ?? Date.now;
  const getUserSid = opts.getUserSid ?? getCurrentUserSid;
  const io: DataAclOptions = {
    ...(opts.systemRoot === undefined ? {} : { systemRoot: opts.systemRoot }),
    ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
  };

  async function userSidOrNull(): Promise<string | null> {
    try {
      const sid = await getUserSid();
      return ANY_SID_PATTERN.test(sid) ? sid : null;
    } catch {
      return null;
    }
  }

  async function secureOne(
    target: DataDirTarget,
    warn: (code: string) => void,
  ): Promise<DataAclFinding> {
    let inspection = await inspectDataDir(target.path, io);
    // Only an unprotected folder is changed here (first opening, or created by an older version). A protected one
    // with an extra, non-broad trustee was set up on purpose: SR-012 does not forbid it, so it is left alone.
    if (inspection.result.status === 'ok' && !inspection.protected) {
      const sid = await userSidOrNull();
      const protectedNow = sid === null ? null : await protectDataDir(target.path, sid, io);
      if (protectedNow?.applied === true) inspection = await inspectDataDir(target.path, io);
      else warn('data_acl_protect_failed');
    }
    const { result } = inspection;
    if (result.status === 'broad') warn('data_acl_broad');
    else if (result.status === 'unknown') warn('data_acl_unknown');
    const finding: DataAclFinding = {
      role: target.role,
      status: result.status,
      ...(result.status === 'broad' ? { sids: [...result.sids] } : {}),
      protected: inspection.protected,
      checkedAt: now(),
    };
    findings.set(target.role, finding);
    return finding;
  }

  return {
    async secure(dirs, warn = () => undefined) {
      const out: DataAclFinding[] = [];
      // In order: protecting the root first lets its children inherit the new DACL before they are looked at.
      for (const target of dirs) {
        try {
          out.push(await secureOne(target, warn));
        } catch {
          warn('data_acl_unknown');
          const finding: DataAclFinding = {
            role: target.role,
            status: 'unknown',
            protected: false,
            checkedAt: now(),
          };
          findings.set(target.role, finding);
          out.push(finding);
        }
      }
      return out;
    },
  };
}

let defaultGuard: DataAclGuard | null = null;

/** The production guard (real icacls, the SID of this process). */
export function defaultDataAclGuard(): DataAclGuard {
  defaultGuard ??= createDataAclGuard();
  return defaultGuard;
}
