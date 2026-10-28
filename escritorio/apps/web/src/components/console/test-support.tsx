// Test support of the console (never imported by production code): a fixture adapter with a hosted session already running its
// scripted TechLead, finders for the cards, and a shortcut that answers the question and the plan through the API.
import { screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import { resetControlStore } from '@/components/agent-panel/control-store';
import { createRealtimeApi, first } from '@/components/confirm/test-support';
import { setViewportWidth } from '@/components/shell/test-support';
import type { FixtureApi, FixtureApiOptions } from '@/lib/fixtures';

import { resetApiKeyChange } from './api-key-change';
import { rememberHostedSession, resetHostedInfo } from './hosted-info';

const apis: FixtureApi[] = [];

/** Call in `beforeEach`: clean memory stores, a focused window (jsdom says it is not) and the standard width. */
export function prepareConsoleTest(): void {
  resetControlStore();
  resetHostedInfo();
  resetApiKeyChange();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  setViewportWidth(1440);
}

/** Call in `afterEach`. */
export function cleanConsoleTest(): void {
  vi.restoreAllMocks();
  for (const api of apis.splice(0)) api.fixture.dispose();
}

/** A fixture adapter with a hosted session already running its script; returns the session id. */
export async function hostedWorld(options: FixtureApiOptions = {}) {
  const api = createRealtimeApi({
    ...options,
    scenario: { hostedSession: 'running', ...options.scenario },
  });
  apis.push(api);
  await api.fixture.ready();
  const sessions = await api.listSessions({ limit: 200 });
  if (!sessions.ok) throw new Error('sessions');
  const hosted = first(sessions.data.items.filter((s) => s.origin === 'hosted'));
  rememberHostedSession(hosted.sessionId, {
    permissionMode: options.scenario?.hostedMode ?? 'default',
    access: 'claude-login',
    loadProjectSettings: false,
    projectItems: [],
  });
  return { api, sessionId: hosted.sessionId };
}

/** The `index`-th card (article) with this title, waiting for it to show up. */
export async function card(name: string | RegExp, index = 0): Promise<HTMLElement> {
  return waitFor(
    () => {
      const found = screen.queryAllByRole('article', { name });
      const one = found[index];
      if (one === undefined) throw new Error(`no card ${String(name)} #${String(index)}`);
      return one;
    },
    { timeout: 8_000 },
  );
}

/** Waits until a guarded button is enabled (the guard of 700 ms passed). */
export async function unlocked(button: HTMLElement): Promise<void> {
  await waitFor(() => {
    if (button.getAttribute('aria-disabled') !== null) throw new Error('still locked');
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Answers the question and the plan straight through the API, as the cards would, after the 700 ms of the guard. */
export async function answerUntilPermissions(api: FixtureApi, sessionId: string): Promise<void> {
  const next = async () => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const list = await api.listPendingInteractions({ sessionId });
      const item = list.ok ? list.data.items[0] : undefined;
      if (item !== undefined) return item;
      await sleep(50);
    }
    throw new Error('nothing pending');
  };
  const q = await next();
  await sleep(800);
  await api.answerQuestion({
    sessionId,
    requestId: q.requestId,
    toolUseId: q.toolUseId,
    inputSha256: q.inputSha256,
    answers: Object.fromEntries(
      (q.questions ?? []).map((question) => [question.question, question.options[0]?.label ?? '']),
    ),
  });
  await sleep(100);
  const plan = await next();
  await sleep(800);
  await api.answerPermission({
    sessionId,
    requestId: plan.requestId,
    toolUseId: plan.toolUseId,
    inputSha256: plan.inputSha256,
    decision: 'allow_once',
  });
}
