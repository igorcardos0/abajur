// USO-13: the console of a hosted session after the app was closed and opened again. The timeline has everything the user did
// (questions, permissions, the plan, messages); the console rebuilds the cards in their final state and goes on with the live
// events without repeating them.
import {
  EVENT_SCHEMA_VERSION,
  type JsonObject,
  type NormalizedEvent,
  type UserActionEvent,
} from '@escritorio/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { overrideApi, pushChannel, renderTree } from '@/components/confirm/test-support';
import { t } from '@/lib/i18n';
import { seriousViolations } from '@/test/axe';

import { buildHistory, sameRequest } from './history-model';
import type { PendingInteraction } from './interaction-model';
import { SessionConsole } from './session-console';
import { cleanConsoleTest, hostedWorld, prepareConsoleTest } from './test-support';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

beforeEach(prepareConsoleTest);
afterEach(cleanConsoleTest);

const BASE = Date.now() - 3 * 3_600_000;
let counter = 0;
let clock = BASE;

type Observed = 'prompt' | 'question' | 'permission_request' | 'session_start';

function observed(
  sessionId: string,
  kind: Observed,
  extra: {
    readonly tool?: string;
    readonly target?: string;
    readonly toolUseId?: string;
    readonly agentId?: string;
    readonly payload?: JsonObject;
  } = {},
): NormalizedEvent {
  counter += 1;
  clock += 60_000;
  return {
    event_id: `0198c000-0000-7000-8000-${String(counter).padStart(12, '0')}`,
    schema_version: EVENT_SCHEMA_VERSION,
    source: 'sdk',
    session_id: sessionId,
    project_dir: null,
    ...(extra.agentId === undefined ? {} : { agent_id: extra.agentId }),
    ...(extra.tool === undefined ? {} : { tool: extra.tool }),
    ...(extra.target === undefined ? {} : { target: extra.target }),
    ...(extra.toolUseId === undefined ? {} : { tool_use_id: extra.toolUseId }),
    ts: new Date(clock).toISOString(),
    redact_version: 'test',
    payload: extra.payload ?? {},
    kind,
  };
}

function action(
  sessionId: string,
  what: UserActionEvent['action'],
  extra: {
    readonly outcome?: UserActionEvent['outcome'];
    readonly tool?: string;
    readonly toolUseId?: string;
    readonly sha?: string;
  } = {},
): NormalizedEvent {
  counter += 1;
  clock += 10_000;
  return {
    event_id: `0198c000-0000-7000-8000-${String(counter).padStart(12, '0')}`,
    schema_version: EVENT_SCHEMA_VERSION,
    source: 'app',
    session_id: sessionId,
    project_dir: null,
    ...(extra.tool === undefined ? {} : { tool: extra.tool }),
    ...(extra.toolUseId === undefined ? {} : { tool_use_id: extra.toolUseId }),
    ts: new Date(clock).toISOString(),
    redact_version: 'user-action-1',
    payload: {},
    kind: 'user_action',
    action: what,
    outcome: extra.outcome ?? 'applied',
    confirmation: 'card',
    ...(extra.sha === undefined ? {} : { content_sha256: extra.sha }),
  };
}

const QUESTION: JsonObject = {
  questions: [
    {
      question: 'Qual pilha usar no projeto?',
      header: 'Pilha',
      multiSelect: false,
      options: [
        { label: 'Next.js', description: 'SSR e rotas' },
        { label: 'Vite', description: 'SPA leve' },
      ],
    },
  ],
};

