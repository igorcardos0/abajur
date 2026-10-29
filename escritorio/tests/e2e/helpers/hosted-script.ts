// Hosted sessions driven by the scripted SDK (QA-211, P-311; apps/desktop/src/session-host/README.md, "SDK de roteiro").
//
// - `hostedScript()` builds a typed script (version 1) and checks, before any app starts, the rules the host's zod schema
//   enforces (toolUseId pattern and uniqueness, text sizes, 2 to 4 options...): a test with a bad script fails here with
//   a clear message instead of an app that says only "Não foi possível iniciar o Claude Code.".
// - `launchHosted()` writes the `.json` INSIDE the sandbox of the app (`<sandbox>/sdk-script/roteiro.json`, removed with
//   the sandbox) and launches the app with `ESCRITORIO_TEST_SDK_SCRIPT` (and `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS`).
//   Both switches are honoured only by an unpackaged app with the hidden test window, which is what the launcher
//   starts (`ESCRITORIO_TEST_HIDE_WINDOW=1`). The path is only known once the sandbox exists, so it is put in the env from
//   `beforeLaunch`, which `launchApp` runs before it reads `options.env` (helpers/launch.ts).
// - `startHostedSession()` goes through "Novo projeto" (Ctrl+N, folder picker stubbed, description, "Começar") until the
//   console of the hosted session is on screen.
// - Window focus: the test window is created hidden and never shown, so the OS never focuses it and the main process's
//   `BrowserWindow.isFocused()` is false (every answer would be `WINDOW_NOT_FOCUSED`). `setMainWindowFocused()` replaces
//   `isFocused` on the main window instance (the same kind of stub as helpers/dialogs.ts: Playwright cannot focus a
//   hidden Win32 window, and `focus()` would show it) and fires the renderer's own `focus`/`blur` window events, so the
//   main check (SR-077) and the card's guard (`useWindowFocused`) agree.
// - `appProcessTree()` / `livingProcesses()`: the processes of the app by PID (the Electron main and every descendant,
//   utility processes included), to prove nothing outlives a closed app.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';

import { waitForRuntime, type IpcResult } from './app.ts';
import { stubDialogs, type DialogStub, type MessageBoxAnswer } from './dialogs.ts';
import type { LaunchFunction } from './fixtures.ts';
import type { AppHandle, LaunchOptions } from './launch.ts';
import type { Sandbox } from './sandbox.ts';

// ------------------------------------------------------------------------------------------ the script

export interface ScriptOption {
  readonly label: string;
  readonly description: string;
  readonly preview?: string;
}

export interface ScriptQuestion {
  readonly question: string;
  readonly header: string;
  readonly multiSelect?: boolean;
  readonly options: readonly ScriptOption[];
}

interface AfterTexts {
  /** Assistant text after an approval / answer: shows in the console when the decision reached the script. */
  readonly afterAllow?: string;
  /** Assistant text after a deny, expiry, interrupt or end of the session. */
  readonly afterDeny?: string;
}

export type ScriptStep =
  | { readonly type: 'wait_input' }
  | { readonly type: 'init'; readonly model?: string; readonly tools?: readonly string[] }
  | { readonly type: 'text'; readonly text: string }
  | ({
      readonly type: 'question';
      readonly toolUseId: string;
      readonly questions: readonly ScriptQuestion[];
    } & AfterTexts)
  | ({
      readonly type: 'plan';
      readonly toolUseId: string;
      readonly plan: string;
      readonly ifDenied?: 'continue' | 'repeat';
    } & AfterTexts)
  | ({
      readonly type: 'permission';
      readonly toolUseId: string;
      readonly toolName: string;
      readonly input: Readonly<Record<string, string | number | boolean | null>>;
      readonly title?: string;
      readonly decisionReason?: string;
    } & AfterTexts)
  | { readonly type: 'result'; readonly text?: string }
  | { readonly type: 'pause'; readonly ms: number }
  | { readonly type: 'end' };

export interface HostedScript {
  readonly version: 1;
  readonly sessionId?: string;
  readonly model?: string;
  readonly afterSteps?: 'idle' | 'end';
  readonly steps: readonly ScriptStep[];
}

const TOOL_USE_ID = /^[A-Za-z0-9_-]{1,120}$/;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INPUT_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

function fail(reason: string): never {
  throw new Error(`Invalid SDK script: ${reason}`);
}

