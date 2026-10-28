// QA-106 (O3-CORR ciclo 2): Windows PowerShell 5.1 started from a PowerShell 7 shell inherits PS7's PSModulePath and
// fails to load Get-Acl/Set-Acl. The product (key-security.ts) and the tests drop the variable before spawning it.
import { execFile } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { windowsPowerShellEnv } from './key-security.ts';

const PS7_PATH =
  String.raw`C:/Users/x/Documents/PowerShell/Modules;C:/Program Files/PowerShell/Modules;C:/Program Files/PowerShell/7/Modules`.replaceAll(
    '/',
    String.fromCharCode(92),
  );

describe('windowsPowerShellEnv (QA-106)', () => {
  it('drops PSModulePath in any case and keeps the rest', () => {
    expect(
      windowsPowerShellEnv(
        { PSModulePath: PS7_PATH, psmodulepath: 'x', PATH: 'p', SystemRoot: 'C:/Windows' },
        { A: '1' },
      ),
    ).toEqual({ PATH: 'p', SystemRoot: 'C:/Windows', A: '1' });
  });

  it.runIf(process.platform === 'win32')(
    'Get-Acl works in Windows PowerShell 5.1 even when the caller has the PSModulePath of PowerShell 7',
    async () => {
      const exe = path.join(
        process.env.SystemRoot ?? 'C:/Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      );
      const script =
        "$ErrorActionPreference='Stop'; [Console]::Out.Write((Get-Acl -LiteralPath $env:SystemRoot).GetType().Name)";
      const out = await new Promise<string>((resolve, reject) => {
        execFile(
          exe,
          ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
          {
            windowsHide: true,
            timeout: 60_000,
            encoding: 'utf8',
            env: windowsPowerShellEnv({ ...process.env, PSModulePath: PS7_PATH }),
          },
          (error, stdout, stderr) => {
            if (error) reject(new Error(`Get-Acl failed: ${stderr}`));
            else resolve(stdout);
          },
        );
      });
      expect(out).toBe('DirectorySecurity');
    },
    90_000,
  );
});
