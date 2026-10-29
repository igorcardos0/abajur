import { lstat as nodeLstat, open, rename, unlink } from 'node:fs/promises';

import { joinPath } from './paths.ts';

/**
 * USO-01: the diagnostic files of the native hooks, read by the app (the writer is
 * `native/crates/hook-common/src/diag.rs`; format in `docs/contratos/eventos.md`, "Diagnóstico dos hooks").
 *
 * A hook that cannot do its job (no configuration, spool carried somewhere else by the MSIX virtualisation, wrong
 * control key...) appends ONE line of metadata to `<diagDir>\<hook>.jsonl`:
 *   {"schema_version":1,"ts":"2026-10-28T21:00:01.123Z","hook":"observe","code":"spool-reparse","version":"0.1.0"}
 * At {@link HOOK_DIAG_ROTATE_BYTES} the active file becomes `<hook>.1.jsonl`. When the hook works again it renames the
 * active file to `<hook>.resolved.jsonl` and deletes the `.1` ({@link archiveHookFailures} does the same).
 *
 * Nothing here throws because of what is in the files: a line that is not exactly the format above is skipped, and a
 * folder that is missing, not a directory or a reparse point (junction / symbolic link) reads as "no failure".
 */

export const HOOK_DIAG_HOOKS = ['observe', 'ctl'] as const;
export type HookDiagHook = (typeof HOOK_DIAG_HOOKS)[number];

/** Size at which the hook rotates the active file (`ROTATE_BYTES` in `diag.rs`). */
export const HOOK_DIAG_ROTATE_BYTES = 256 * 1024;
/** Bytes read from the END of each file: one full file plus the line that crossed the limit. */
export const HOOK_DIAG_READ_LIMIT = HOOK_DIAG_ROTATE_BYTES + 4 * 1024;
/** Longest line the hook writes, `\n` included (`MAX_LINE_BYTES` in `diag.rs`). */
export const HOOK_DIAG_MAX_LINE_BYTES = 512;

export interface HookDiagFileNames {
  /** `<hook>.jsonl`: failures since the last success. */
  readonly active: string;
  /** `<hook>.1.jsonl`: the active file rotated at {@link HOOK_DIAG_ROTATE_BYTES}. */
  readonly rotated: string;
  /** `<hook>.resolved.jsonl`: the last active file, archived when the hook worked again. */
  readonly resolved: string;
}

export function hookDiagFileNames(hook: HookDiagHook): HookDiagFileNames {
  return {
    active: `${hook}.jsonl`,
    rotated: `${hook}.1.jsonl`,
    resolved: `${hook}.resolved.jsonl`,
  };
}

/**
 * The closed list of the contract (`HOOK_FAILURE_REASONS` of `@escritorio/contracts` `ipc.ts`). Declared here because
 * this package does not depend on the contracts; `hook-diag.test.ts` reads the contracts source and checks that both
 * lists are equal, in the same order.
 */
export const HOOK_FAILURE_REASONS = [
  'config_missing',
  'config_invalid',
  'spool_redirected',
  'spool_unwritable',
  'spool_full',
  'key_mismatch',
  'key_unreadable',
  'server_refused',
  'internal',
] as const;
export type HookFailureReason = (typeof HOOK_FAILURE_REASONS)[number];

const BOTH: Readonly<Record<string, HookFailureReason>> = {
  'config-absent': 'config_missing',
  'config-ignored': 'config_invalid',
};
const OBSERVE: Readonly<Record<string, HookFailureReason>> = {
  'spool-dir-unset': 'config_invalid',
  'spool-reparse': 'spool_redirected',
  'spool-path': 'spool_redirected',
  'spool-dir': 'spool_unwritable',
  'spool-dir-invalid': 'spool_unwritable',
  'spool-open': 'spool_unwritable',
  'spool-write': 'spool_unwritable',
  'spool-sync': 'spool_unwritable',
  'spool-rotate-exhausted': 'spool_full',
};
const CTL: Readonly<Record<string, HookFailureReason>> = {
  'pipe-name-invalid': 'config_invalid',
  'server-hmac-mismatch': 'key_mismatch',
  'response-hmac-mismatch': 'key_mismatch',
  'key-unreadable': 'key_unreadable',
  'key-owner-mismatch': 'key_unreadable',
  'key-acl-weak': 'key_unreadable',
  'key-security-query': 'key_unreadable',
  'server-image-not-allowed': 'server_refused',
  'owner-mismatch': 'server_refused',
  'server-token-sid-mismatch': 'server_refused',
  'server-appcontainer': 'server_refused',
  'server-integrity-low': 'server_refused',
};

