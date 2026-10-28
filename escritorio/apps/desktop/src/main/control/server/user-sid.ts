// SID of the current user, used in the pipe name (contract §3) and in the pipe DACL. Read once per process with
// `whoami.exe /user /fo csv /nh` (absolute path from %SystemRoot%, hidden window), validated by regex.
import { execFile } from 'node:child_process';
import path from 'node:path';

/** Local/domain user account SID: `S-1-5-21-<a>-<b>-<c>-<rid>`. */
export const USER_SID_PATTERN = /^S-1-5-21(-\d{1,10}){4}$/;
/** Any well-formed SID string (`S-1-<authority>-<sub>…`, up to 15 sub-authorities). */
export const SID_PATTERN = /^S-1-\d{1,13}(-\d{1,10}){1,15}$/;

export function isValidSid(s: string): boolean {
  return SID_PATTERN.test(s);
}

/** Extracts the SID from the CSV line `"domain\user","S-1-…"` (any locale). Null when the output is not that. */
export function parseWhoamiSid(stdout: string): string | null {
  const line = stdout.trim();
  const m = /^"[^"\r\n]*","(S-1-[0-9-]+)"$/.exec(line);
  const sid = m?.[1];
  return sid !== undefined && isValidSid(sid) ? sid : null;
}

export class UserSidError extends Error {
  readonly code: string;
  constructor(code: string) {
    super('could not read the current user SID');
    this.name = 'UserSidError';
    this.code = code;
  }
}

function whoamiPath(): string {
  const root = process.env.SystemRoot;
  if (root === undefined || !path.isAbsolute(root)) throw new UserSidError('SYSTEMROOT_MISSING');
  return path.join(root, 'System32', 'whoami.exe');
}

function readSid(): Promise<string> {
  return new Promise((resolve, reject) => {
    let exe: string;
    try {
      exe = whoamiPath();
    } catch (e) {
      reject(e instanceof Error ? e : new UserSidError('SYSTEMROOT_MISSING'));
      return;
    }
    execFile(
      exe,
      ['/user', '/fo', 'csv', '/nh'],
      { windowsHide: true, timeout: 10_000, encoding: 'utf8', maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err) {
          const code = (err as NodeJS.ErrnoException).code;
          reject(new UserSidError(typeof code === 'string' ? code : 'WHOAMI_FAILED'));
          return;
        }
        const sid = parseWhoamiSid(stdout);
        if (sid === null) reject(new UserSidError('WHOAMI_OUTPUT'));
        else resolve(sid);
      },
    );
  });
}

let cached: Promise<string> | null = null;

/** SID of the user running this process. Cached on success; a failure is retried on the next call. */
export function getCurrentUserSid(): Promise<string> {
  if (cached === null) {
    const p = readSid();
    cached = p;
    p.catch(() => {
      if (cached === p) cached = null;
    });
  }
  return cached;
}
