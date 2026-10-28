// Windows security descriptors, read without a native addon (O2-BE-03d, SR-012, SEC-008).
// - `parseSddl`: a strict parser of the SDDL text form (owner, DACL, SACL/label), with the well-known aliases (`SY`,
//   `BA`, `WD`, `ME`…) resolved to their `S-1-…` form. Anything it does not understand makes the whole parse fail
//   (`null`): callers treat that as "unknown" and fail closed.
// - `readSddlByIcacls`: DACL + mandatory label of a file or folder, through `icacls <target> /save <tmp>` (the only
//   icacls output with SIDs instead of localized account names; ~25 ms). The owner is NOT part of that output.
// Every child process: absolute path under %SystemRoot%\System32, `windowsHide`, timeout, no shell. Errors carry no
// path, no account name and no icacls output: only `null` or a fixed code.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Any well-formed SID string (`S-1-<authority>-<sub>…`, up to 15 sub-authorities). */
export const ANY_SID_PATTERN = /^S-1-\d{1,13}(?:-\d{1,10}){1,15}$/;

export const SID_SYSTEM = 'S-1-5-18';
export const SID_ADMINISTRATORS = 'S-1-5-32-544';
export const SID_EVERYONE = 'S-1-1-0';
export const SID_USERS = 'S-1-5-32-545';
export const SID_AUTHENTICATED_USERS = 'S-1-5-11';
export const SID_GUESTS = 'S-1-5-32-546';
/** `SECURITY_MANDATORY_MEDIUM_RID` as a label SID. */
export const SID_MEDIUM_INTEGRITY = 'S-1-16-8192';

/** Well-known SDDL SID aliases (Microsoft "SID Strings"). Domain-relative ones (`LA`, `DA`, `DU`…) are left out. */
const SID_ALIASES: Readonly<Record<string, string>> = {
  AA: 'S-1-5-32-579',
  AC: 'S-1-15-2-1',
  AN: 'S-1-5-7',
  AO: 'S-1-5-32-548',
  AS: 'S-1-18-1',
  AU: SID_AUTHENTICATED_USERS,
  BA: SID_ADMINISTRATORS,
  BG: SID_GUESTS,
  BO: 'S-1-5-32-551',
  BU: SID_USERS,
  CD: 'S-1-5-32-574',
  CG: 'S-1-3-1',
  CO: 'S-1-3-0',
  CY: 'S-1-5-32-569',
  ER: 'S-1-5-32-573',
  ES: 'S-1-5-32-576',
  HA: 'S-1-5-32-578',
  HI: 'S-1-16-12288',
  IS: 'S-1-5-32-568',
  IU: 'S-1-5-4',
  LS: 'S-1-5-19',
  LU: 'S-1-5-32-559',
  LW: 'S-1-16-4096',
  ME: SID_MEDIUM_INTEGRITY,
  MP: 'S-1-16-8448',
  MS: 'S-1-5-32-577',
  MU: 'S-1-5-32-558',
  NO: 'S-1-5-32-556',
  NS: 'S-1-5-20',
  NU: 'S-1-5-2',
  OW: 'S-1-3-4',
  PO: 'S-1-5-32-550',
  PS: 'S-1-5-10',
  PU: 'S-1-5-32-547',
  RA: 'S-1-5-32-575',
  RC: 'S-1-5-12',
  RD: 'S-1-5-32-555',
  RE: 'S-1-5-32-552',
  RM: 'S-1-5-32-580',
  RU: 'S-1-5-32-554',
  SI: 'S-1-16-16384',
  SO: 'S-1-5-32-549',
  SS: 'S-1-18-2',
  SU: 'S-1-5-6',
  SY: SID_SYSTEM,
  UD: 'S-1-5-84-0-0-0-0-0',
  WD: SID_EVERYONE,
  WR: 'S-1-5-33',
};

export interface SddlAce {
  /** `A` (allow), `D` (deny), `ML` (mandatory label), `OA`, `XA`… */
  readonly type: string;
  /** `OI`, `CI`, `ID`, `IO`… concatenated, as in the SDDL. */
  readonly flags: string;
  /** Rights as written (`FA`, `FR`, `NWNR`, `0x1200a9`…). */
  readonly rights: string;
  /** The trustee in `S-1-…` form; `null` for an alias outside the table (domain-relative). */
  readonly sid: string | null;
}

export interface SddlAcl {
  /** `P` (protected), `AI`, `AR`… concatenated. */
  readonly flags: string;
  readonly aces: readonly SddlAce[];
}

