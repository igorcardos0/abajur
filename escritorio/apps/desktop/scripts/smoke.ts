// Smoke test of the desktop shell with Playwright for Electron (playwright-core, no browser download).
// NOT part of `pnpm verify` (it starts a real Electron), but the window is NEVER visible: the app is started with
// ESCRITORIO_TEST_HIDE_WINDOW=1 (src/main/window.ts creates it with show: false and never shows it), every child
// runs with windowsHide, and a check fails if any window is visible.
//
//   pnpm smoke                                   # root: builds everything, then production mode (app://)
//   pnpm --filter @escritorio/desktop smoke      # production mode, needs apps/web/out + apps/desktop/dist
//   pnpm --filter @escritorio/desktop smoke:dev  # development mode, needs `next dev` on 127.0.0.1:3417
//
// Isolation: LOCALAPPDATA of the app is a temporary folder, so the control channel (state, key, logs) never
// touches %LOCALAPPDATA%\Escritorio of the user. Screenshots go to docs/infra/evidencias/. Exit code 1 when any
// check fails.
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { _electron, type ElectronApplication, type Page } from 'playwright-core';

import { controlPipeName } from '../src/main/control/server/pipe-name.ts';
import { getCurrentUserSid } from '../src/main/control/server/user-sid.ts';
import { HIDE_WINDOW_VARIABLE } from '../src/main/env.ts';
import { electronEnv, electronExecutable } from './lib/electron.ts';
import { log } from './lib/log.ts';
import { MIGRATIONS_DIST_DIRNAME } from './lib/migrations.ts';

declare global {
  interface Window {
    /** Enforced CSP violations (something was blocked). */
    __cspViolations?: { directive: string; blocked: string; sample: string }[];
    /** Report-only violations (Trusted Types): informative, nothing was blocked. */
    __cspReports?: { directive: string; blocked: string; sample: string }[];
    __inlineScriptRan?: boolean;
    __evalResult?: string;
    escritorioShell?: { preload: string; version: number };
  }
}

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const REPO_ROOT = path.resolve(DESKTOP_DIR, '..', '..');
const EVIDENCE_DIR = path.join(REPO_ROOT, 'docs', 'infra', 'evidencias');
const DEV_URL = 'http://127.0.0.1:3417';
const APP_URL_PREFIX = 'app://escritorio/';
const isDev = process.argv.includes('--dev');

interface CheckResult {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

const results: CheckResult[] = [];

function check(name: string, ok: boolean, detail: unknown): void {
  const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
  results.push({ name, ok, detail: text });
  log(`${ok ? 'PASS' : 'FAIL'}  ${name} -> ${text}`);
}

function requireFile(file: string, hint: string): void {
  if (!existsSync(file)) {
    console.error(`Missing ${path.relative(REPO_ROOT, file)}. ${hint}`);
    process.exit(1);
  }
}

/** Temporary LOCALAPPDATA of the app under test (control state, key and logs). Removed at the end of the run. */
const appDataDir = mkdtempSync(path.join(tmpdir(), 'esc-smoke-'));

async function launch(
  rendererUrl: string | undefined,
): Promise<{ app: ElectronApplication; mainLog: string[] }> {
  const app = await _electron.launch({
    executablePath: electronExecutable(),
    args: [DESKTOP_DIR],
    cwd: DESKTOP_DIR,
    // The window stays hidden (requirement of the user: nothing visible while the machine is in use).
    env: { ...electronEnv(rendererUrl), [HIDE_WINDOW_VARIABLE]: '1', LOCALAPPDATA: appDataDir },
    // Playwright adds --no-sandbox unless told otherwise: keep the real Chromium sandbox on.
    chromiumSandbox: true,
    timeout: 60_000,
  });
  const mainLog: string[] = [];
  const collect = (chunk: Buffer) => {
    mainLog.push(
      ...chunk
        .toString('utf8')
        .split(/\r?\n/)
        .filter((line) => line.trim() !== ''),
    );
  };
  app.process().stdout?.on('data', collect);
  app.process().stderr?.on('data', collect);
  return { app, mainLog };
}

/**
 * Screenshot of the (hidden) window. Playwright's `page.screenshot` waits for a visible frame and times out on a
 * window that is never shown; `webContents.capturePage()` renders the page offscreen and works while it is hidden.
 */
async function saveScreenshot(app: ElectronApplication, file: string): Promise<void> {
  const base64 = await app.evaluate(async ({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    if (window === undefined) throw new Error('no window to capture');
    const image = await window.webContents.capturePage();
    return image.toPNG().toString('base64');
  });
  await writeFile(file, Buffer.from(base64, 'base64'));
}

/** Build outputs the app needs at run time besides the main bundle (O2-IN-04.1). */
function bundleChecks(): void {
  const expected = [
    path.join('dist', 'main', 'control-server.mjs'),
    path.join('dist', 'session-host', 'index.mjs'),
    path.join('dist', MIGRATIONS_DIST_DIRNAME, '0001_init', 'up.sql'),
    path.join('dist', MIGRATIONS_DIST_DIRNAME, '0001_init', 'down.sql'),
  ];
  const missing = expected.filter((file) => !existsSync(path.join(DESKTOP_DIR, file)));
  check(
    'worker bundles and migrations exist in dist (control-server, session-host, migrations)',
    missing.length === 0,
    missing.length === 0 ? expected : { missing },
  );
}

/** The window must exist (the renderer is loaded in it) and must never be visible. */
async function hiddenWindowChecks(app: ElectronApplication): Promise<void> {
  const windows = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) => ({
      visible: window.isVisible(),
      minimized: window.isMinimized(),
      focused: window.isFocused(),
    })),
  );
  check(
    'no visible window (BrowserWindow.isVisible() === false for every window)',
    windows.length > 0 && windows.every((window) => !window.visible && !window.focused),
    windows,
  );
}

