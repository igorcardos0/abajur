// Runs a program on a hidden Win32 desktop so the installer smoke (task O4-IN-02.2) can open the hardened PRODUCTION
// exe without any window ever reaching the user's screen. The user's rule is: no visible window, ever. The release
// build ignores the test switches (it would show its real window), the SR-086 switch refusal pops a `dialog.showErrorBox`
// before exiting, and a tampered asar can crash the process and spawn a Windows Error Reporting window. All of those
// land on a throwaway desktop that is never shown and closed at the end.
//
// How: a small C# program (scripts/lib/hidden-desktop.cs), compiled once per run with Windows PowerShell
// `Add-Type -OutputType ConsoleApplication` (the .NET Framework csc that ships with Windows; no download), run by Node
// with windowsHide so its own console never flashes. It creates a desktop with a random name (CreateDesktop), starts
// the command with STARTUPINFO.lpDesktop pointing at it and SetErrorMode(SEM_FAILCRITICALERRORS|SEM_NOGPFAULTERRORBOX)
// so error and crash dialogs are suppressed, captures stdout/stderr to files, enforces a timeout (taskkill /T /F of the
// whole tree), and closes the desktop. While the child runs it also checks, by EnumWindows + GetWindowThreadProcessId +
// IsWindowVisible, that no VISIBLE top-level window on the USER's desktop belongs to the child's process tree or to
// WerFault; any such window is reported as a violation. Window titles are never read.
//
// `windows()` is the same EnumWindows check on demand, used to prove (before any real exe) that a deliberate MessageBox
// started on the hidden desktop never appears on the user's desktop.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HELPER_SOURCE = path.join(import.meta.dirname, 'hidden-desktop.cs');
/** Windows PowerShell (not pwsh): `Add-Type -OutputType ConsoleApplication` uses the .NET Framework csc. */
const WIN_POWERSHELL = path.join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);

export interface HiddenRunRequest {
  /** Absolute path of the executable to start. */
  readonly exe: string;
  /** Arguments (quoted by the helper with the standard CommandLineToArgvW rules). */
  readonly args: readonly string[];
  /** Working directory of the child (must exist). */
  readonly cwd: string;
  /** Environment of the child; when omitted the helper inherits the current one. */
  readonly env?: Readonly<Record<string, string>>;
  /** Hard timeout in ms; at the deadline the whole process tree is killed. */
  readonly timeoutMs: number;
}

/** A top-level window seen on the user's desktop (never its title). */
export interface WindowInfo {
  readonly pid: number;
  readonly image: string;
  readonly visible: boolean;
  readonly className: string;
}

export interface HiddenRunResult {
  readonly launched: boolean;
  readonly pid: number | null;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
  /** Visible top-level windows on the user's desktop owned by the child tree or WerFault (should be empty). */
  readonly violations: readonly WindowInfo[];
  /** Processes the helper observed in the tree (pid + image name), for the evidence file. */
  readonly processes: readonly { readonly pid: number; readonly image: string }[];
  readonly error?: string;
}

let compiledExe: string | undefined;

/** Compiles the C# helper once per Node process into a temporary folder; returns the exe path. */
export function buildHelper(): string {
  if (compiledExe !== undefined && existsSync(compiledExe)) return compiledExe;
  if (!existsSync(WIN_POWERSHELL)) {
    throw new Error(
      `Windows PowerShell not found at ${WIN_POWERSHELL}: cannot compile the hidden-desktop helper`,
    );
  }
  const dir = path.join(
    os.tmpdir(),
    `esc-hidden-${String(process.pid)}-${Date.now().toString(36)}`,
  );
  mkdirSync(dir, { recursive: true });
  const exe = path.join(dir, 'esc-hidden-desktop.exe');
  const source = readFileSync(HELPER_SOURCE, 'utf8');
  const sourceFile = path.join(dir, 'helper.cs');
  writeFileSync(sourceFile, source, 'utf8');
  // Add-Type compiles helper.cs to a console exe. -OutputAssembly names the exe; windowsHide keeps PowerShell silent.
  const script = `$ErrorActionPreference='Stop'; Add-Type -Path ${JSON.stringify(sourceFile)} -OutputType ConsoleApplication -OutputAssembly ${JSON.stringify(exe)}`;
  const built = spawnSync(
    WIN_POWERSHELL,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { encoding: 'utf8', windowsHide: true, timeout: 120_000 },
  );
  if (!existsSync(exe)) {
    throw new Error(
      `could not compile the hidden-desktop helper (Add-Type):\n${built.stdout}\n${built.stderr}`,
    );
  }
  compiledExe = exe;
  return exe;
}

