// Small helpers over the running app: waiting for the runtime, calling the preload API the way a renderer (or an XSS)
// would, and the locators every flow shares. Everything waits on STATE (web-first expectations), never on time.
import { expect, type Locator, type Page } from '@playwright/test';

/** `Result<T>` of @escritorio/contracts as the preload returns it. */
export type IpcResult<T = unknown> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly title?: string } };

/** What `getConnectionState` returns (contracts/ipc.ts `ConnectionStateSchema`). */
export interface ConnectionState {
  readonly ingest: 'live' | 'catching_up' | 'stopped';
  readonly controlServer: 'up' | 'down';
  readonly hooks: 'installed' | 'not_installed' | 'outdated' | 'broken';
  readonly lastEventAt: string | null;
  readonly pendingEvents?: number;
}

/** Calls `window.escritorio.<method>(input)` in the renderer. */
export async function callIpc<T = unknown>(
  page: Page,
  method: string,
  input?: unknown,
): Promise<IpcResult<T>> {
  return page.evaluate(
    async ([name, payload]) => {
      const api = (window as unknown as { escritorio?: Record<string, (...args: unknown[]) => unknown> })
        .escritorio;
      const fn = api?.[name as string];
      if (typeof fn !== 'function') throw new Error(`window.escritorio.${String(name)} is not a function`);
      return (await (payload === undefined ? fn() : fn(payload))) as IpcResult<T>;
    },
    [method, input] as const,
  );
}

/** `callIpc` that fails the test unless the call succeeded. */
export async function callIpcOk<T = unknown>(
  page: Page,
  method: string,
  input?: unknown,
): Promise<T> {
  const result = await callIpc<T>(page, method, input);
  if (!result.ok) throw new Error(`${method} failed: ${result.error.code}`);
  return result.data;
}

export async function connectionState(page: Page): Promise<ConnectionState> {
  return callIpcOk<ConnectionState>(page, 'getConnectionState');
}

export interface RuntimeExpectation {
  /** Wait for the control server (about 9 s after launch: key, ACL, utility process). Default false. */
  readonly control?: boolean;
}

/**
 * Waits for the runtime to be ready: the ingestor `live` and, when asked, the control server `up`. Polls
 * `getConnectionState` (the preload API) with the web-first poller.
 */
export async function waitForRuntime(page: Page, expectation: RuntimeExpectation = {}): Promise<void> {
  await expect
    .poll(
      async () => {
        const state = await connectionState(page).catch(() => undefined);
        return {
          ingest: state?.ingest,
          control: expectation.control === true ? state?.controlServer : 'not-required',
        };
      },
      { message: 'runtime ready (ingest live, control up when required)', timeout: 45_000 },
    )
    .toEqual({ ingest: 'live', control: expectation.control === true ? 'up' : 'not-required' });
}

/** The accessible list of agents of the open session (RF-22). */
export function agentList(page: Page): Locator {
  return page.getByRole('grid', { name: 'Agentes da sessão' });
}

/** A row of the accessible list, by the agent's display name (the start of the accessible name). */
export function agentRow(page: Page, displayName: string): Locator {
  return agentList(page).getByRole('row', { name: new RegExp(`^${escapeRegExp(displayName)}\\b`) });
}

/** The side panel of the selected agent (`complementary` named after the agent). */
export function agentPanel(page: Page, displayName: string): Locator {
  return page.getByRole('complementary', { name: displayName });
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The card link of a project in the building. */
export function sessionCardLink(page: Page, project: string): Locator {
  return page
    .getByRole('region', { name: /^(Ativas|Recentes)$/ })
    .getByRole('link', { name: new RegExp(`^${escapeRegExp(project)},`) })
    .first();
}

/** Opens the session of a project from the building and waits for the accessible list. */
export async function openSessionFromBuilding(page: Page, project: string): Promise<void> {
  await sessionCardLink(page, project).click();
  await expect(agentList(page)).toBeVisible();
}

/** Text of the cells of a row, in column order (Agente, Área, Estado, Ação atual, No estado há). */
export async function rowCells(row: Locator): Promise<string[]> {
  return row.getByRole('gridcell').allInnerTexts();
}

/** `ingest` states the renderer saw since the document started (see launch.ts), in order and without repeats. */
export async function ingestTrail(page: Page): Promise<string[]> {
  return page.evaluate(() => [...(window.__e2eIngestTrail ?? [])]);
}

export interface SessionSummaryLite {
  readonly sessionId: string;
  readonly status: 'active' | 'ended' | string;
  readonly eventCount?: number;
  readonly activeAgentTypes?: readonly string[];
  readonly needsAttention: boolean;
  readonly origin: string;
  readonly lastEventAt: string;
}

/** `listSessions` items (first page). */
export async function listSessions(page: Page): Promise<SessionSummaryLite[]> {
  const data = await callIpcOk<{ items: SessionSummaryLite[] }>(page, 'listSessions', {});
  return data.items;
}
