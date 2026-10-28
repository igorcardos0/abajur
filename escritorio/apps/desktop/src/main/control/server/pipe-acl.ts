// Restricts the DACL of the control pipe to the current user only (REC-02). Node's `net` cannot pass
// SECURITY_ATTRIBUTES, so the path validated on this machine is: open the pipe as a client from Windows PowerShell 5.1
// (.NET Framework) with ChangePermissions and call SetAccessControl with a protected DACL holding one ACE
// (user SID, FullControl). The DACL belongs to the pipe, so instances created afterwards inherit it.
//
// The PowerShell connection reaches the server as a connection that never sends HELLO (closed by the server as a normal
// close or `hello-timeout`). Values reach the script through environment variables, never interpolated, and are
// validated by regex first. Failures return a code; nothing here throws or logs.
import { execFile } from 'node:child_process';
import path from 'node:path';

import { shortPipeName } from './pipe-name.ts';
import { isValidSid } from './user-sid.ts';

export interface AclResult {
  readonly applied: boolean;
  readonly code?: string;
}

const ENV_PIPE = 'ESCRITORIO_ACL_PIPE';
const ENV_SID = 'ESCRITORIO_ACL_SID';
/** PowerShell 5.1 cold start is ~0.5–1.5 s here, but takes far longer on a loaded machine. */
const DEFAULT_TIMEOUT_MS = 30_000;

const OPEN = `$c = New-Object System.IO.Pipes.NamedPipeClientStream('.', $env:${ENV_PIPE}, [System.IO.Pipes.PipeAccessRights]'ReadData,WriteData,ReadPermissions,ChangePermissions', [System.IO.Pipes.PipeOptions]::None, [System.Security.Principal.TokenImpersonationLevel]::Identification, [System.IO.HandleInheritability]::None)
  $c.Connect(2000)`;

const RESTRICT_SCRIPT = `$ErrorActionPreference = 'Stop'
try {
  ${OPEN}
  try {
    $s = New-Object System.IO.Pipes.PipeSecurity
    $s.SetAccessRuleProtection($true, $false)
    $id = New-Object System.Security.Principal.SecurityIdentifier($env:${ENV_SID})
    $r = New-Object System.IO.Pipes.PipeAccessRule($id, [System.IO.Pipes.PipeAccessRights]::FullControl, [System.Security.AccessControl.AccessControlType]::Allow)
    $s.AddAccessRule($r)
    $c.SetAccessControl($s)
  } finally { $c.Dispose() }
  [Console]::Out.Write('ok')
} catch {
  $e = $_.Exception; while ($e.InnerException -ne $null) { $e = $e.InnerException }
  [Console]::Out.Write('err:' + $e.GetType().Name); exit 3
}`;

const SDDL_SCRIPT = `$ErrorActionPreference = 'Stop'
try {
  ${OPEN}
  try { $d = $c.GetAccessControl().GetSecurityDescriptorSddlForm('Owner,Access') } finally { $c.Dispose() }
  [Console]::Out.Write('sddl:' + $d)
} catch {
  $e = $_.Exception; while ($e.InnerException -ne $null) { $e = $e.InnerException }
  [Console]::Out.Write('err:' + $e.GetType().Name); exit 3
}`;

function powershellPath(): string | null {
  const root = process.env.SystemRoot;
  if (root === undefined || !path.isAbsolute(root)) return null;
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/** Exception type name → short stable code (only letters survive; never a message). */
function codeFromPs(out: string): string {
  const m = /^err:([A-Za-z]{1,64})/.exec(out);
  const type = m?.[1];
  switch (type) {
    case undefined:
      return 'PS_FAILED';
    case 'TimeoutException':
      return 'CONNECT_TIMEOUT';
    case 'UnauthorizedAccessException':
      return 'ACCESS_DENIED';
    case 'IOException':
      return 'PIPE_IO';
    default:
      return `PS_${type.replace(/Exception$/, '').toUpperCase()}`;
  }
}

interface PsRun {
  readonly ok: boolean;
  readonly out: string;
  readonly code?: string;
}

function runPs(script: string, env: Record<string, string>, timeoutMs: number): Promise<PsRun> {
  const exe = powershellPath();
  if (exe === null) return Promise.resolve({ ok: false, out: '', code: 'SYSTEMROOT_MISSING' });
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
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
          encoded,
        ],
        {
          windowsHide: true,
          timeout: timeoutMs,
          killSignal: 'SIGKILL',
          encoding: 'utf8',
          maxBuffer: 64 * 1024,
          env: { ...process.env, ...env },
        },
        (err, stdout) => {
          const out = stdout.trim();
          if (!err) {
            resolve({ ok: true, out });
            return;
          }
          const e = err as NodeJS.ErrnoException & { killed?: boolean };
          if (e.code === 'ENOENT') resolve({ ok: false, out, code: 'POWERSHELL_MISSING' });
          else if (e.killed === true) resolve({ ok: false, out, code: 'TIMEOUT' });
          else resolve({ ok: false, out, code: codeFromPs(out) });
        },
      );
    } catch {
      resolve({ ok: false, out: '', code: 'SPAWN_FAILED' });
    }
  });
}

export function restrictPipeToUser(
  pipeName: string,
  sid: string,
  opts?: { readonly timeoutMs?: number },
): Promise<AclResult> {
  const short = shortPipeName(pipeName);
  if (short === null) return Promise.resolve({ applied: false, code: 'INVALID_PIPE_NAME' });
  if (!isValidSid(sid)) return Promise.resolve({ applied: false, code: 'INVALID_SID' });
  return runPs(
    RESTRICT_SCRIPT,
    { [ENV_PIPE]: short, [ENV_SID]: sid },
    opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  ).then((r) =>
    r.ok && r.out === 'ok' ? { applied: true } : { applied: false, code: r.code ?? 'PS_OUTPUT' },
  );
}

/** `O:…D:…` of the pipe (owner + DACL), for tests and diagnostics. Null on any failure. */
export function readPipeSddl(
  pipeName: string,
  opts?: { readonly timeoutMs?: number },
): Promise<string | null> {
  const short = shortPipeName(pipeName);
  if (short === null) return Promise.resolve(null);
  return runPs(SDDL_SCRIPT, { [ENV_PIPE]: short }, opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS).then(
    (r) => (r.ok && r.out.startsWith('sddl:') ? r.out.slice('sddl:'.length) : null),
  );
}
