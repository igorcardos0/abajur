// Debugging and sandbox-weakening command-line switches (SEC-011 / SR-086). Pure module: the caller passes
// `process.argv`, `app.isPackaged` and `app.commandLine.hasSwitch`, so it is testable without Electron.
// SEC-036 (O3-CORR ciclo 1, authored by lead-infra, fixed by lead-backend): Chromium on Windows reads a switch with
// any of the prefixes `--`, `-` and `/`, so all three are recognised; the parsed command line of Chromium is asked
// too (`hasSwitch`), and the packaged app closes DevTools if they ever open (`devtools-opened`).

/** Switch names (without the leading dashes, lower case) that open a debugging channel or weaken Chromium. */
const FORBIDDEN_SWITCHES: ReadonlySet<string> = new Set([
  'inspect',
  'inspect-brk',
  'inspect-port',
  'inspect-publish-uid',
  'debug',
  'debug-brk',
  'debug-port',
  'remote-debugging-port',
  'remote-debugging-pipe',
  'remote-debugging-address',
  'remote-allow-origins',
  'no-sandbox',
  'disable-gpu-sandbox',
  'disable-setuid-sandbox',
  'disable-web-security',
  'allow-running-insecure-content',
  'ignore-certificate-errors',
  'js-flags',
  'enable-logging',
  'unsafely-treat-insecure-origin-as-secure',
  'host-rules',
  'host-resolver-rules',
  'proxy-server',
  'proxy-pac-url',
  'load-extension',
]);

/**
 * Name of the switch an argument stands for (`--Inspect=9229`, `-inspect`, `/inspect` -> `inspect`), or undefined if
 * it is not one. The three prefixes are the ones Chromium accepts on Windows (`base::CommandLine`).
 */
function switchName(arg: string): string | undefined {
  const match = /^(?:--|-|\/)([A-Za-z][A-Za-z0-9-]*)(?:[=:].*)?$/.exec(arg);
  return match?.[1]?.toLowerCase();
}

/** The forbidden switches present in `argv` (names only, never values), in order of appearance. */
export function findForbiddenSwitches(argv: readonly string[]): string[] {
  const found: string[] = [];
  for (const arg of argv) {
    const name = switchName(arg);
    if (name !== undefined && FORBIDDEN_SWITCHES.has(name)) found.push(name);
  }
  return found;
}

/**
 * Switches that must abort the start. Only the packaged app refuses them: the E2E suite and the smoke run the
 * unpackaged app (Playwright adds `--remote-debugging-port`), and DevTools stays disabled in production
 * (`devTools: false` in window.ts). Complements the fuses of the packager (SR-134, task O4).
 */
export function refusedSwitches(
  argv: readonly string[],
  isPackaged: boolean,
  hasSwitch?: (name: string) => boolean,
): string[] {
  if (!isPackaged) return [];
  const found = findForbiddenSwitches(argv);
  // `app.commandLine.hasSwitch`: what Chromium itself parsed (also a switch appended by the app or a launcher).
  if (hasSwitch !== undefined) {
    for (const name of FORBIDDEN_SWITCHES)
      if (!found.includes(name) && hasSwitch(name)) found.push(name);
  }
  return found;
}

/** The part of a WebContents that {@link guardDevTools} needs (Electron's `WebContents` satisfies it). */
export interface DevToolsHost {
  on(event: 'devtools-opened', listener: () => void): unknown;
  closeDevTools(): void;
}

/**
 * SR-086: in the packaged app DevTools never stay open (`devTools: false` already disables them; this closes them if
 * some path opens them anyway). Returns whether the guard was installed.
 */
export function guardDevTools(contents: DevToolsHost, isPackaged: boolean): boolean {
  if (!isPackaged) return false;
  contents.on('devtools-opened', () => {
    console.warn('[security] DevTools closed (packaged app)');
    contents.closeDevTools();
  });
  return true;
}
