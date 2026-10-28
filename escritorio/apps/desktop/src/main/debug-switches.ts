// Debugging and sandbox-weakening command-line switches (SEC-011 / SR-086). Pure module: the caller passes
// `process.argv` and `app.isPackaged`, so it is testable without Electron.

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

/** Name of the switch an argument stands for (`--Inspect=9229` -> `inspect`), or undefined if it is not one. */
function switchName(arg: string): string | undefined {
  const match = /^(?:--|\/)([A-Za-z][A-Za-z0-9-]*)(?:[=:].*)?$/.exec(arg);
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
export function refusedSwitches(argv: readonly string[], isPackaged: boolean): string[] {
  return isPackaged ? findForbiddenSwitches(argv) : [];
}