function checkText(value: string | undefined, where: string, max: number): void {
  if (value === undefined) return;
  if (value.length < 1 || value.length > max) fail(`${where} must have 1 to ${String(max)} chars`);
}

/** The checks of `TestSdkScriptSchema` (apps/desktop/src/session-host/worker/scripted-sdk.ts) that a test can break. */
export function checkScript(script: HostedScript): void {
  if (script.steps.length < 1 || script.steps.length > 200) fail('1 to 200 steps');
  if (script.sessionId !== undefined && !SESSION_ID.test(script.sessionId)) {
    fail('sessionId must be a lowercase UUID');
  }
  const ids = new Set<string>();
  for (const [index, step] of script.steps.entries()) {
    const where = `steps[${String(index)}] (${step.type})`;
    if ('toolUseId' in step) {
      if (!TOOL_USE_ID.test(step.toolUseId)) fail(`${where}: toolUseId ${step.toolUseId}`);
      if (ids.has(step.toolUseId)) fail(`${where}: toolUseId ${step.toolUseId} repeated`);
      ids.add(step.toolUseId);
    }
    if ('afterAllow' in step) checkText(step.afterAllow, `${where}.afterAllow`, 8_000);
    if ('afterDeny' in step) checkText(step.afterDeny, `${where}.afterDeny`, 8_000);
    switch (step.type) {
      case 'text':
        checkText(step.text, `${where}.text`, 8_000);
        break;
      case 'result':
        checkText(step.text, `${where}.text`, 8_000);
        break;
      case 'pause':
        if (!Number.isInteger(step.ms) || step.ms < 1 || step.ms > 10_000) fail(`${where}: ms`);
        break;
      case 'plan':
        checkText(step.plan, `${where}.plan`, 20_000);
        break;
      case 'question':
        if (step.questions.length < 1 || step.questions.length > 4)
          fail(`${where}: 1 to 4 questions`);
        for (const q of step.questions) {
          if (q.options.length < 2 || q.options.length > 4) fail(`${where}: 2 to 4 options`);
        }
        break;
      case 'permission': {
        const keys = Object.keys(step.input);
        if (keys.length > 32) fail(`${where}: more than 32 input fields`);
        for (const key of keys) if (!INPUT_KEY.test(key)) fail(`${where}: input key ${key}`);
        break;
      }
      default:
        break;
    }
  }
}

/**
 * A minimal script: the first user message (the description of the project), `system/init`, the given steps and the end
 * of the turn. Every step waits for the decision of the one before it, so each test builds only what it uses.
 */
export function hostedScript(
  steps: readonly ScriptStep[],
  options: { readonly sessionId?: string; readonly result?: string } = {},
): HostedScript {
  const script: HostedScript = {
    version: 1,
    ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
    afterSteps: 'idle',
    steps: [
      { type: 'wait_input' },
      { type: 'init' },
      ...steps,
      { type: 'result', text: options.result ?? 'Fim do roteiro.' },
    ],
  };
  checkScript(script);
  return script;
}

/** A `Bash` permission step (never executed by the scripted SDK). */
export function bash(
  toolUseId: string,
  command: string,
  after: AfterTexts & { readonly description?: string } = {},
): ScriptStep {
  return {
    type: 'permission',
    toolUseId,
    toolName: 'Bash',
    input: {
      command,
      ...(after.description === undefined ? {} : { description: after.description }),
    },
    ...(after.afterAllow === undefined ? {} : { afterAllow: after.afterAllow }),
    ...(after.afterDeny === undefined ? {} : { afterDeny: after.afterDeny }),
  };
}

/**
 * A permission step of any other tool (`Read`, `Glob`, `Write`...). The scripted SDK never runs it, but it applies the
 * read rules like the CLI: a `Read`/`Glob`/`Grep` covered by a session rule or by the team folders of `allowedTools`
 * produces no card (hosted-perms, 2026-10-28).
 */
export function toolCall(
  toolUseId: string,
  toolName: string,
  input: Readonly<Record<string, string | number | boolean | null>>,
  after: AfterTexts = {},
): ScriptStep {
  return {
    type: 'permission',
    toolUseId,
    toolName,
    input,
    ...(after.afterAllow === undefined ? {} : { afterAllow: after.afterAllow }),
    ...(after.afterDeny === undefined ? {} : { afterDeny: after.afterDeny }),
  };
}