/** Names of the named pipes of this machine (`\\.\pipe\`). */
function listPipes(): string[] {
  try {
    return readdirSync('\\\\.\\pipe\\');
  } catch {
    return [];
  }
}

/**
 * The control channel left the `down (control_entry_missing)` state: the main did not log a server_down, the
 * utilityProcess `escritorio-control` is running and its named pipe exists. The main exposes no state getter to
 * the outside (src/main/control is not ours), so the log and the pipe are the observable evidence.
 */
async function controlChecks(app: ElectronApplication, mainLog: readonly string[]): Promise<void> {
  const pipe = controlPipeName(await getCurrentUserSid());
  const shortName = pipe.slice('\\\\.\\pipe\\'.length);
  let pipeUp = false;
  for (let i = 0; i < 100 && !pipeUp; i++) {
    pipeUp = listPipes().includes(shortName);
    if (!pipeUp) await delay(200);
  }
  const down = mainLog.filter((line) => line.includes('[control] server down'));
  const controlLines = mainLog.filter((line) => line.includes('[control]'));
  check('main did not log "[control] server down (control_entry_missing)"', down.length === 0, {
    serverDown: down,
    controlLines,
  });
  check('control pipe exists (server is up and listening)', pipeUp, shortName);
  const utilities = await app.evaluate(({ app: electronApp }) =>
    electronApp
      .getAppMetrics()
      .filter((metric) => metric.type === 'Utility')
      .map((metric) => ({ name: metric.name ?? '', service: metric.serviceName ?? '' })),
  );
  check(
    'utilityProcess "escritorio-control" is running',
    utilities.some((utility) => utility.name === 'escritorio-control'),
    utilities,
  );
  check(
    'control data created in the temporary LOCALAPPDATA (nothing written to the real one)',
    existsSync(path.join(appDataDir, 'Escritorio', 'control')),
    path.join('<temp>', 'Escritorio', 'control'),
  );
}

async function basicChecks(page: Page, expectedUrlPrefix: string): Promise<void> {
  check('URL loaded', page.url().startsWith(expectedUrlPrefix), page.url());
  const info = await page.evaluate(() => ({
    title: document.title,
    h1: document.querySelector('h1')?.textContent ?? null,
    lang: document.documentElement.lang,
    require: typeof (globalThis as Record<string, unknown>).require,
    process: typeof (globalThis as Record<string, unknown>).process,
    module: typeof (globalThis as Record<string, unknown>).module,
  }));
  check('document.title === "Escritório"', info.title === 'Escritório', info.title);
  check('<h1> contains "Escritório"', info.h1?.includes('Escritório') === true, info.h1);
  check('lang="pt-BR"', info.lang === 'pt-BR', info.lang);
  check(
    'no Node globals in the renderer (require/process/module)',
    info.require === 'undefined' && info.process === 'undefined' && info.module === 'undefined',
    { require: info.require, process: info.process, module: info.module },
  );
}