export interface ParsedSddl {
  /** `S-1-…` form; `null` for an unknown alias; absent when the text has no `O:` part. */
  readonly owner?: string | null;
  readonly group?: string | null;
  /** `'null'` = `D:NO_ACCESS_CONTROL` (a NULL DACL: everyone has full access). */
  readonly dacl?: SddlAcl | 'null';
  readonly sacl?: SddlAcl | 'null';
}

const ACE_TYPE = /^[A-Z]{1,2}$/;
const ACE_FLAGS = /^(?:[A-Z]{2})*$/;
const ACE_RIGHTS = /^(?:(?:[A-Z]{2})+|0[xX][0-9a-fA-F]{1,8}|\d{1,10})$/;
const ACL_FLAGS = /^(?:P|AI|AR|NO_ACCESS_CONTROL)*$/;
const ALIAS = /^[A-Z]{2}$/;
const MAX_SDDL_CHARS = 64 * 1024;

/** `S-1-…` of a trustee token (alias or SID string); `undefined` when the token is malformed. */
function resolveSid(token: string): string | null | undefined {
  if (ANY_SID_PATTERN.test(token)) return token;
  if (ALIAS.test(token)) return SID_ALIASES[token] ?? null;
  return undefined;
}

/** Splits on `sep` outside parentheses. */
function splitTopLevel(text: string, sep: string): string[] | null {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth < 0) return null;
    } else if (c === sep && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  if (depth !== 0) return null;
  parts.push(text.slice(start));
  return parts;
}

function parseAce(body: string): SddlAce | null {
  const fields = splitTopLevel(body, ';');
  // type;flags;rights;object_guid;inherit_object_guid;sid[;(condition) | resource attribute]
  if (fields === null || fields.length < 6 || fields.length > 7) return null;
  const [type = '', flags = '', rights = '', , , sidToken = ''] = fields;
  if (!ACE_TYPE.test(type) || !ACE_FLAGS.test(flags) || !ACE_RIGHTS.test(rights)) return null;
  const sid = resolveSid(sidToken);
  if (sid === undefined) return null;
  return { type, flags, rights, sid };
}

function parseAcl(text: string): SddlAcl | 'null' | null {
  const open = text.indexOf('(');
  const flags = open === -1 ? text : text.slice(0, open);
  if (!ACL_FLAGS.test(flags)) return null;
  if (flags.includes('NO_ACCESS_CONTROL')) return open === -1 ? 'null' : null;
  const aces: SddlAce[] = [];
  let i = open === -1 ? text.length : open;
  while (i < text.length) {
    if (text[i] !== '(') return null;
    let depth = 0;
    let end = -1;
    for (let j = i; j < text.length; j++) {
      if (text[j] === '(') depth++;
      else if (text[j] === ')') {
        depth--;
        if (depth === 0) {
          end = j;
          break;
        }
      }
    }
    if (end === -1) return null;
    const ace = parseAce(text.slice(i + 1, end));
    if (ace === null) return null;
    aces.push(ace);
    i = end + 1;
  }
  return { flags, aces };
}

/** Strict SDDL parse; `null` on anything unexpected (a malformed or unknown part fails the whole text). */
export function parseSddl(text: string): ParsedSddl | null {
  // Spaces are legal only inside a conditional expression; any other whitespace or NUL is not SDDL.
  if (text.length === 0 || text.length > MAX_SDDL_CHARS || /[\r\n\t\0]/.test(text)) return null;
  // Section starts: `O:`, `G:`, `D:`, `S:` outside parentheses.
  const starts: { tag: string; at: number }[] = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? '';
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && 'OGDS'.includes(c) && text[i + 1] === ':')
      starts.push({ tag: c, at: i });
    if (depth < 0) return null;
  }
  if (depth !== 0 || starts.length === 0 || starts[0]?.at !== 0) return null;
  const result: { -readonly [K in keyof ParsedSddl]: ParsedSddl[K] } = {};
  const seen = new Set<string>();
  for (let k = 0; k < starts.length; k++) {
    const { tag, at } = starts[k] ?? { tag: '', at: 0 };
    if (seen.has(tag)) return null;
    seen.add(tag);
    const body = text.slice(at + 2, starts[k + 1]?.at ?? text.length);
    if (tag === 'O' || tag === 'G') {
      const sid = resolveSid(body);
      if (sid === undefined) return null;
      if (tag === 'O') result.owner = sid;
      else result.group = sid;
    } else {
      const acl = parseAcl(body);
      if (acl === null) return null;
      if (tag === 'D') result.dacl = acl;
      else result.sacl = acl;
    }
  }
  return result;
}