/** Writes the script inside the sandbox; returns its absolute path. */
export function writeScript(sandbox: Sandbox, script: HostedScript, name = 'roteiro.json'): string {
  checkScript(script);
  const dir = path.join(sandbox.root, 'sdk-script');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  writeFileSync(file, `${JSON.stringify(script, null, 2)}\n`, 'utf8');
  return file;
}

// ------------------------------------------------------------------------------------------ launching

export interface HostedLaunchOptions {
  readonly script: HostedScript;
  /** `ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS` (1000 to 1800000). Default 900000: nothing expires while a test reads. */
  readonly interactionTimeoutMs?: number;
  /** Reopen on the data of an earlier launch (the script already in it is written again). */
  readonly sandbox?: Sandbox;
  readonly beforeLaunch?: LaunchOptions['beforeLaunch'];
}

export interface HostedLaunch {
  readonly desktop: AppHandle;
  /** Absolute path of the script inside the sandbox. */
  readonly scriptPath: string;
}

export async function launchHosted(
  launch: LaunchFunction,
  options: HostedLaunchOptions,
): Promise<HostedLaunch> {
  const timeout = options.interactionTimeoutMs ?? 900_000;
  if (!Number.isInteger(timeout) || timeout < 1_000 || timeout > 1_800_000) {
    throw new RangeError(`interactionTimeoutMs ${String(timeout)} is outside 1000..1800000`);
  }
  checkScript(options.script);
  // Filled by beforeLaunch (the sandbox root only exists then); launchApp reads `env` after it.
  const env: Record<string, string> = { ESCRITORIO_TEST_INTERACTION_TIMEOUT_MS: String(timeout) };
  let scriptPath = '';
  const desktop = await launch({
    env,
    ...(options.sandbox === undefined ? {} : { sandbox: options.sandbox }),
    beforeLaunch: async (sandbox) => {
      scriptPath = writeScript(sandbox, options.script);
      env.ESCRITORIO_TEST_SDK_SCRIPT = scriptPath;
      await options.beforeLaunch?.(sandbox);
    },
  });
  if (scriptPath === '') throw new Error('the SDK script was not written before the launch');
  return { desktop, scriptPath };
}

export const DESCRIPTION = 'Uma landing page para a loja, com catálogo e formulário de contato';

export interface HostedSession {
  readonly desktop: AppHandle;
  readonly page: Page;
  readonly dialogs: DialogStub;
  /** The project folder (`<sandbox>/projects/loja`). */
  readonly cwd: string;
  /** `hostedSessionId` from the console URL. */
  readonly hostedSessionId: string;
}

/**
 * Novo projeto -> console of the hosted session, in the default mode (no native dialog). The main window is marked as
 * focused first (see the header), unless `focused: false`.
 */
export async function startHostedSession(
  desktop: AppHandle,
  options: {
    readonly messageBox?: MessageBoxAnswer;
    readonly focused?: boolean;
    /** Folder name under `sandbox.projectsDir` (default `loja`). */
    readonly project?: string;
  } = {},
): Promise<HostedSession> {
  const { page, sandbox } = desktop;
  await waitForRuntime(page);
  if (options.focused !== false) await setMainWindowFocused(desktop.app, page, true);
  const cwd = path.join(sandbox.projectsDir, options.project ?? 'loja');
  mkdirSync(cwd, { recursive: true });
  const dialogs = await stubDialogs(desktop.app, {
    openDirectory: cwd,
    messageBox: options.messageBox ?? 'cancel',
  });
  await page.keyboard.press('Control+n');
  await expect(page.getByRole('heading', { level: 1, name: 'Novo projeto' })).toBeVisible();
  await page.getByRole('button', { name: /Escolher pasta/ }).click();
  await expect(page.getByText(cwd, { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'O que o TechLead vai construir' }).fill(DESCRIPTION);
  // No `dismissNotices` here any more (USO-02, f11088e): the notices sit in the layout (ToastDock) and never cover the
  // button; specs/uso/uso-avisos.spec.ts (4) proves it at 1280x800 and 1024x640.
  await page.getByRole('button', { name: 'Começar com o TechLead' }).click();
  await expect(page).toHaveURL(/\/sessao\/\?id=.+&aba=console$/, { timeout: 45_000 });
  const id = new URL(page.url()).searchParams.get('id');
  if (id === null || id === '') throw new Error('no hostedSessionId in the console URL');
  return { desktop, page, dialogs, cwd, hostedSessionId: id };
}

/**
 * Closes every in-app notification ("Notificações do app") with its own "Dispensar" button. Not needed to reach a button
 * since USO-02 (the notices no longer cover the screen); kept for a test that wants an empty dock on purpose.
 */
export async function dismissNotices(page: Page): Promise<void> {
  const dismiss = page
    .getByRole('region', { name: 'Notificações do app' })
    .getByRole('button', { name: 'Dispensar' });
  for (let count = await dismiss.count(); count > 0; count = await dismiss.count()) {
    await dismiss.first().click();
    await expect(dismiss).toHaveCount(count - 1);
  }
}

// ------------------------------------------------------------------------------------------ window focus

/**
 * Marks the main window as focused (or not) for the main process (`isFocused` of the instance) and for the renderer
 * (`focus`/`blur` events of the window, which `useWindowFocused` listens to). Never shows or focuses the real window.
 */
export async function setMainWindowFocused(
  app: ElectronApplication,
  page: Page,
  focused: boolean,
): Promise<void> {
  await app.evaluate(({ BrowserWindow }, value) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window === undefined) throw new Error('no main window');
    (window as unknown as { isFocused: () => boolean }).isFocused = () => value;
  }, focused);
  await page.evaluate((value) => {
    window.dispatchEvent(new Event(value ? 'focus' : 'blur'));
  }, focused);
}