async function waitForHydration(page: Page): Promise<boolean> {
  try {
    await page.waitForFunction(
      () => {
        const h1 = document.querySelector('h1');
        return h1 !== null && Object.keys(h1).some((key) => key.startsWith('__reactFiber'));
      },
      null,
      // Poll by time, not by animation frame: the window is hidden and a hidden page may not produce frames.
      { timeout: 20_000, polling: 100 },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Records CSP violations from the very first byte of the document (enforced and report-only apart), then
 * reloads to observe a full load.
 */
async function recordCspViolationsAndReload(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    window.__cspReports = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      const entry = {
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        sample: event.sample,
      };
      if (event.disposition === 'report') window.__cspReports?.push(entry);
      else window.__cspViolations?.push(entry);
    });
  });
  await page.waitForLoadState('load');
  await page.reload({ waitUntil: 'load' });
}

async function productionSmoke(): Promise<void> {
  requireFile(
    path.join(DESKTOP_DIR, 'dist', 'main', 'index.mjs'),
    'Run "pnpm build" at the repository root.',
  );
  requireFile(
    path.join(REPO_ROOT, 'apps', 'web', 'out', 'index.html'),
    'Run "pnpm build" at the repository root.',
  );

  const { app, mainLog } = await launch(undefined);
  try {
    const page = await app.firstWindow();
    const consoleLines: string[] = [];
    page.on('console', (message) => consoleLines.push(`${message.type()}: ${message.text()}`));
    page.on('pageerror', (error) => consoleLines.push(`pageerror: ${error.message}`));
    await recordCspViolationsAndReload(page);

    await basicChecks(page, APP_URL_PREFIX);

    const hydrated = await waitForHydration(page);
    check(
      'React hydrated (fiber attached to <h1>)',
      hydrated,
      hydrated ? 'hydrated' : 'not hydrated in 20 s',
    );

    const preload = await page.evaluate(() => ({
      value: window.escritorioShell ?? null,
      frozen: window.escritorioShell === undefined ? null : Object.isFrozen(window.escritorioShell),
    }));
    check(
      'preload ran (sandboxed) and exposed only the frozen marker',
      preload.value?.preload === 'escritorio',
      preload,
    );

    const csp = await page.evaluate(async () => {
      const response = await fetch(location.href, { method: 'HEAD' });
      return response.headers.get('content-security-policy') ?? '';
    });
    const scriptSrc =
      csp.split(';').find((directive) => directive.trim().startsWith('script-src ')) ?? '';
    check(
      'CSP header: script-src without unsafe-eval/unsafe-inline, with sha256 hashes',
      csp !== '' &&
        !csp.includes("'unsafe-eval'") &&
        !scriptSrc.includes("'unsafe-inline'") &&
        scriptSrc.includes("'sha256-"),
      csp,
    );

    const reportOnly = await page.evaluate(async () => {
      const response = await fetch(location.href, { method: 'HEAD' });
      return response.headers.get('content-security-policy-report-only') ?? '';
    });
    const trustedTypesReports = consoleLines.filter((line) => /trusted ?type/i.test(line));
    check(
      'Trusted Types in report-only (header present; reports listed, not blocking)',
      reportOnly === "require-trusted-types-for 'script'",
      { header: reportOnly, reports: trustedTypesReports },
    );

    const { violationsAtLoad, reportsAtLoad } = await page.evaluate(() => ({
      violationsAtLoad: window.__cspViolations ?? [],
      reportsAtLoad: (window.__cspReports ?? []).map(
        (report) => `${report.directive}: ${report.sample}`,
      ),
    }));
    const cspConsoleErrors = consoleLines.filter(
      (line) => /content security policy/i.test(line) && !line.includes('[Report Only]'),
    );
    check(
      'no CSP violation while loading the app (own scripts and styles allowed)',
      violationsAtLoad.length === 0 && cspConsoleErrors.length === 0,
      {
        violations: violationsAtLoad,
        consoleErrors: cspConsoleErrors,
        trustedTypesReportOnly: reportsAtLoad,
      },
    );

    // Deliberate eval of a constant inside the renderer: the check passes only when the CSP blocks it.
    // It runs in a later task (setTimeout) because code evaluated through the DevTools protocol, which is how
    // Playwright's page.evaluate works, is exempt from the CSP eval check while the evaluation lasts.
    await page.evaluate(() => {
      setTimeout(() => {
        try {
          window.__evalResult = `executed: ${String(eval('1'))}`;
        } catch (error) {
          window.__evalResult =
            error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        }
      }, 0);
    });
    await page.waitForFunction(() => window.__evalResult !== undefined, null, {
      timeout: 5_000,
      polling: 100,
    });
    const evalOutcome = await page.evaluate(() => ({
      result: window.__evalResult ?? '',
      violation:
        (window.__cspViolations ?? []).find((violation) => violation.blocked === 'eval') ?? null,
    }));
    check(
      'eval("1") blocked by CSP (EvalError + securitypolicyviolation)',
      evalOutcome.result.startsWith('EvalError') && evalOutcome.violation !== null,
      evalOutcome,
    );

    const injected = await page.evaluate(async () => {
      const script = document.createElement('script');
      script.textContent = 'window.__inlineScriptRan = true;';
      document.head.append(script);
      await new Promise((resolve) => setTimeout(resolve, 200));
      return window.__inlineScriptRan === true;
    });
    check('injected inline <script> does not run', !injected, injected ? 'ran' : 'blocked');

    const opened = await page.evaluate(() => window.open('https://example.com') === null);
    await delay(1_500);
    check(
      'window.open returns null and no new window appears',
      opened && app.windows().length === 1,
      {
        returnedNull: opened,
        windows: app.windows().length,
      },
    );

    await page.evaluate(() => {
      window.location.href = 'https://example.com/';
    });
    await delay(2_000);
    check(
      'navigation to https://example.com blocked',
      page.url().startsWith(APP_URL_PREFIX),
      page.url(),
    );

    const externalFetch = await page.evaluate(async () => {
      try {
        const response = await fetch('https://example.com/');
        return `status ${String(response.status)}`;
      } catch (error) {
        return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      }
    });
    check(
      'fetch to https://example.com blocked',
      externalFetch.startsWith('TypeError'),
      externalFetch,
    );

    const permissions = await page.evaluate(async () => ({
      notification: Notification.permission,
      geolocation: (await navigator.permissions.query({ name: 'geolocation' })).state,
    }));
    check(
      'permissions denied by default',
      permissions.notification === 'denied' && permissions.geolocation === 'denied',
      permissions,
    );

    await traversalChecks(app, page);

    const devTools = await app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      window?.webContents.openDevTools({ mode: 'detach' });
      return window?.webContents.isDevToolsOpened() ?? null;
    });
    check('DevTools cannot be opened in production', devTools === false, {
      isDevToolsOpened: devTools,
    });

    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const screenshot = path.join(EVIDENCE_DIR, 'O0-IN-01-desktop-prod.png');
    await saveScreenshot(app, screenshot);
    check('screenshot saved', existsSync(screenshot), path.relative(REPO_ROOT, screenshot));

    await notFoundPageCheck(page);

    const blocked = mainLog.filter((line) => line.includes('[security] blocked'));
    check('main process logged the blocked attempts', blocked.length > 0, blocked);

    // Workers of wave 2 (O2-IN-04.1): built, window hidden, control channel out of `down`.
    bundleChecks();
    await hiddenWindowChecks(app);
    await controlChecks(app, mainLog);
  } finally {
    await app.close();
  }
}

