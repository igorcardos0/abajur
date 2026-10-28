// The control utilityProcess checks ITS OWN token before it listens (O2-BE-03d, SEC-008, controle-pipe.md v0.3 §4
// step 4 and "Requisitos do servidor real" (b)). The client refuses a server whose token is below Medium integrity or
// inside an AppContainer (`server-integrity-low` / `server-appcontainer`); a server like that would also be the one a
// sandboxed process of the same user could impersonate. So the host never starts in that case: it posts
// `{ type: 'status', server: 'failed', code: 'token_refused' }` and exits with EXIT_TOKEN_REFUSED (the main does not
// restart: the same token would come back). A failed query refuses too (fail closed).
//
// How: Windows PowerShell 5.1 with `Add-Type` (P/Invoke, no native addon) opens THIS process by PID
// (`OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)` → `OpenProcessToken(TOKEN_QUERY)` → `TokenIntegrityLevel`,
// `TokenIsAppContainer`), the same reads the Rust client does (`hook-common/src/win.rs`, `inspect_process`). The PID
// reaches the script through an environment variable; the script prints `ok:<rid hex>:<0|1>` or `err:<code>`.
import { execFile } from 'node:child_process';
import path from 'node:path';

import { EXIT_TOKEN_REFUSED, HostStatusSchema } from './port-protocol.ts';

/** `SECURITY_MANDATORY_MEDIUM_RID` (winnt.h). */
export const MEDIUM_INTEGRITY_RID = 0x2000;
export const TOKEN_REFUSED_CODE = 'token_refused';

export interface TokenFacts {
  /** Last sub-authority of the label SID (0x1000 Low, 0x2000 Medium, 0x3000 High, 0x4000 System…). */
  readonly integrityRid: number;
  readonly appContainer: boolean;
}

export type TokenCheckResult =
  | { readonly ok: true; readonly facts: TokenFacts }
  | { readonly ok: false; readonly code: 'integrity_low' | 'app_container' | 'query_failed' };

export type TokenChecker = () => Promise<TokenCheckResult>;

/** Medium or above, and not an AppContainer. */
export function evaluateToken(facts: TokenFacts): TokenCheckResult {
  if (!Number.isInteger(facts.integrityRid) || facts.integrityRid < 0)
    return { ok: false, code: 'query_failed' };
  if (facts.appContainer) return { ok: false, code: 'app_container' };
  if (facts.integrityRid < MEDIUM_INTEGRITY_RID) return { ok: false, code: 'integrity_low' };
  return { ok: true, facts };
}

const ENV_PID = 'ESCRITORIO_TOKEN_PID';
const DEFAULT_TIMEOUT_MS = 30_000;

const CSHARP = `using System;
using System.Runtime.InteropServices;
public static class EscritorioTokenCheck {
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool GetTokenInformation(IntPtr token, int cls, IntPtr buffer, uint length, out uint returned);
  [DllImport("advapi32.dll")]
  static extern bool IsValidSid(IntPtr sid);
  [DllImport("advapi32.dll")]
  static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
  [DllImport("advapi32.dll")]
  static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);
  [DllImport("kernel32.dll")]
  static extern bool CloseHandle(IntPtr handle);
  const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, TOKEN_QUERY = 0x8;
  const int TokenIntegrityLevel = 25, TokenIsAppContainer = 29;

  public static string Check(uint pid) {
    IntPtr process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (process == IntPtr.Zero) return "err:open_process";
    try {
      IntPtr token;
      if (!OpenProcessToken(process, TOKEN_QUERY, out token)) return "err:open_token";
      try {
        uint need;
        GetTokenInformation(token, TokenIntegrityLevel, IntPtr.Zero, 0, out need);
        if (need == 0 || need > 65536) return "err:label_size";
        IntPtr label = Marshal.AllocHGlobal((int)need);
        try {
          if (!GetTokenInformation(token, TokenIntegrityLevel, label, need, out need)) return "err:label";
          IntPtr sid = Marshal.ReadIntPtr(label);
          if (sid == IntPtr.Zero || !IsValidSid(sid)) return "err:label_sid";
          int count = Marshal.ReadByte(GetSidSubAuthorityCount(sid));
          if (count == 0) return "err:label_sid";
          uint rid = (uint)Marshal.ReadInt32(GetSidSubAuthority(sid, (uint)(count - 1)));
          IntPtr ac = Marshal.AllocHGlobal(4);
          try {
            uint got;
            if (!GetTokenInformation(token, TokenIsAppContainer, ac, 4, out got)) return "err:app_container";
            return "ok:" + rid.ToString("x") + ":" + (Marshal.ReadInt32(ac) != 0 ? "1" : "0");
          } finally { Marshal.FreeHGlobal(ac); }
        } finally { Marshal.FreeHGlobal(label); }
      } finally { CloseHandle(token); }
    } finally { CloseHandle(process); }
  }
}`;