/** What the main process says about the focus of the main window (`BrowserWindow.isFocused()`). */
export async function mainWindowFocused(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isFocused() ?? false,
  );
}

// ------------------------------------------------------------------------------------------ the console

/** The conversation (`role=log`) of the console. */
export function conversation(page: Page): Locator {
  return page.getByRole('log', { name: 'Conversa com o TechLead' });
}

/** The side column "Pendências e sessão". */
export function pendingColumn(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Pendências e sessão' });
}

/** A card of the console by its fixed title (the `article` is named by its `h3`), optionally by a text inside it. */
export function card(page: Page, title: string | RegExp, hasText?: string | RegExp): Locator {
  const cards = conversation(page).getByRole('article', { name: title });
  return hasText === undefined ? cards : cards.filter({ hasText });
}

/** A text of the TechLead (or any text) in the conversation, exactly. */
export function said(page: Page, text: string): Locator {
  return conversation(page).getByText(text, { exact: true });
}

/** Sends a message to the TechLead through the composer of the console (the script's `wait_input` takes it). */
export async function sendToTechLead(page: Page, text: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Mensagem para o TechLead' }).fill(text);
  await page.getByRole('button', { name: 'Mandar' }).click();
}

/** What the renderer itself recorded about the approve buttons of a permission card (see `watchApproveGuard`). */
export interface GuardRecord {
  /**
   * `aria-disabled` of "Aprovar só desta vez" / "Aprovar para esta sessão" the moment the card entered the DOM. The
   * session button exists only when the host offers a rule for the request (`sessionRule`, contract v1.4): without it
   * `hasSession` is false and `sessionAria` is null.
   */
  readonly onceAria: string | null;
  readonly sessionAria: string | null;
  readonly hasSession: boolean;
  /** `aria-disabled` of "Negar" then ("Negar" is meant to be always available). */
  readonly denyAria: string | null;
  /** The native `disabled` of either button then (must be false: aria-disabled keeps them focusable). */
  readonly nativeDisabled: boolean;
  readonly tabIndexes: readonly number[];
  /** The text the buttons are described by then (`aria-describedby`). */
  readonly description: string | null;
  /** `performance.now()` when the card entered the DOM and when both approvals lost `aria-disabled`. */
  readonly seenAt: number;
  readonly unlockedAt: number | null;
}

declare global {
  interface Window {
    __e2eGuard?: GuardRecord | null;
  }
}

/**
 * Records, from inside the renderer (a MutationObserver installed BEFORE the card exists), the state of the approve
 * buttons of the first card whose title contains `title`: at the moment it is inserted and the moment it unlocks. The
 * 700 ms lock is then checked on what the page saw, never by racing it from the test.
 */
