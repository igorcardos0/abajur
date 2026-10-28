// Debugging and sandbox-weakening command-line switches (SEC-011 / SR-086). Pure module: the caller passes
// `process.argv`, `app.isPackaged` and `app.commandLine.hasSwitch`, so it is testable without Electron.
// SEC-036 (O3-CORR ciclo 1, authored by lead-infra, fixed by lead-backend): Chromium on Windows reads a switch with
// any of the prefixes `--`, `-` and `/`, so all three are recognised; the parsed command line of Chromium is asked
// too (`hasSwitch`), and the packaged app closes DevTools if they ever open (`devtools-opened`).
// SEC-053 (O4-IN-02.1): this JS check runs AFTER Node has parsed its own options, so for the `--inspect*` family it is
// only a second line: Node opens the inspector (and `-brk` stops at the first line, before this code ever runs). The
// effective fix is the fuse `EnableNodeCliInspectArguments` OFF in the release build (SR-134,
// apps/desktop/electron-builder.config.mjs), which makes Electron ignore those options altogether.
// GT-18: the packaged TEST build (TEST_BUILD, src/main/build-mode.ts) lets exactly `inspect` and `remote-debugging-port`
// through, the two switches `_electron.launch` of Playwright adds (`--inspect=0 --remote-debugging-port=0`); its fuse
// `EnableNodeCliInspectArguments` is ON for the same reason. Everything else stays refused there too.
import { TEST_BUILD } from './build-mode.ts';

/** Switch names (without the leading dashes, lower case) that open a debugging channel or weaken Chromium. */
const FORBIDDEN_SWITCHES: ReadonlySet<string> = new Set([
  'inspect',
  'inspect-brk',
  'inspect-port',
  'inspect-publish-uid',
  // SEC-053: Electron 45 hands both to Node. Listed for completeness only: the real fix is the fuse
  // `EnableNodeCliInspectArguments` OFF (SR-134), because Node acts on them before this check runs.
  'inspect-brk-node',
  'inspect-wait',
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
 * The only switches the packaged TEST build accepts (GT-18): what `_electron.launch` of Playwright adds
 * (`--inspect=0 --remote-debugging-port=0`, checked in playwright-core 1.64.1). Never `inspect-brk*`, `inspect-port`,
 * `remote-debugging-pipe`, `no-sandbox`, `js-flags`...
 */
export const TEST_BUILD_ALLOWED_SWITCHES: ReadonlySet<string> = new Set([
  'inspect',
  'remote-debugging-port',
]);

/**
 * Switches that must abort the start. Only the packaged app refuses them: the E2E suite and the smoke run the
 * unpackaged app (Playwright adds `--remote-debugging-port`), and DevTools stays disabled in production
 * (`devTools: false` in window.ts). Complements the fuses of the packager (SR-134, task O4). In the packaged TEST build
 * (`testBuild`, default {@link TEST_BUILD}) the two switches of {@link TEST_BUILD_ALLOWED_SWITCHES} are let through.
 */
export function refusedSwitches(
  argv: readonly string[],
  isPackaged: boolean,
  hasSwitch?: (name: string) => boolean,
  testBuild: boolean = TEST_BUILD,
): string[] {
  if (!isPackaged) return [];
  const found = findForbiddenSwitches(argv);
  // `app.commandLine.hasSwitch`: what Chromium itself parsed (also a switch appended by the app or a launcher).
  if (hasSwitch !== undefined) {
    for (const name of FORBIDDEN_SWITCHES)
      if (!found.includes(name) && hasSwitch(name)) found.push(name);
  }
  return testBuild ? found.filter((name) => !TEST_BUILD_ALLOWED_SWITCHES.has(name)) : found;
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