/** Allow ACE types (plain, object, callback, callback object). */
const ALLOW_TYPES: ReadonlySet<string> = new Set(['A', 'OA', 'XA', 'ZA']);
const DENY_TYPES: ReadonlySet<string> = new Set(['D', 'OD', 'XD']);

export function isAllowAce(ace: SddlAce): boolean {
  return ALLOW_TYPES.has(ace.type);
}

export function isDenyAce(ace: SddlAce): boolean {
  return DENY_TYPES.has(ace.type);
}

/** Policy bits of a mandatory label ACE (`NW` = 1, `NR` = 2, `NX` = 4); `null` when the rights are not a policy. */
export function labelPolicy(
  rights: string,
): { noWriteUp: boolean; noReadUp: boolean; noExecuteUp: boolean } | null {
  let mask: number;
  if (/^0[xX][0-9a-fA-F]{1,8}$/.test(rights)) mask = Number.parseInt(rights.slice(2), 16);
  else if (/^\d{1,10}$/.test(rights)) mask = Number(rights);
  else {
    const tokens = rights.match(/[A-Z]{2}/g) ?? [];
    if (tokens.length === 0 || tokens.join('') !== rights) return null;
    mask = 0;
    for (const token of tokens) {
      if (token === 'NW') mask |= 1;
      else if (token === 'NR') mask |= 2;
      else if (token === 'NX') mask |= 4;
      else return null;
    }
  }
  if ((mask & ~7) !== 0) return null;
  return { noWriteUp: (mask & 1) !== 0, noReadUp: (mask & 2) !== 0, noExecuteUp: (mask & 4) !== 0 };
}

// ------------------------------------------------------------------------------------------ child processes

const DEFAULT_TIMEOUT_MS = 15_000;

/** `%SystemRoot%\System32\<exe>` by absolute path, or `null` when SystemRoot is not an absolute path. */
export function system32Exe(
  exe: string,
  systemRoot: string | undefined = process.env.SystemRoot,
): string | null {
  if (systemRoot === undefined || !path.win32.isAbsolute(systemRoot)) return null;
  return path.win32.join(systemRoot, 'System32', exe);
}

/** Runs a System32 tool hidden; resolves `true` on exit 0. Output is never read into anything. */
export function runHidden(
  exe: string,
  args: readonly string[],
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      execFile(
        exe,
        args,
        { windowsHide: true, timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 256 * 1024 },
        (error) => {
          resolve(error === null);
        },
      );
    } catch {
      resolve(false);
    }
  });
}

/** An absolute local path that is safe as a single icacls argument (no NUL, no line break, not a switch). */
export function isSafeTarget(target: string): boolean {
  return (
    target.length > 3 &&
    target.length <= 32_000 &&
    /^[A-Za-z]:\\/.test(target) &&
    !/[\0\r\n*?"<>|]/.test(target) &&
    !target.split(/[\\/]/).some((segment) => segment === '..')
  );
}

/**
 * DACL and mandatory label of `target` as SDDL (`D:…S:…`, no owner), read with `icacls <target> /save <tmp>`.
 * `null` on any failure (missing target, icacls error, unexpected output).
 */
export async function readSddlByIcacls(
  target: string,
  opts: { readonly systemRoot?: string; readonly timeoutMs?: number } = {},
): Promise<string | null> {
  const icacls = system32Exe('icacls.exe', opts.systemRoot ?? process.env.SystemRoot);
  if (icacls === null || !path.win32.isAbsolute(target)) return null;
  const resolved = path.win32.resolve(target);
  if (!isSafeTarget(resolved)) return null;
  const out = path.join(os.tmpdir(), `escritorio-acl-${randomBytes(8).toString('hex')}.txt`);
  try {
    if (!(await runHidden(icacls, [resolved, '/save', out], opts.timeoutMs))) return null;
    const raw = await fsp.readFile(out);
    let text = raw.toString('utf16le');
    if (text.startsWith('﻿')) text = text.slice(1);
    // Line 1: the leaf name; line 2: the SDDL. Exactly one entry for a single target without /T.
    const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
    if (lines.length !== 2) return null;
    const sddl = lines[1] ?? '';
    return parseSddl(sddl) === null ? null : sddl;
  } catch {
    return null;
  } finally {
    await fsp.rm(out, { force: true }).catch(() => undefined);
  }
}
