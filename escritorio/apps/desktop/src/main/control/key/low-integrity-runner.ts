// TEST SUPPORT ONLY (never imported by production code): runs a program with a LOW-integrity copy of the current
// token, to reproduce SEC-008 for real (a Low process of the same user against the key file and the token check).
// Windows PowerShell 5.1 + Add-Type: OpenProcessToken → DuplicateTokenEx → SetTokenInformation(TokenIntegrityLevel,
// S-1-16-4096) → CreateProcessAsUserW(CREATE_NO_WINDOW) → wait → exit code. Lowering the integrity of a copy of our
// own token needs no privilege (the documented "low integrity process" sample). The child inherits the environment of
// the PowerShell process (the `env` given here). No window, absolute paths, timeout.
import { execFile } from 'node:child_process';
import path from 'node:path';

const ENV_APP = 'ESCRITORIO_LOW_APP';
const ENV_CMD = 'ESCRITORIO_LOW_CMD';

const CSHARP = `using System;
using System.Runtime.InteropServices;
using System.Text;
public static class EscritorioLowRun {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct STARTUPINFO {
    public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  [StructLayout(LayoutKind.Sequential)]
  struct TOKEN_MANDATORY_LABEL { public IntPtr Sid; public uint Attributes; }
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr p, uint a, out IntPtr t);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool DuplicateTokenEx(IntPtr t, uint a, IntPtr attrs, int imp, int type, out IntPtr nt);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertStringSidToSidW(string s, out IntPtr sid);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr t, int cls, ref TOKEN_MANDATORY_LABEL info, uint len);
  [DllImport("advapi32.dll")] static extern uint GetLengthSid(IntPtr sid);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateProcessAsUserW(IntPtr t, string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr h, uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);

  public static string Run(string app, string cmdline, uint timeoutMs) {
    IntPtr tok, low, sid;
    // TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ADJUST_DEFAULT
    if (!OpenProcessToken(GetCurrentProcess(), 0x8B, out tok)) return "err:open";
    try {
      // MAXIMUM_ALLOWED, SecurityImpersonation, TokenPrimary
      if (!DuplicateTokenEx(tok, 0x02000000, IntPtr.Zero, 2, 1, out low)) return "err:dup";
      try {
        if (!ConvertStringSidToSidW("S-1-16-4096", out sid)) return "err:sid";
        try {
          TOKEN_MANDATORY_LABEL tml = new TOKEN_MANDATORY_LABEL();
          tml.Sid = sid;
          tml.Attributes = 0x20;
          uint len = (uint)Marshal.SizeOf(typeof(TOKEN_MANDATORY_LABEL)) + GetLengthSid(sid);
          if (!SetTokenInformation(low, 25, ref tml, len)) return "err:set";
          STARTUPINFO si = new STARTUPINFO();
          si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
          PROCESS_INFORMATION pi;
          if (!CreateProcessAsUserW(low, app, new StringBuilder(cmdline), IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, null, ref si, out pi)) {
            return "err:create_" + Marshal.GetLastWin32Error();
          }
          try {
            if (WaitForSingleObject(pi.hProcess, timeoutMs) != 0) { TerminateProcess(pi.hProcess, 1); return "err:timeout"; }
            uint code;
            if (!GetExitCodeProcess(pi.hProcess, out code)) return "err:exit_code";
            return "exit:" + code;
          } finally { CloseHandle(pi.hThread); CloseHandle(pi.hProcess); }
        } finally { LocalFree(sid); }
      } finally { CloseHandle(low); }
    } finally { CloseHandle(tok); }
  }
}`;

function script(timeoutMs: number): string {
  return `$ErrorActionPreference = 'Stop'
try {
  Add-Type -TypeDefinition @'
${CSHARP}
'@
  [Console]::Out.Write([EscritorioLowRun]::Run($env:${ENV_APP}, $env:${ENV_CMD}, ${String(timeoutMs)}))
} catch {
  [Console]::Out.Write('err:ps'); exit 3
}`;
}

export type LowRunResult = { readonly exitCode: number } | { readonly error: string };

/**
 * Runs `app` (absolute path) with the full `commandLine` (argv[0] included, already quoted) at LOW integrity.
 * The child gets `env` (merged over process.env). Resolves the exit code, or an `error` code.
 */
export function runAtLowIntegrity(
  app: string,
  commandLine: string,
  opts: { readonly env?: Record<string, string>; readonly timeoutMs?: number } = {},
): Promise<LowRunResult> {
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  const ps = path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const encoded = Buffer.from(script(timeoutMs), 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFile(
      ps,
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        encoded,
      ],
      {
        windowsHide: true,
        timeout: timeoutMs + 30_000,
        killSignal: 'SIGKILL',
        encoding: 'utf8',
        maxBuffer: 64 * 1024,
        env: { ...process.env, ...opts.env, [ENV_APP]: app, [ENV_CMD]: commandLine },
      },
      (error, stdout) => {
        const out = stdout.trim();
        const m = /^exit:(\d+)$/.exec(out);
        if (m !== null) resolve({ exitCode: Number(m[1]) });
        else
          resolve({
            error: /^err:[a-z_0-9]{1,32}$/.test(out)
              ? out.slice(4)
              : error === null
                ? 'output'
                : 'ps',
          });
      },
    );
  });
}

/** `cmd.exe /d /c type "<file>" >nul 2>nul` at Low integrity: exit 0 = the file was read, non-zero = denied. */
export function lowIntegrityCanRead(file: string): Promise<LowRunResult> {
  if (/["\r\n\0]/.test(file)) return Promise.resolve({ error: 'path' });
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  const cmd = path.win32.join(root, 'System32', 'cmd.exe');
  return runAtLowIntegrity(cmd, `"${cmd}" /d /c type "${file}" >nul 2>nul`);
}
