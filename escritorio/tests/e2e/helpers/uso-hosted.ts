// Helpers of the re-verification of the bugs of use of 2026-10-28 in the hosted sessions (QA-REV-USO.2,
// specs/uso/*.spec.ts). Everything runs on the scripted SDK (helpers/hosted-script.ts) inside the sandbox of the test.
//
// - `evidence()` keeps one screenshot of the proven final state in docs/qa/evidencias/rev-uso-2026-10-29/hospedada/.
// - `hostedSessionWith()` launches the app with a minimal script and opens the console through Novo projeto, choosing the
//   permission mode and the project settings like the user does (the native confirmations C2/C4 go to the dialog stub).
// - `setWindowSize()` resizes the main window (outer size, the one the user drags; the minimum is 1024x640) and waits
//   for the renderer to report the new size: a state wait, never a delay.
// - `recordWindowsNotifications()` replaces `Notification.prototype.show` in the main process: the Windows notifications
//   are recorded (title and body) and never reach the desktop of the user.
// - `noticeToasts()`: the "precisa de você" toasts of the dock "Notificações do app" (role alert, USO-02).
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';

import { waitForRuntime } from './app.ts';
import { stubDialogs, type DialogStub, type MessageBoxAnswer } from './dialogs.ts';
import type { LaunchFunction } from './fixtures.ts';
import {
  DESCRIPTION,
  hostedScript,
  launchHosted,
  setMainWindowFocused,
  writeScript,
  type ScriptStep,
} from './hosted-script.ts';
import type { AppHandle } from './launch.ts';
import { REPO_ROOT } from './paths.ts';
import type { Sandbox } from './sandbox.ts';

/** Where the screenshots of this re-verification go (one per item, `<item>-<n>.png`). */
export const EVIDENCE_DIR = path.join(
  REPO_ROOT,
  'docs',
  'qa',
  'evidencias',
  'rev-uso-2026-10-29',
  'hospedada',
);

/** Screenshot of the window as it is now (the proven final state of a test). Returns the path. */
export async function evidence(page: Page, name: string): Promise<string> {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const file = path.join(EVIDENCE_DIR, `${name}.png`);
  await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
  return file;
}

export type HostedMode = 'Padrão (recomendado)' | 'Aceitar edições' | 'Automático';

export interface StartOptions {
  /** Folder name under `sandbox.projectsDir` (default `loja`). */
  readonly project?: string;
  /** Radio of the permission mode (default Padrão). */
  readonly mode?: HostedMode;
  /** Answer of the native confirmations (C2 mode, C4 settings). Default `cancel`. */
  readonly messageBox?: MessageBoxAnswer;
  /** Called after the folder was chosen and before "Começar" (to read the pre-flight, choose to load the settings...). */
  readonly beforeStart?: (page: Page) => Promise<void>;
  /** Wait for the console route (default true). */
  readonly expectConsole?: boolean;
  /** An existing dialog stub (a second session in the same app). */
  readonly dialogs?: DialogStub;
}

export interface Started {
  readonly page: Page;
  readonly dialogs: DialogStub;
  readonly cwd: string;
  readonly hostedSessionId: string;
}

/**
 * Novo projeto -> console of a hosted session, like `startHostedSession` but with the mode, the folder and the pre-flight
 * under the test's control. Never dismisses a notice first (USO-02: they no longer cover the buttons).
 */