export async function watchApproveGuard(page: Page, title: string): Promise<void> {
  await page.evaluate((wanted) => {
    window.__e2eGuard = null;
    const check = (): void => {
      for (const article of Array.from(document.querySelectorAll('article'))) {
        if (!(article.querySelector('h3')?.textContent ?? '').includes(wanted)) continue;
        const buttons = Array.from(article.querySelectorAll('button'));
        const once = buttons.find((b) => b.textContent.trim() === 'Aprovar só desta vez');
        // Only when the host offers a rule (`sessionRule`); a card without it has "Aprovar só desta vez" and "Negar".
        const session = buttons.find((b) => b.textContent.trim() === 'Aprovar para esta sessão');
        const deny = buttons.find((b) => b.textContent.trim() === 'Negar');
        if (once === undefined || deny === undefined) continue;
        const approvals = session === undefined ? [once] : [once, session];
        const now = performance.now();
        if (window.__e2eGuard === null || window.__e2eGuard === undefined) {
          const describedBy = once.getAttribute('aria-describedby');
          window.__e2eGuard = {
            onceAria: once.getAttribute('aria-disabled'),
            sessionAria: session?.getAttribute('aria-disabled') ?? null,
            hasSession: session !== undefined,
            denyAria: deny.getAttribute('aria-disabled'),
            nativeDisabled: approvals.some((b) => b.disabled),
            tabIndexes: approvals.map((b) => b.tabIndex),
            description:
              describedBy === null
                ? null
                : (document.getElementById(describedBy)?.textContent ?? null),
            seenAt: now,
            unlockedAt: null,
          };
        }
        const record = window.__e2eGuard;
        if (
          record.unlockedAt === null &&
          approvals.every((b) => b.getAttribute('aria-disabled') !== 'true')
        ) {
          window.__e2eGuard = { ...record, unlockedAt: now };
        }
        return;
      }
    };
    new MutationObserver(check).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['aria-disabled'],
    });
    check();
  }, title);
}

export async function guardRecord(page: Page): Promise<GuardRecord | null> {
  return page.evaluate(() => window.__e2eGuard ?? null);
}

// ------------------------------------------------------------------------------------------ the IPC, as an XSS would

export interface PendingInteractionLite {
  readonly requestId: string;
  readonly toolUseId: string;
  readonly sessionId: string;
  readonly kind: 'permission' | 'question';
  readonly toolName: string;
  readonly inputSha256: string;
  readonly input: Record<string, unknown>;
  readonly questions?: readonly { readonly question: string }[];
  readonly createdAt: string;
  readonly expiresAt: string;
}

/** `listPendingInteractions` of every session (as the renderer would call it). */
export async function pendingInteractions(page: Page): Promise<PendingInteractionLite[]> {
  return page.evaluate(async () => {
    const api = (
      window as unknown as {
        escritorio: { listPendingInteractions: (input: unknown) => Promise<unknown> };
      }
    ).escritorio;
    const result = (await api.listPendingInteractions({})) as
      { ok: true; data: { items: PendingInteractionLite[] } } | { ok: false };
    return result.ok ? result.data.items : [];
  });
}

/** Waits until exactly one request with this toolUseId is pending and returns it. */
export async function waitForPending(
  page: Page,
  toolUseId: string,
): Promise<PendingInteractionLite> {
  let found: PendingInteractionLite | undefined;
  await expect
    .poll(
      async () => {
        found = (await pendingInteractions(page)).find((i) => i.toolUseId === toolUseId);
        return found?.toolUseId;
      },
      { message: `pending request ${toolUseId}`, timeout: 60_000 },
    )
    .toBe(toolUseId);
  if (found === undefined) throw new Error(`no pending request ${toolUseId}`);
  return found;
}

/** `window.escritorio.answerPermission(input)` (any input: the main validates it). */
export async function answerPermissionIpc(page: Page, input: unknown): Promise<IpcResult> {
  return page.evaluate(async (payload) => {
    const api = (
      window as unknown as { escritorio: { answerPermission: (i: unknown) => Promise<unknown> } }
    ).escritorio;
    return (await api.answerPermission(payload)) as IpcResult;
  }, input);
}

/** The answer of a pending permission with the displayed binding (requestId, toolUseId, hash) plus `extra`. */
export function permissionAnswer(
  pending: PendingInteractionLite,
  decision: 'allow_once' | 'allow_session' | 'deny',
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    sessionId: pending.sessionId,
    requestId: pending.requestId,
    toolUseId: pending.toolUseId,
    inputSha256: pending.inputSha256,
    decision,
    ...extra,
  };
}

export function errorCode(result: IpcResult): string {
  return result.ok ? 'OK' : result.error.code;
}

declare global {
  interface Window {
    /** Results of the answers sent by `installSameTickResponder` (in arrival order). */
    __e2eSameTick?: { toolUseId: string; code: string; elapsedMs: number }[];
  }
}