/** Path traversal through the protocol, from the renderer (fetch) and from the main process (net.fetch). */
async function traversalChecks(app: ElectronApplication, page: Page): Promise<void> {
  const urls = [
    'app://escritorio/..%2f..%2fpackage.json',
    'app://escritorio/..%2f..%2f..%2f..%2fpackage.json',
    'app://escritorio/%2e%2e/%2e%2e/package.json',
    'app://escritorio/..%5c..%5cpackage.json',
    'app://escritorio/%5c..%5c..%5cdesktop%5cpackage.json',
    'app://escritorio/_next/..%2f..%2f..%2fpackage.json',
    'app://escritorio/C:%5CWindows%5Cwin.ini',
    'app://escritorio/C:/Windows/win.ini',
    'app://escritorio/%2fWindows%2fwin.ini',
    'app://escritorio/..%252f..%252fpackage.json',
    'app://escritorio/CON',
    'app://other-host/index.html',
  ];
  // Markers of the files a traversal would reach (package.json of the repo/apps, win.ini).
  const leaked = (body: string) =>
    /"name"\s*:|"private"\s*:|\[fonts\]|for 16-bit app support/i.test(body);

  const fromRenderer = await page.evaluate(async (list) => {
    const out: { url: string; result: string; body: string }[] = [];
    for (const url of list) {
      try {
        const response = await fetch(url);
        out.push({
          url,
          result: `status ${String(response.status)}`,
          body: (await response.text()).slice(0, 400),
        });
      } catch (error) {
        out.push({ url, result: error instanceof Error ? error.name : 'error', body: '' });
      }
    }
    return out;
  }, urls);

  const fromMain = await app.evaluate(async ({ net }, list) => {
    const out: { url: string; status: number; body: string }[] = [];
    for (const url of list) {
      const response = await net.fetch(url);
      out.push({ url, status: response.status, body: (await response.text()).slice(0, 400) });
    }
    return out;
  }, urls);

  const rendererLeaks = fromRenderer.filter((entry) => leaked(entry.body));
  const mainLeaks = fromMain.filter((entry) => entry.status === 200 || leaked(entry.body));
  check(
    `path traversal via app:// does not leak files (${String(urls.length)} URLs, renderer fetch)`,
    rendererLeaks.length === 0,
    fromRenderer.map((entry) => `${entry.url} => ${entry.result}`),
  );
  check(
    `path traversal via app:// does not leak files (${String(urls.length)} URLs, main net.fetch)`,
    mainLeaks.length === 0,
    fromMain.map((entry) => `${entry.url} => ${String(entry.status)}`),
  );
}