/** Raw code of a hook → reason of the contract (table §4 of USO-01). Any other code is `internal`. */
export function hookFailureReason(hook: HookDiagHook, code: string): HookFailureReason {
  const table = hook === 'observe' ? OBSERVE : CTL;
  return (
    (Object.hasOwn(BOTH, code) ? BOTH[code] : undefined) ??
    (Object.hasOwn(table, code) ? table[code] : undefined) ??
    'internal'
  );
}

/** One hook failing since its last success. */
export interface HookFailureSummary {
  readonly hook: HookDiagHook;
  /** Reason of the LAST line (file order). */
  readonly reason: HookFailureReason;
  /** Raw code of the last line: for diagnostics only (logs), never for the UI. */
  readonly code: string;
  /** Smallest `ts` of the valid lines. */
  readonly since: string;
  /** Largest `ts` of the valid lines. */
  readonly lastAt: string;
  /** Valid lines in `<hook>.1.jsonl` + `<hook>.jsonl`. */
  readonly count: number;
}

/** What the reader needs from `lstat` (node's `Stats` fits). */
export type HookDiagLstatFn = (path: string) => Promise<{
  isSymbolicLink(): boolean;
  isDirectory(): boolean;
  isFile(): boolean;
}>;

/** File operations of this module (test seam; default: `node:fs/promises`). */
export interface HookDiagFs {
  /** The last `maxBytes` bytes of the file and whether the file was longer than that. Throws when it cannot read. */
  readTail(path: string, maxBytes: number): Promise<{ bytes: Uint8Array; truncated: boolean }>;
  /** Replaces `to` when it exists. */
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

export const realHookDiagFs: HookDiagFs = {
  async readTail(path, maxBytes) {
    const handle = await open(path, 'r');
    try {
      const { size } = await handle.stat();
      const length = Math.min(size, maxBytes);
      const bytes = new Uint8Array(length);
      let offset = 0;
      while (offset < length) {
        const { bytesRead } = await handle.read(
          bytes,
          offset,
          length - offset,
          size - length + offset,
        );
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      return { bytes: bytes.subarray(0, offset), truncated: size > length };
    } finally {
      await handle.close();
    }
  },
  rename: (from, to) => rename(from, to),
  unlink: (path) => unlink(path),
};

export interface ReadHookFailuresOptions {
  /** `<hooksDir>\diag` (`hooksDirsOf(hooksDir).diag`). */
  readonly diagDir: string;
  readonly fs?: HookDiagFs;
  readonly lstat?: HookDiagLstatFn;
}

/** The exact line `diag.rs` writes (its characters never need a JSON escape). */
const LINE =
  /^\{"schema_version":1,"ts":"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)","hook":"(observe|ctl)","code":"([a-z0-9_-]{1,64})","version":"[0-9A-Za-z.+-]{1,64}"\}$/;

interface DiagLine {
  readonly ts: string;
  readonly code: string;
}

function parseLine(line: string, hook: HookDiagHook): DiagLine | null {
  if (line.length >= HOOK_DIAG_MAX_LINE_BYTES) return null;
  const match = LINE.exec(line);
  if (match === null) return null;
  const [, ts, lineHook, code] = match;
  if (ts === undefined || code === undefined || lineHook !== hook) return null;
  const time = Date.parse(ts);
  // `Date.parse` accepts 2026-02-30: the round trip refuses a date that does not exist.
  if (Number.isNaN(time) || new Date(time).toISOString() !== ts) return null;
  return { ts, code };
}

type DirKind = 'dir' | 'unusable';

async function dirKind(path: string, lstat: HookDiagLstatFn): Promise<DirKind> {
  try {
    const info = await lstat(path);
    return info.isDirectory() && !info.isSymbolicLink() ? 'dir' : 'unusable';
  } catch {
    return 'unusable';
  }
}

async function isRegularFile(path: string, lstat: HookDiagLstatFn): Promise<boolean> {
  try {
    const info = await lstat(path);
    return info.isFile() && !info.isSymbolicLink();
  } catch {
    return false;
  }
}

/** Valid lines of one file, in file order. Missing, unreadable or link = none. */
async function linesOf(
  path: string,
  hook: HookDiagHook,
  fs: HookDiagFs,
  lstat: HookDiagLstatFn,
): Promise<DiagLine[]> {
  if (!(await isRegularFile(path, lstat))) return [];
  let tail: { bytes: Uint8Array; truncated: boolean };
  try {
    tail = await fs.readTail(path, HOOK_DIAG_READ_LIMIT);
  } catch {
    return [];
  }
  let text = new TextDecoder('utf-8').decode(tail.bytes);
  if (tail.truncated) {
    // The first line was cut by the read window: it starts after the first newline.
    const cut = text.indexOf('\n');
    text = cut === -1 ? '' : text.slice(cut + 1);
  }
  const out: DiagLine[] = [];
  for (const raw of text.split('\n')) {
    const line = parseLine(raw.endsWith('\r') ? raw.slice(0, -1) : raw, hook);
    if (line !== null) out.push(line);
  }
  return out;
}

/**
 * Failures recorded since the last success of each hook (`<hook>.1.jsonl` then `<hook>.jsonl`): observe first, then
 * ctl, only hooks with at least one valid line. Reads at most {@link HOOK_DIAG_READ_LIMIT} bytes of each file, from the
 * end. Missing folder, a folder that is a reparse point, or files without a valid line = `[]`. Never throws.
 */
export async function readHookFailures(
  options: ReadHookFailuresOptions,
): Promise<readonly HookFailureSummary[]> {
  const fs = options.fs ?? realHookDiagFs;
  const lstat = options.lstat ?? nodeLstat;
  try {
    if ((await dirKind(options.diagDir, lstat)) !== 'dir') return [];
    const out: HookFailureSummary[] = [];
    for (const hook of HOOK_DIAG_HOOKS) {
      const names = hookDiagFileNames(hook);
      const lines = [
        ...(await linesOf(joinPath(options.diagDir, names.rotated), hook, fs, lstat)),
        ...(await linesOf(joinPath(options.diagDir, names.active), hook, fs, lstat)),
      ];
      const last = lines.at(-1);
      if (last === undefined) continue;
      let since = last.ts;
      let lastAt = last.ts;
      // ISO UTC with milliseconds: the text order is the time order.
      for (const { ts } of lines) {
        if (ts < since) since = ts;
        if (ts > lastAt) lastAt = ts;
      }
      out.push({
        hook,
        reason: hookFailureReason(hook, last.code),
        code: last.code,
        since,
        lastAt,
        count: lines.length,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export interface ArchiveHookFailuresOptions {
  readonly diagDir: string;
  readonly fs?: HookDiagFs;
  readonly lstat?: HookDiagLstatFn;
}

/**
 * What the hook does when it works again, done by the app when the cause was fixed (install, configuration rewritten):
 * for each hook with `<hook>.jsonl` or `<hook>.1.jsonl`, and only in a real folder (no reparse point), the active file
 * becomes `<hook>.resolved.jsonl` (replaced) and the `.1` is deleted; without an active file, the `.1` becomes the
 * resolved one. Errors are ignored. Returns the hooks whose failures were archived.
 */
export async function archiveHookFailures(
  options: ArchiveHookFailuresOptions,
): Promise<readonly HookDiagHook[]> {
  const fs = options.fs ?? realHookDiagFs;
  const lstat = options.lstat ?? nodeLstat;
  const archived: HookDiagHook[] = [];
  try {
    if ((await dirKind(options.diagDir, lstat)) !== 'dir') return [];
    for (const hook of HOOK_DIAG_HOOKS) {
      const names = hookDiagFileNames(hook);
      const active = joinPath(options.diagDir, names.active);
      const rotated = joinPath(options.diagDir, names.rotated);
      const resolved = joinPath(options.diagDir, names.resolved);
      const hasActive = await exists(active, lstat);
      const hasRotated = await exists(rotated, lstat);
      try {
        if (hasActive) {
          await fs.rename(active, resolved);
          archived.push(hook);
          if (hasRotated) await fs.unlink(rotated).catch(() => undefined);
        } else if (hasRotated) {
          await fs.rename(rotated, resolved);
          archived.push(hook);
        }
      } catch {
        /* the next success of the hook archives them */
      }
    }
  } catch {
    /* never throws */
  }
  return archived;
}

async function exists(path: string, lstat: HookDiagLstatFn): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}