const SCRIPT = `$ErrorActionPreference = 'Stop'
try {
  Add-Type -TypeDefinition @'
${CSHARP}
'@
  $r = [EscritorioTokenCheck]::Check([uint32]$env:${ENV_PID})
  [Console]::Out.Write($r)
  if (-not $r.StartsWith('ok:')) { exit 3 }
} catch {
  [Console]::Out.Write('err:ps'); exit 3
}`;

const ENCODED = Buffer.from(SCRIPT, 'utf16le').toString('base64');

/** `ok:<rid hex>:<0|1>` → facts; anything else → null. */
export function parseTokenOutput(stdout: string): TokenFacts | null {
  const m = /^ok:([0-9a-f]{1,8}):([01])$/.exec(stdout.trim());
  if (m === null) return null;
  return { integrityRid: Number.parseInt(m[1] ?? '', 16), appContainer: m[2] === '1' };
}

export interface OwnTokenOptions {
  /** Default `process.pid`. */
  readonly pid?: number;
  /** Default `process.env.SystemRoot`. */
  readonly systemRoot?: string;
  /** Default: the current environment (in the utility process, the main's allowlist). */
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}

/** Reads the integrity level and AppContainer flag of this process's token (by PID). Never throws. */
export function readOwnToken(opts: OwnTokenOptions = {}): Promise<TokenFacts | null> {
  const pid = opts.pid ?? process.pid;
  const root = opts.systemRoot ?? process.env.SystemRoot;
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0xffffffff) return Promise.resolve(null);
  if (root === undefined || !path.win32.isAbsolute(root)) return Promise.resolve(null);
  const exe = path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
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
          timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          killSignal: 'SIGKILL',
          encoding: 'utf8',
          maxBuffer: 64 * 1024,
          env: { ...(opts.env ?? process.env), [ENV_PID]: String(pid) },
        },
        (error, stdout) => {
          resolve(error === null ? parseTokenOutput(stdout) : null);
        },
      );
    } catch {
      resolve(null);
    }
  });
}

/** The production checker: this process's token, Medium or above and not an AppContainer. */
export async function checkOwnToken(opts: OwnTokenOptions = {}): Promise<TokenCheckResult> {
  const facts = await readOwnToken(opts);
  return facts === null ? { ok: false, code: 'query_failed' } : evaluateToken(facts);
}

export interface TokenGateDeps {
  readonly check: TokenChecker;
  /** Posts on the port to the main (validated against HostStatusSchema first). */
  readonly post: (message: unknown) => void;
  readonly exit: (code: number) => void;
  /** Starts the control host (only reached when the token passes). */
  readonly start: () => void;
  /** Delay between the refusal status and the exit, so the port delivers the status first (default 200 ms). */
  readonly exitDelayMs?: number;
  readonly setTimer?: (fn: () => void, ms: number) => void;
}

/**
 * Runs the token check, then either `start()` or the refusal: status `failed`/`token_refused` on the port and
 * `exit(EXIT_TOKEN_REFUSED)`. A checker that throws counts as a failed query. Never throws.
 */
export async function runTokenGate(deps: TokenGateDeps): Promise<TokenCheckResult> {
  let result: TokenCheckResult;
  try {
    result = await deps.check();
  } catch {
    result = { ok: false, code: 'query_failed' };
  }
  if (result.ok) {
    deps.start();
    return result;
  }
  const status = { type: 'status', server: 'failed', code: TOKEN_REFUSED_CODE } as const;
  try {
    if (HostStatusSchema.safeParse(status).success) deps.post(status);
  } catch {
    // The exit code alone still tells the main (NO_RESTART_EXIT_CODES).
  }
  const setTimer =
    deps.setTimer ??
    ((fn: () => void, ms: number) => {
      setTimeout(fn, ms);
    });
  setTimer(() => {
    deps.exit(EXIT_TOKEN_REFUSED);
  }, deps.exitDelayMs ?? 200);
  return result;
}