/**
 * Registers, in the renderer, an `onInteractionRequest` listener that answers `decision` (permission) or the first
 * option (question) IN THE SAME TICK the request arrives, before the main's 700 ms lock can be over. The result codes
 * land in `window.__e2eSameTick`. Only the requests whose toolUseId is listed are answered.
 */
export async function installSameTickResponder(
  page: Page,
  toolUseIds: readonly string[],
  decision: 'allow_once' | 'deny' = 'allow_once',
): Promise<void> {
  await page.evaluate(
    ({ ids, decision: chosen }) => {
      window.__e2eSameTick = [];
      interface Req {
        requestId: string;
        toolUseId: string;
        sessionId: string;
        kind: 'permission' | 'question';
        inputSha256: string;
        createdAt: string;
        questions?: { question: string; options: { label: string }[] }[];
      }
      const api = (
        window as unknown as {
          escritorio: {
            onInteractionRequest: (listener: (r: Req) => void) => unknown;
            answerPermission: (i: unknown) => Promise<{ ok: boolean; error?: { code: string } }>;
            answerQuestion: (i: unknown) => Promise<{ ok: boolean; error?: { code: string } }>;
          };
        }
      ).escritorio;
      api.onInteractionRequest((request) => {
        if (!ids.includes(request.toolUseId)) return;
        const started = Date.now();
        const binding = {
          sessionId: request.sessionId,
          requestId: request.requestId,
          toolUseId: request.toolUseId,
          inputSha256: request.inputSha256,
        };
        const call =
          request.kind === 'question'
            ? api.answerQuestion({
                ...binding,
                answers: Object.fromEntries(
                  (request.questions ?? []).map((q) => [q.question, q.options[0]?.label ?? '']),
                ),
              })
            : api.answerPermission({ ...binding, decision: chosen });
        void call.then((result) => {
          window.__e2eSameTick?.push({
            toolUseId: request.toolUseId,
            code: result.ok ? 'OK' : (result.error?.code ?? '?'),
            elapsedMs: Date.now() - started,
          });
        });
      });
    },
    { ids: toolUseIds, decision },
  );
}

export async function sameTickResults(
  page: Page,
): Promise<{ toolUseId: string; code: string; elapsedMs: number }[]> {
  return page.evaluate(() => [...(window.__e2eSameTick ?? [])]);
}

// ------------------------------------------------------------------------------------------ what the script received

interface TimelineEvent {
  readonly kind: string;
  readonly tool_use_id?: string;
  readonly action?: string;
  readonly payload: Record<string, unknown>;
}

/** Every event of a session, oldest first (`getSessionTimeline`, as the renderer reads it; already masked). */
export async function sessionEvents(page: Page, sessionId: string): Promise<TimelineEvent[]> {
  return page.evaluate(async (id) => {
    const api = (
      window as unknown as {
        escritorio: { getSessionTimeline: (input: unknown) => Promise<unknown> };
      }
    ).escritorio;
    const all: TimelineEvent[] = [];
    let cursor: string | undefined;
    for (let pageNo = 0; pageNo < 20; pageNo += 1) {
      const result = (await api.getSessionTimeline({
        sessionId: id,
        limit: 200,
        ...(cursor === undefined ? {} : { cursor }),
      })) as
        { ok: true; data: { items: TimelineEvent[]; nextCursor?: string | null } } | { ok: false };
      if (!result.ok) return all;
      all.push(...result.data.items);
      const next = result.data.nextCursor;
      if (typeof next !== 'string' || next === '') break;
      cursor = next;
    }
    return all;
  }, sessionId);
}

/** What the TechLead of the script said, in order: the text blocks of its assistant messages (`usage` events). */
export async function scriptSpeech(page: Page, sessionId: string): Promise<string[]> {
  const events = await sessionEvents(page, sessionId);
  const texts: string[] = [];
  for (const event of events) {
    if (event.kind !== 'usage') continue;
    const message = event.payload.message as { content?: unknown } | undefined;
    const content = Array.isArray(message?.content) ? (message.content as unknown[]) : [];
    for (const block of content) {
      const b = block as { type?: unknown; text?: unknown };
      if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text);
    }
  }
  return texts;
}

export interface ToolResult {
  readonly toolUseId: string;
  /** `tool_error` (deny, expiry, session closed) or `tool_end` (allowed / answered). */
  readonly error: boolean;
  /** What the script wrote in the tool result: the answers, the deny message, "Aprovado; ...". */
  readonly content: string;
}