/** Discards the compiled helper (call in a finally if you want nothing left behind). */
export function cleanupHelper(): void {
  if (compiledExe === undefined) return;
  rmSync(path.dirname(compiledExe), {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
  compiledExe = undefined;
}

/** Runs `request` on a hidden desktop and returns what happened. The helper never opens a window of its own. */
export function runOnHiddenDesktop(request: HiddenRunRequest): HiddenRunResult {
  const helper = buildHelper();
  const work = path.join(
    os.tmpdir(),
    `esc-hidden-run-${String(process.pid)}-${Date.now().toString(36)}`,
  );
  mkdirSync(work, { recursive: true });
  const requestFile = path.join(work, 'request.json');
  const resultFile = path.join(work, 'result.json');
  const stdoutFile = path.join(work, 'stdout.txt');
  const stderrFile = path.join(work, 'stderr.txt');
  writeFileSync(
    requestFile,
    JSON.stringify({
      exe: request.exe,
      args: request.args,
      cwd: request.cwd,
      env: request.env ?? null,
      timeoutMs: request.timeoutMs,
      stdoutFile,
      stderrFile,
    }),
    'utf8',
  );
  try {
    execFileSync(helper, ['run', requestFile, resultFile], {
      windowsHide: true,
      timeout: request.timeoutMs + 60_000,
      stdio: 'ignore',
    });
  } catch {
    // The helper writes the result file even on a non-zero exit; fall through to read it.
  }
  const result = existsSync(resultFile)
    ? (JSON.parse(readFileSync(resultFile, 'utf8')) as Omit<HiddenRunResult, 'stdout' | 'stderr'>)
    : {
        launched: false,
        pid: null,
        exitCode: null,
        timedOut: false,
        violations: [],
        processes: [],
        error: 'the helper wrote no result',
      };
  const read = (file: string): string => {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      return '';
    }
  };
  const out: HiddenRunResult = { ...result, stdout: read(stdoutFile), stderr: read(stderrFile) };
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return out;
}

/**
 * Starts `request` on a hidden desktop WITHOUT blocking, so the caller can probe the child while it runs (SEC-053).
 * Returns a promise that resolves to the parsed result when it finishes (the helper enforces `request.timeoutMs` and
 * kills the tree, then writes the result) and `readOutput()`, the child's stdout + stderr so far (the helper hands the
 * child file handles opened with read sharing, so they can be read while it writes; '' once the run is over).
 */
export function runOnHiddenDesktopAsync(request: HiddenRunRequest): {
  readonly done: Promise<HiddenRunResult>;
  readonly readOutput: () => string;
} {
  const helper = buildHelper();
  const work = path.join(
    os.tmpdir(),
    `esc-hidden-run-${String(process.pid)}-${Date.now().toString(36)}`,
  );
  mkdirSync(work, { recursive: true });
  const requestFile = path.join(work, 'request.json');
  const resultFile = path.join(work, 'result.json');
  const stdoutFile = path.join(work, 'stdout.txt');
  const stderrFile = path.join(work, 'stderr.txt');
  writeFileSync(
    requestFile,
    JSON.stringify({
      exe: request.exe,
      args: request.args,
      cwd: request.cwd,
      env: request.env ?? null,
      timeoutMs: request.timeoutMs,
      stdoutFile,
      stderrFile,
    }),
    'utf8',
  );
  const child = spawn(helper, ['run', requestFile, resultFile], {
    windowsHide: true,
    stdio: 'ignore',
  });
  const done = new Promise<HiddenRunResult>((resolve) => {
    child.on('exit', () => {
      const read = (file: string): string => {
        try {
          return readFileSync(file, 'utf8');
        } catch {
          return '';
        }
      };
      const base = existsSync(resultFile)
        ? (JSON.parse(readFileSync(resultFile, 'utf8')) as Omit<
            HiddenRunResult,
            'stdout' | 'stderr'
          >)
        : {
            launched: false,
            pid: null,
            exitCode: null,
            timedOut: false,
            violations: [],
            processes: [],
            error: 'the helper wrote no result',
          };
      const out: HiddenRunResult = { ...base, stdout: read(stdoutFile), stderr: read(stderrFile) };
      rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      resolve(out);
    });
  });
  const readOutput = (): string => {
    let text = '';
    for (const file of [stdoutFile, stderrFile]) {
      try {
        text += readFileSync(file, 'utf8');
      } catch {
        // not created yet, or the run is over (work folder removed)
      }
    }
    return text;
  };
  return { done, readOutput };
}

/** Top-level windows on the USER's desktop owned by a process whose image name is in `images` (visible or not). */
export function windowsOf(images: readonly string[]): WindowInfo[] {
  const helper = buildHelper();
  const output = execFileSync(helper, ['windows', images.join(',')], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20_000,
  });
  return JSON.parse(output.trim() === '' ? '[]' : output.trim()) as WindowInfo[];
}
