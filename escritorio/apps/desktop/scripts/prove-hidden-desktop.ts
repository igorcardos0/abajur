// Proof of the hidden-desktop helper (task O4-IN-02.2, item 3), BEFORE it is trusted with the real exe. It starts a
// harmless program that opens a window (a PowerShell MessageBox) on the hidden desktop and checks, by EnumWindows +
// IsWindowVisible on the USER's desktop, that the window never appears there; then a short self-exiting program to
// confirm stdout/stderr capture, the exit code and the timeout path. Prints PASS/FAIL; exit 1 on any failure.
//
//   pnpm --filter @escritorio/desktop exec node scripts/prove-hidden-desktop.ts
import os from 'node:os';
import path from 'node:path';

import { buildHelper, cleanupHelper, runOnHiddenDesktop, windowsOf } from './lib/hidden-desktop.ts';

const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = ''): void => {
  checks.push({ name, ok, detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  (${detail})`}\n`);
};

const WIN_PS = path.join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);

try {
  buildHelper();
  check('helper compiled (Add-Type console exe)', true);

  // 1. A MessageBox on the hidden desktop. It blocks until killed, so a short timeout then taskkill /T /F.
  const boxScript =
    "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show('esc-hidden-proof')";
  const before = windowsOf(['powershell.exe']).filter((w) => w.visible).length;
  const box = runOnHiddenDesktop({
    exe: WIN_PS,
    args: ['-NoProfile', '-NonInteractive', '-Command', boxScript],
    cwd: os.tmpdir(),
    timeoutMs: 4000,
  });
  check(
    'MessageBox process launched on the hidden desktop',
    box.launched,
    `pid ${String(box.pid)}`,
  );
  check(
    'no visible window of that process reached the user desktop (helper EnumWindows)',
    box.violations.length === 0,
    box.violations.map((v) => `${v.image}/${v.className}`).join(', '),
  );
  // Independent confirmation from this process: no new visible powershell window on the user's desktop.
  const after = windowsOf(['powershell.exe']).filter((w) => w.visible).length;
  check(
    'no new visible powershell window on the user desktop (independent EnumWindows)',
    after <= before,
    `${String(before)} -> ${String(after)}`,
  );
  check(
    'the blocking MessageBox was killed at the timeout',
    box.timedOut,
    `exit ${String(box.exitCode)}`,
  );

  // 2. A program that prints and exits: stdout/stderr capture and the exit code.
  const echo = runOnHiddenDesktop({
    exe: WIN_PS,
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "[Console]::Out.Write('OUT-OK'); [Console]::Error.Write('ERR-OK'); exit 7",
    ],
    cwd: os.tmpdir(),
    timeoutMs: 15000,
  });
  check(
    'short program exited by itself (not the timeout)',
    echo.launched && !echo.timedOut,
    `exit ${String(echo.exitCode)}`,
  );
  check('exit code captured', echo.exitCode === 7, String(echo.exitCode));
  check(
    'stdout captured',
    echo.stdout.includes('OUT-OK'),
    JSON.stringify(echo.stdout.slice(0, 40)),
  );
  check(
    'stderr captured',
    echo.stderr.includes('ERR-OK'),
    JSON.stringify(echo.stderr.slice(0, 40)),
  );
} finally {
  cleanupHelper();
}

const failed = checks.filter((c) => !c.ok);
process.stdout.write(
  `\n${failed.length === 0 ? 'OK' : 'FAILED'}: ${String(checks.length - failed.length)}/${String(checks.length)} checks\n`,
);
process.exit(failed.length === 0 ? 0 : 1);