/**
 * The tool results the script emitted: the decision the host gave it for each `toolUseId` (the scripted SDK writes the
 * tool result only after `canUseTool` returned). The proof that an answer reached, or did not reach, the script.
 */
export async function scriptToolResults(page: Page, sessionId: string): Promise<ToolResult[]> {
  const events = await sessionEvents(page, sessionId);
  return events
    .filter((event) => event.kind === 'tool_end' || event.kind === 'tool_error')
    .map((event) => {
      const block = (event.payload.block ?? {}) as { tool_use_id?: unknown; content?: unknown };
      return {
        toolUseId: typeof block.tool_use_id === 'string' ? block.tool_use_id : '',
        error: event.kind === 'tool_error',
        content: typeof block.content === 'string' ? block.content : '',
      };
    });
}

/** Waits until the script has the result of `toolUseId` and returns every result it has for it (there must be one). */
export async function expectScriptResult(
  page: Page,
  sessionId: string,
  toolUseId: string,
  expected: { readonly error: boolean; readonly content: string | RegExp },
): Promise<void> {
  await expect
    .poll(
      async () =>
        (await scriptToolResults(page, sessionId)).filter((r) => r.toolUseId === toolUseId).length,
      { message: `the script received the decision on ${toolUseId}`, timeout: 30_000 },
    )
    .toBeGreaterThan(0);
  const results = (await scriptToolResults(page, sessionId)).filter(
    (r) => r.toolUseId === toolUseId,
  );
  expect(results, `exactly one decision on ${toolUseId}`).toHaveLength(1);
  const [result] = results;
  expect(result?.error, `${toolUseId}: denied?`).toBe(expected.error);
  if (typeof expected.content === 'string') expect(result?.content).toBe(expected.content);
  else expect(result?.content).toMatch(expected.content);
}

/** The script has NOT received any decision on `toolUseId` (and said none of the texts). Checked now. */
export async function expectNoScriptResult(
  page: Page,
  sessionId: string,
  toolUseId: string,
  texts: readonly string[] = [],
): Promise<void> {
  const results = (await scriptToolResults(page, sessionId)).filter(
    (r) => r.toolUseId === toolUseId,
  );
  expect(results, `no decision on ${toolUseId} reached the script`).toEqual([]);
  const speech = await scriptSpeech(page, sessionId);
  for (const text of texts) expect(speech, `the script did not say "${text}"`).not.toContain(text);
}

// ------------------------------------------------------------------------------------------ processes

export interface ProcessRow {
  readonly pid: number;
  readonly parentPid: number;
  readonly name: string;
  /** WMI creation date (with the PID it identifies a process, PIDs are reused). */
  readonly created: string;
}

/** Every process of the machine (Windows, PowerShell + CIM). */
export function listProcessRows(): ProcessRow[] {
  const script =
    'Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ p = $_.ProcessId; pp = $_.ParentProcessId; ' +
    'n = $_.Name; c = [string]$_.CreationDate } } | ConvertTo-Json -Compress';
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
      timeout: 60_000,
    },
  );
  if (result.status !== 0 || result.stdout.trim() === '') {
    throw new Error(`could not list the processes: ${result.stderr}`);
  }
  const parsed = JSON.parse(result.stdout) as unknown;
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows.map((row) => {
    const item = row as Record<string, unknown>;
    return {
      pid: Number(item.p),
      parentPid: Number(item.pp),
      name: String(item.n),
      created: String(item.c),
    };
  });
}

/** The process `rootPid` and all its descendants. */
export function appProcessTree(rootPid: number): ProcessRow[] {
  const rows = listProcessRows();
  const tree: ProcessRow[] = [];
  const wanted = new Set([rootPid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) {
      if (wanted.has(row.pid) && !tree.includes(row)) {
        tree.push(row);
        grew = true;
      }
      if (wanted.has(row.parentPid) && !wanted.has(row.pid)) {
        wanted.add(row.pid);
        grew = true;
      }
    }
  }
  return tree;
}

/** The processes of `tree` still alive (same PID and same creation date). */
export function livingProcesses(tree: readonly ProcessRow[]): ProcessRow[] {
  const now = listProcessRows();
  return tree.filter((old) =>
    now.some((row) => row.pid === old.pid && row.created === old.created),
  );
}
