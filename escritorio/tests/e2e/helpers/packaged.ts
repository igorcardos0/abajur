// The PACKAGED app for the hardening specs of SR-086 / SR-134 / SR-164 (EL-13, EL-14): where its executable is, what its fuses
// say and how to probe the debugging port. Pure functions (no Playwright, no Electron), tested by packaged.test.ts.
//
// Which executable: the RELEASE flavour (`Abajur.exe`, fuse EnableNodeCliInspectArguments OFF). The test flavour
// (`Abajur Teste.exe`, GT-18) has that fuse ON on purpose, so `--inspect-brk` is not closed there and must not be used for this.
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export const PACKAGED_EXE_VARIABLE = 'E2E_PACKAGED_EXE';

/** Where `pnpm dist` puts the release flavour (apps/desktop/scripts/dist.ts). */
export function defaultPackagedExe(repoRoot: string): string {
  return path.join(repoRoot, 'apps', 'desktop', 'release', 'release', 'win-unpacked', 'Abajur.exe');
}

export interface PackagedLookup {
  /** The executable, or null when there is none. */
  readonly exe: string | null;
  /** Why there is none (for NAO_DISPONIVEL), or null. */
  readonly reason: string | null;
}

/** `E2E_PACKAGED_EXE` first, then the default place. Never builds anything. */
export function findPackagedExe(
  repoRoot: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  exists: (file: string) => boolean = existsSync,
): PackagedLookup {
  const fromEnv = env[PACKAGED_EXE_VARIABLE]?.trim();
  const candidate =
    fromEnv !== undefined && fromEnv !== '' ? fromEnv : defaultPackagedExe(repoRoot);
  if (/teste\.exe$/iu.test(candidate)) {
    return {
      exe: null,
      reason: `${candidate} is the TEST flavour (fuse EnableNodeCliInspectArguments is ON there); use the release flavour`,
    };
  }
  if (exists(candidate)) return { exe: candidate, reason: null };
  return {
    exe: null,
    reason: `no packaged app at ${candidate} (build it with "pnpm dist", task O4-IN-02, or set ${PACKAGED_EXE_VARIABLE})`,
  };
}

/** SR-134: the fuses of the release build, as `@electron/fuses read` names them. */
export const EXPECTED_FUSES: Readonly<Record<string, 'Enabled' | 'Disabled'>> = {
  RunAsNode: 'Disabled',
  EnableCookieEncryption: 'Enabled',
  EnableNodeOptionsEnvironmentVariable: 'Disabled',
  EnableNodeCliInspectArguments: 'Disabled',
  EnableEmbeddedAsarIntegrityValidation: 'Enabled',
  OnlyLoadAppFromAsar: 'Enabled',
  LoadBrowserProcessSpecificV8Snapshot: 'Disabled',
  GrantFileProtocolExtraPrivileges: 'Disabled',
  WasmTrapHandlers: 'Enabled',
};

/** Parses the output of `electron-fuses read --app <exe>` (`  RunAsNode is Disabled`). */
export function parseFuses(output: string): Record<string, 'Enabled' | 'Disabled'> {
  const fuses: Record<string, 'Enabled' | 'Disabled'> = {};
  for (const line of output.split(/\r?\n/u)) {
    const match = /^\s*([A-Za-z0-9]+) is (Enabled|Disabled)\b/u.exec(line);
    if (match?.[1] !== undefined && (match[2] === 'Enabled' || match[2] === 'Disabled')) {
      fuses[match[1]] = match[2];
    }
  }
  return fuses;
}

/** The fuses that differ from SR-134 (a missing one counts), as `Name: want X, got Y`. */
export function fuseViolations(actual: Readonly<Record<string, string>>): string[] {
  return Object.entries(EXPECTED_FUSES)
    .filter(([name, want]) => actual[name] !== want)
    .map(([name, want]) => `${name}: want ${want}, got ${actual[name] ?? 'absent'}`);
}

/** The switches SR-086 / EL-13 want refused at start (the app must exit with code 1 before any window). */
export const REFUSED_SWITCHES: readonly { readonly arg: string; readonly port: number | null }[] = [
  { arg: '--inspect-brk=9229', port: 9229 },
  { arg: '--inspect-brk-node=9229', port: 9229 },
  { arg: '--inspect=9229', port: 9229 },
  { arg: '--inspect-wait=9229', port: 9229 },
  { arg: '--remote-debugging-port=9229', port: 9229 },
  { arg: '--remote-debugging-pipe', port: null },
  { arg: '--js-flags=--expose-gc', port: null },
  { arg: '--no-sandbox', port: null },
  { arg: '--disable-web-security', port: null },
];

/** True when something accepts TCP connections on 127.0.0.1:`port` (the debugger would). */
export function portAccepts(port: number, timeoutMs = 300): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (open: boolean): void => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => {
      done(false);
    });
    socket.once('connect', () => {
      done(true);
    });
    socket.once('error', () => {
      done(false);
    });
  });
}