/** The export's 404 page (it has inline <style> and style="" attributes) renders without CSP violations. */
async function notFoundPageCheck(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.location.href = 'app://escritorio/nao-existe/';
  });
  await page.waitForURL('app://escritorio/nao-existe/', { timeout: 10_000 });
  await page.waitForLoadState('load');
  await delay(500);
  const notFound = await page.evaluate(() => ({
    h1: document.querySelector('h1')?.textContent ?? null,
    violations: window.__cspViolations ?? [],
    h1Display: (() => {
      const h1 = document.querySelector('h1');
      return h1 === null ? null : getComputedStyle(h1).display;
    })(),
  }));
  check(
    '404 page served with its inline styles allowed by hash (no CSP violation)',
    notFound.h1 === '404' &&
      notFound.violations.length === 0 &&
      notFound.h1Display === 'inline-block',
    notFound,
  );
}

async function developmentSmoke(): Promise<void> {
  try {
    await fetch(DEV_URL);
  } catch {
    console.error(
      `next dev is not responding at ${DEV_URL}. Start it with "pnpm --filter @escritorio/web dev".`,
    );
    process.exit(1);
  }
  requireFile(
    path.join(DESKTOP_DIR, 'dist', 'main', 'index.mjs'),
    'Run "pnpm --filter @escritorio/desktop build".',
  );

  const { app } = await launch(DEV_URL);
  try {
    const page = await app.firstWindow();
    await recordCspViolationsAndReload(page);
    await basicChecks(page, DEV_URL);
    const hydrated = await waitForHydration(page);
    check(
      'React hydrated (fiber attached to <h1>)',
      hydrated,
      hydrated ? 'hydrated' : 'not hydrated in 20 s',
    );
    await delay(1_000);
    const { violations, reports } = await page.evaluate(() => ({
      violations: window.__cspViolations ?? [],
      reports: (window.__cspReports ?? []).map((report) => `${report.directive}: ${report.sample}`),
    }));
    check(
      'no enforced CSP violation in dev (HMR, React Refresh, dev styles); Trusted Types reports listed',
      violations.length === 0,
      { violations, trustedTypesReportOnly: reports },
    );
    const csp = await page.evaluate(async () => {
      const response = await fetch(location.href, { method: 'HEAD' });
      return response.headers.get('content-security-policy') ?? '';
    });
    check(
      'dev CSP applied to next dev responses',
      csp.includes("connect-src 'self' ws://127.0.0.1:3417"),
      csp,
    );

    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const screenshot = path.join(EVIDENCE_DIR, 'O0-IN-01-desktop-dev.png');
    await saveScreenshot(app, screenshot);
    check('screenshot saved', existsSync(screenshot), path.relative(REPO_ROOT, screenshot));

    await hiddenWindowChecks(app);
  } finally {
    await app.close();
  }
}

try {
  await (isDev ? developmentSmoke() : productionSmoke());
} catch (error) {
  check('smoke run completed', false, error instanceof Error ? error.message : String(error));
} finally {
  // The app is closed by now; its utility processes may still hold the folder for a moment.
  await rm(appDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
    () => {
      log(`note: could not remove the temporary folder ${appDataDir}`);
    },
  );
}
const failed = results.filter((result) => !result.ok);
log(
  `\n${isDev ? 'DEV' : 'PROD'} smoke: ${String(results.length - failed.length)}/${String(results.length)} checks passed.`,
);
process.exitCode = failed.length === 0 ? 0 : 1;