/** What the database holds for a session closed after: 1 question, 3 permissions, the plan, 1 message (written twice) and 1 request nobody answered. */
function pastOf(sessionId: string): NormalizedEvent[] {
  clock = BASE;
  return [
    observed(sessionId, 'session_start'),
    observed(sessionId, 'prompt', { payload: { prompt: 'Montar a loja' } }),
    observed(sessionId, 'question', {
      tool: 'AskUserQuestion',
      toolUseId: 'toolu_q1',
      payload: { tool_input: QUESTION },
    }),
    action(sessionId, 'answer_question', {
      tool: 'AskUserQuestion',
      toolUseId: 'toolu_q1',
      sha: 'a'.repeat(64),
    }),
    observed(sessionId, 'permission_request', {
      tool: 'Bash',
      target: 'npm test',
      payload: { tool_input: { command: 'npm test' } },
    }),
    action(sessionId, 'approve_once', { tool: 'Bash', sha: 'b'.repeat(64) }),
    observed(sessionId, 'permission_request', {
      tool: 'Bash',
      target: 'rm -rf dist',
      payload: { tool_input: { command: 'rm -rf dist' } },
    }),
    action(sessionId, 'deny', { tool: 'Bash', sha: 'c'.repeat(64) }),
    observed(sessionId, 'permission_request', {
      tool: 'ExitPlanMode',
      payload: { tool_input: { plan: '# Plano\n\n1. catálogo\n2. carrinho' } },
    }),
    action(sessionId, 'approve_once', { tool: 'ExitPlanMode', sha: 'd'.repeat(64) }),
    action(sessionId, 'message', { outcome: 'queued', sha: 'e'.repeat(64) }),
    action(sessionId, 'message', { outcome: 'delivered', sha: 'e'.repeat(64) }),
    action(sessionId, 'message', { outcome: 'rejected', sha: 'f'.repeat(64) }),
    observed(sessionId, 'permission_request', {
      tool: 'Edit',
      payload: { tool_input: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' } },
    }),
  ];
}

/** An app opened again: nothing pending in the main, the whole past in the timeline, channels for what comes live. */
async function reopened(build: (sessionId: string) => NormalizedEvent[] = pastOf) {
  const { api, sessionId } = await hostedWorld({ hostedStepDelayMs: 600_000 });
  const given = build(sessionId);
  const events = pushChannel<{ events: NormalizedEvent[] }>();
  const requests = pushChannel<PendingInteraction>();
  const pages: number[] = [];
  const shown = overrideApi(api, {
    getSessionTimeline: (input) => {
      if (input.agentId !== undefined) return api.getSessionTimeline(input);
      const kinds = input.kinds;
      const matching = given.filter((e) => kinds === undefined || kinds.includes(e.kind));
      // Small pages when the console asks for its three kinds, so it has to follow the cursor.
      const from = input.cursor === undefined ? 0 : Number(input.cursor);
      const size = kinds?.includes('user_action') === true ? 2 : Math.max(matching.length, 1);
      if (kinds?.includes('user_action') === true) pages.push(from);
      return Promise.resolve({
        ok: true as const,
        data: {
          items: matching.slice(from, from + size),
          nextCursor: from + size < matching.length ? String(from + size) : null,
        },
      });
    },
    listPendingInteractions: () => Promise.resolve({ ok: true as const, data: { items: [] } }),
    onEvents: events.subscribe,
    onInteractionRequest: requests.subscribe,
  });
  const view = renderTree(shown, <SessionConsole sessionId={sessionId} />);
  return { api, sessionId, view, events, requests, pages };
}

describe('buildHistory: the cards of the past, from the events', () => {
  const S = 'sessao-historico-1';

  it('pairs each answer with its request, by tool use first and by tool and order otherwise', () => {
    const history = buildHistory(pastOf(S));
    expect(
      history.items.map((i) => [
        i.interaction.toolName,
        i.resolution?.kind ?? null,
        i.interaction.kind,
      ]),
    ).toEqual([
      ['AskUserQuestion', 'answered', 'question'],
      ['Bash', 'allow-once', 'permission'],
      ['Bash', 'deny', 'permission'],
      ['ExitPlanMode', 'plan-approved', 'permission'],
      ['Edit', null, 'permission'],
    ]);
    expect(history.items.every((i) => i.historic === true)).toBe(true);
    // The questions come out of the input, and the hash of the displayed input kept by the trail is carried.
    expect(history.items[0]?.interaction.questions?.[0]?.options).toHaveLength(2);
    expect(history.items[1]?.interaction.inputSha256).toBe('b'.repeat(64));
  });

  it('a message sent is one note even when the trail repeats it; a refused one is no note', () => {
    expect(buildHistory(pastOf(S)).notes).toHaveLength(1);
  });

  it('an action that did not happen (cancelled, failed) leaves the request without an answer', () => {
    const events = [
      observed(S, 'permission_request', {
        tool: 'Bash',
        payload: { tool_input: { command: 'ls' } },
      }),
      action(S, 'approve_once', { tool: 'Bash', outcome: 'cancelled' }),
      action(S, 'approve_once', { tool: 'Bash', outcome: 'failed' }),
    ];
    expect(buildHistory(events).items[0]?.resolution).toBeNull();
  });

  it('events without a tool or a date are ignored, and a request of an agent keeps its agent', () => {
    const events = [
      observed(S, 'permission_request', { payload: {} }),
      observed(S, 'permission_request', { tool: 'Read', agentId: 'agente-1', payload: {} }),
      { ...observed(S, 'permission_request', { tool: 'Read' }), ts: 'ontem' },
    ];
    const items = buildHistory(events).items;
    expect(items).toHaveLength(1);
    expect(items[0]?.interaction.agentId).toBe('agente-1');
  });

  it('a real request is the same as the one of the timeline by tool use, or by tool, agent and instant', () => {
    const [historic] = buildHistory([
      observed(S, 'permission_request', { tool: 'Bash', toolUseId: 'toolu_x', payload: {} }),
    ]).items;
    if (historic === undefined) throw new Error('item');
    const real = { ...historic.interaction, requestId: 'real', toolUseId: 'toolu_x' };
    expect(sameRequest(real, historic.interaction)).toBe(true);
    expect(sameRequest({ ...real, toolUseId: 'outro' }, historic.interaction)).toBe(true);
    expect(
      sameRequest({ ...real, toolUseId: 'outro', toolName: 'Edit' }, historic.interaction),
    ).toBe(false);
    const later = new Date(Date.parse(real.createdAt) + 60_000).toISOString();
    expect(
      sameRequest({ ...real, toolUseId: 'outro', createdAt: later }, historic.interaction),
    ).toBe(false);
  });
});

describe('SessionConsole: app opened again', { timeout: 40_000 }, () => {
  it('shows the question, the permissions, the plan and the messages in their final state', async () => {
    const { pages } = await reopened();
    await waitFor(() => {
      expect(screen.getAllByRole('article')).toHaveLength(5);
    });
    const cards = screen.getAllByRole('article') as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    // In order of time, each one with the sentence of its end.
    expect(within(cards[0]).getByText(/^Respondido às \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(within(cards[1]).getByText(/^Aprovado uma vez às \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(within(cards[2]).getByText(/^Negado às \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(within(cards[3]).getByText(/^Plano aprovado às \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(within(cards[4]).getByText(t('console.permission.closed.expired'))).toBeInTheDocument();
    // None of them can be answered anymore.
    expect(screen.queryByRole('button', { name: t('console.permission.approve-once') })).toBeNull();
    // One note for the message, without its words.
    expect(screen.getAllByText(/^Você mandou uma mensagem às \d{2}:\d{2}\.$/)).toHaveLength(1);
    // The timeline was read to the end, page after page.
    expect(pages).toEqual([0, 2, 4, 6, 8, 10]);
    // They are not "pending".
    expect(screen.getByText(t('console.pending', { n: 0 }))).toBeInTheDocument();
  });

  it('a request the timeline showed and that arrives live is one card, and the real one can be answered', async () => {
    const { sessionId, requests } = await reopened((id) => [
      observed(id, 'permission_request', {
        tool: 'Bash',
        toolUseId: 'toolu_live',
        payload: { tool_input: { command: 'npm run build' } },
      }),
    ]);
    await waitFor(() => {
      expect(screen.getAllByRole('article')).toHaveLength(1);
    });
    expect(screen.getByText(t('console.permission.closed.expired'))).toBeInTheDocument();
    const createdAt = new Date().toISOString();
    act(() => {
      requests.emit({
        requestId: '0198c111-0000-7000-8000-000000000001',
        toolUseId: 'toolu_live',
        sessionId,
        agentId: null,
        kind: 'permission',
        toolName: 'Bash',
        input: { command: 'npm run build' },
        inputSha256: '1'.repeat(64),
        createdAt,
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      });
    });
    await waitFor(() => {
      expect(screen.queryByText(t('console.permission.closed.expired'))).toBeNull();
    });
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: t('console.permission.approve-once') }),
    ).toBeInTheDocument();
  });

  it('a session that ended says so on the request nobody answered', async () => {
    const { api, sessionId } = await hostedWorld({ hostedStepDelayMs: 600_000 });
    const given = pastOf(sessionId);
    const shown = overrideApi(api, {
      getHostedSessionInfo: () =>
        Promise.resolve({
          ok: true as const,
          data: {
            hostedSessionId: '0198a000-0000-7000-8000-00000000f001',
            access: 'claude-login' as const,
            permissionMode: 'default' as const,
            projectSettingsLoaded: false,
            state: 'ended' as const,
            startedAt: new Date(Date.now() - 3_600_000).toISOString(),
          },
        }),
      getSessionTimeline: (input) =>
        Promise.resolve({
          ok: true as const,
          data: {
            items: given.filter((e) => input.kinds === undefined || input.kinds.includes(e.kind)),
            nextCursor: null,
          },
        }),
      listPendingInteractions: () => Promise.resolve({ ok: true as const, data: { items: [] } }),
    });
    renderTree(shown, <SessionConsole sessionId={sessionId} />);
    await waitFor(() => {
      expect(screen.getAllByRole('article')).toHaveLength(5);
    });
    expect(screen.getByText(t('console.permission.session-closed'))).toBeInTheDocument();
  });

  it('has no serious or critical axe violations with the rebuilt history', async () => {
    const { view } = await reopened();
    await waitFor(() => {
      expect(screen.getAllByRole('article')).toHaveLength(5);
    });
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});