export async function startHosted(
  desktop: AppHandle,
  options: StartOptions = {},
): Promise<Started> {
  const { page, sandbox } = desktop;
  await waitForRuntime(page);
  await setMainWindowFocused(desktop.app, page, true);
  const cwd = path.join(sandbox.projectsDir, options.project ?? 'loja');
  mkdirSync(cwd, { recursive: true });
  const dialogs =
    options.dialogs ??
    (await stubDialogs(desktop.app, {
      openDirectory: cwd,
      messageBox: options.messageBox ?? 'cancel',
    }));
  if (options.dialogs !== undefined) {
    await dialogs.setOpenDirectory(cwd);
    if (options.messageBox !== undefined) await dialogs.setMessageBox(options.messageBox);
  }
  await page.keyboard.press('Control+n');
  await expect(page.getByRole('heading', { level: 1, name: 'Novo projeto' })).toBeVisible();
  await page.getByRole('button', { name: /Escolher pasta|Trocar pasta/ }).click();
  await expect(page.getByText(cwd, { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'O que o TechLead vai construir' }).fill(DESCRIPTION);
  if (options.mode !== undefined) {
    await page.getByRole('radio', { name: new RegExp(`^${escapeRe(options.mode)}`) }).check();
  }
  await options.beforeStart?.(page);
  await page.getByRole('button', { name: 'Começar com o TechLead' }).click();
  if (options.expectConsole === false) return { page, dialogs, cwd, hostedSessionId: '' };
  await expect(page).toHaveURL(/\/sessao\/\?id=.+&aba=console$/, { timeout: 45_000 });
  const id = new URL(page.url()).searchParams.get('id');
  if (id === null || id === '') throw new Error('no hostedSessionId in the console URL');
  return { page, dialogs, cwd, hostedSessionId: id };
}

export interface HostedWith extends Started {
  readonly desktop: AppHandle;
  /** Claude session id of the script (fixed, so the timeline can be read). */
  readonly sessionId: string;
}

/** Launches the app with a minimal script (fixed session id) and opens the console of its hosted session. */
export async function hostedSessionWith(
  launch: LaunchFunction,
  steps: readonly ScriptStep[] | ((sandbox: Sandbox) => readonly ScriptStep[]),
  options: StartOptions & {
    readonly interactionTimeoutMs?: number;
    readonly beforeLaunch?: (sandbox: Sandbox) => void;
  } = {},
): Promise<HostedWith> {
  const sessionId = randomUUID();
  let script = hostedScript(typeof steps === 'function' ? [] : steps, { sessionId });
  const { desktop } = await launchHosted(launch, {
    script,
    interactionTimeoutMs: options.interactionTimeoutMs ?? 1_800_000,
    beforeLaunch: (sandbox) => {
      options.beforeLaunch?.(sandbox);
      if (typeof steps === 'function') {
        // The steps need sandbox paths: the script is written again (same file, same session id).
        script = hostedScript(steps(sandbox), { sessionId });
        writeScript(sandbox, script);
      }
    },
  });
  const started = await startHosted(desktop, options);
  return { ...started, desktop, sessionId };
}

// ------------------------------------------------------------------------------------------ window size

/**
 * Sets the OUTER size of the main window (what the user drags; `getMinimumSize` is [1024, 640]) and waits until the
 * renderer reports the new inner size. Returns the inner size.
 */
export async function setWindowSize(
  app: ElectronApplication,
  page: Page,
  size: { readonly width: number; readonly height: number },
): Promise<{ width: number; height: number }> {
  const before = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const outer = await app.evaluate(({ BrowserWindow }, target) => {
    const [window] = BrowserWindow.getAllWindows();
    if (window === undefined) throw new Error('no main window');
    window.setSize(target.width, target.height);
    const [w, h] = window.getSize();
    const [cw, ch] = window.getContentSize();
    return { w: w ?? 0, h: h ?? 0, cw: cw ?? 0, ch: ch ?? 0 };
  }, size);
  if (outer.w !== size.width || outer.h !== size.height) {
    throw new Error(
      `the window refused ${String(size.width)}x${String(size.height)} (got ${String(outer.w)}x${String(outer.h)})`,
    );
  }
  if (before.w !== outer.cw || before.h !== outer.ch) {
    await page.waitForFunction(
      (target) => window.innerWidth === target.cw && window.innerHeight === target.ch,
      outer,
    );
  }
  return page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
}

// ------------------------------------------------------------------------------------------ notices

/** The dock "Notificações do app". */
export function noticeRegion(page: Page): Locator {
  return page.getByRole('region', { name: 'Notificações do app' });
}

/** The "precisa de você" toasts (persistent, role alert) of the dock. */
export function noticeToasts(page: Page): Locator {
  return noticeRegion(page)
    .getByRole('alert')
    .filter({ hasText: /precisa de você/ });
}

declare global {
  interface Window {
    /** Highest number of "precisa de você" toasts seen at the same time since `watchNoticeCount`. */
    __e2eMaxNotices?: number;
  }
}

/** Records, inside the renderer, the highest number of "precisa de você" toasts shown at the same time. */
export async function watchNoticeCount(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__e2eMaxNotices = 0;
    const count = (): void => {
      const region = Array.from(document.querySelectorAll('section')).find(
        (s) => s.getAttribute('aria-label') === 'Notificações do app',
      );
      const n =
        region === undefined
          ? 0
          : Array.from(region.querySelectorAll('[role="alert"]')).filter((el) =>
              el.textContent.includes('precisa de você'),
            ).length;
      if (n > (window.__e2eMaxNotices ?? 0)) window.__e2eMaxNotices = n;
    };
    new MutationObserver(count).observe(document.body, { subtree: true, childList: true });
    count();
  });
}

export async function maxNoticeCount(page: Page): Promise<number> {
  return page.evaluate(() => window.__e2eMaxNotices ?? 0);
}

export interface WindowsNotification {
  readonly title: string;
  readonly body: string;
}

/**
 * Replaces `Notification.prototype.show` of Electron in the main process: every Windows notification the app shows is
 * recorded and none reaches the desktop.
 */
export async function recordWindowsNotifications(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ Notification }) => {
    const scope = globalThis as unknown as { __e2eWindowsNotifications?: WindowsNotification[] };
    scope.__e2eWindowsNotifications = [];
    const proto = Notification.prototype as unknown as {
      show: () => void;
      title: string;
      body: string;
    };
    proto.show = function show(this: { title: string; body: string }) {
      scope.__e2eWindowsNotifications?.push({ title: this.title, body: this.body });
    };
  });
}

export async function windowsNotifications(
  app: ElectronApplication,
): Promise<WindowsNotification[]> {
  return app.evaluate(() => {
    const scope = globalThis as unknown as { __e2eWindowsNotifications?: WindowsNotification[] };
    return [...(scope.__e2eWindowsNotifications ?? [])];
  });
}

// ------------------------------------------------------------------------------------------ geometry

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

export async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('element has no box (not rendered)');
  return box;
}

/** The boxes of every toast of the dock (any kind). */
export async function toastBoxes(page: Page): Promise<Box[]> {
  const toasts = noticeRegion(page).locator('[role="alert"], [role="status"]');
  const boxes: Box[] = [];
  for (const toast of await toasts.all()) {
    const box = await toast.boundingBox();
    if (box !== null && box.width > 0 && box.height > 0) boxes.push(box);
  }
  return boxes;
}

/** `true` when the centre of `locator` is the element itself (or inside it) for a hit test: nothing covers it. */
export async function hitTestOk(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit !== null && (hit === el || el.contains(hit));
  });
}

export function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
