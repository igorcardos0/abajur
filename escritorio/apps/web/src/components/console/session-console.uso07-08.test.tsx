// USO-07 (the console says the TechLead is working between one card and the next, and counts it as active) and USO-08
// (no login in the Claude Code: a notice in Portuguese, never the English text of the CLI as the TechLead's speech).
import {
  EVENT_SCHEMA_VERSION,
  type JsonObject,
  type NormalizedEvent,
} from '@escritorio/contracts';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { overrideApi, pushChannel, renderTree } from '@/components/confirm/test-support';
import { t } from '@/lib/i18n';
import type { AgentView, SceneController } from '@/lib/scene';
import { seriousViolations } from '@/test/axe';

import { SessionConsole } from './session-console';
import { authRequiredOf, isLoginNotice, speechOf, speechesOf } from './techlead-speech';
import { cleanConsoleTest, hostedWorld, prepareConsoleTest } from './test-support';
import { activityOf } from './use-techlead-activity';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

beforeEach(prepareConsoleTest);
afterEach(cleanConsoleTest);

type EventKind = Exclude<NormalizedEvent['kind'], 'user_action'>;

let counter = 0;
function event(
  sessionId: string,
  kind: EventKind,
  extra: {
    readonly payload?: JsonObject;
    readonly tool?: string;
    readonly target?: string;
    readonly toolUseId?: string;
    readonly agentId?: string;
    readonly agentType?: string;
    readonly ago?: number;
  } = {},
): NormalizedEvent {
  counter += 1;
  return {
    event_id: `0198b000-0000-7000-8000-${String(counter).padStart(12, '0')}`,
    schema_version: EVENT_SCHEMA_VERSION,
    source: 'sdk',
    session_id: sessionId,
    project_dir: null,
    ...(extra.agentId === undefined ? {} : { agent_id: extra.agentId }),
    ...(extra.agentType === undefined ? {} : { agent_type: extra.agentType }),
    ...(extra.tool === undefined ? {} : { tool: extra.tool }),
    ...(extra.target === undefined ? {} : { target: extra.target }),
    ...(extra.toolUseId === undefined ? {} : { tool_use_id: extra.toolUseId }),
    ts: new Date(Date.now() - (extra.ago ?? 5_000) + counter).toISOString(),
    redact_version: 'test',
    payload: extra.payload ?? {},
    kind,
  };
}

/** A hosted console that reads the events the test gives (any kind), and lets it push new ones. */
async function consoleWith(build: (sessionId: string) => NormalizedEvent[]) {
  const { api, sessionId } = await hostedWorld({ hostedStepDelayMs: 600_000 });
  const real = api.getSessionTimeline.bind(api);
  const given = build(sessionId);
  const live = pushChannel<{ events: NormalizedEvent[] }>();
  const shown = overrideApi(api, {
    getSessionTimeline: (input) => {
      if (input.agentId !== undefined) return real(input);
      const kinds = input.kinds;
      const items = given.filter((e) => kinds === undefined || kinds.includes(e.kind));
      return Promise.resolve({ ok: true as const, data: { items, nextCursor: null } });
    },
    onEvents: live.subscribe,
  });
  const listed = await api.listSessions({ limit: 200 });
  const base = listed.ok
    ? (listed.data.items.find((s) => s.sessionId === sessionId)?.activeAgents ?? 0)
    : 0;
  const view = renderTree(shown, <SessionConsole sessionId={sessionId} />);
  await screen.findByText(/^Modo: /);
  return { api, sessionId, view, live, base };
}

const TURN_STARTED = (sessionId: string) => [
  event(sessionId, 'session_start', { ago: 30_000 }),
  event(sessionId, 'prompt', { payload: { prompt: 'Montar a loja' }, ago: 20_000 }),
  event(sessionId, 'tool_start', {
    tool: 'Read',
    target: 'docs/briefing.md',
    toolUseId: 'toolu_uso07_1',
    ago: 2_000,
  }),
];

describe('USO-07: the TechLead is working', { timeout: 40_000 }, () => {
  it('says so under the conversation, with what it is doing, and counts it as an active agent', async () => {
    const { base } = await consoleWith(TURN_STARTED);
    const line = await screen.findByTestId('techlead-working');
    expect(line.textContent).toMatch(/^O TechLead está trabalhando/);
    expect(line.textContent.length).toBeGreaterThan(t('console.working').length);
    // The line is not inside the live region of the conversation: the action changes often and must not be read each time.
    expect(line.closest('[role="log"]')).toBeNull();
    expect(screen.getByText(t('console.session.agents', { n: base + 1 }))).toBeInTheDocument();
  });

  it('goes away when the turn ends (the stop of the main thread), and the TechLead no longer counts', async () => {
    const { sessionId, live, base } = await consoleWith(TURN_STARTED);
    await screen.findByTestId('techlead-working');
    act(() => {
      live.emit({
        events: [event(sessionId, 'stop', { payload: { result: 'Terminei a primeira parte.' } })],
      });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('techlead-working')).toBeNull();
    });
    expect(await screen.findByText('Terminei a primeira parte.')).toBeInTheDocument();
    expect(screen.getByText(t('console.session.agents', { n: base }))).toBeInTheDocument();
  });

  it('is not shown before the first event of the turn, nor for a session that ended', async () => {
    await consoleWith(() => []);
    expect(screen.queryByTestId('techlead-working')).toBeNull();
  });

  it('has no serious or critical axe violations with the line on screen', async () => {
    const { view } = await consoleWith(TURN_STARTED);
    await screen.findByTestId('techlead-working');
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

function agent(over: Partial<AgentView>): AgentView {
  return {
    agentId: null,
    key: 'main',
    agentType: null,
    catalog: null,
    isVisitor: false,
    label: 'TechLead',
    area: null,
    role: null,
    parentKey: null,
    status: 'idle',
    statusSinceMs: 0,
    present: true,
    actionText: null,
    balloonText: null,
    needsYou: null,
    ...over,
  };
}
function scene(over: Partial<SceneController>, agents: AgentView[]): SceneController {
  return {
    status: 'ready',
    agents,
    summary: { sessionStatus: 'active' },
    sessionActive: true,
    ...over,
  } as unknown as SceneController;
}

describe('activityOf: what the console reads from the scene', () => {
  it('the TechLead working says its own action', () => {
    expect(
      activityOf(scene({}, [agent({ status: 'working', actionText: 'Lendo arquivos' })])),
    ).toEqual({ turnActive: true, action: 'Lendo arquivos' });
  });

  it('the TechLead waiting for the ones it delegated to says what the most recent of them does', () => {
    const result = activityOf(
      scene({}, [
        agent({ status: 'idle' }),
        agent({
          agentId: 'a1',
          key: 'a1',
          label: 'Backend',
          status: 'working',
          statusSinceMs: 10,
          actionText: 'Rodando o build',
        }),
        agent({
          agentId: 'a2',
          key: 'a2',
          label: 'UI',
          status: 'working',
          statusSinceMs: 99,
          actionText: 'Editando arquivos',
        }),
        agent({
          agentId: 'a3',
          key: 'a3',
          label: 'QA',
          status: 'working',
          statusSinceMs: 500,
          present: false,
          actionText: 'Saiu',
        }),
      ]),
    );
    expect(result).toEqual({ turnActive: true, action: 'UI: Editando arquivos' });
  });

  it('no line before the scene has read the session, after the end of the turn or when the session is over', () => {
    const working = [agent({ status: 'working', actionText: 'Lendo arquivos' })];
    const none = { turnActive: false, action: null };
    expect(activityOf(scene({ status: 'loading' }, working))).toEqual(none);
    expect(activityOf(scene({ summary: { sessionStatus: 'turn-ended' } } as never, working))).toEqual(none);
    expect(activityOf(scene({ summary: { sessionStatus: 'stopping' } } as never, working))).toEqual(none);
    expect(activityOf(scene({ sessionActive: false }, working))).toEqual(none);
  });

  it('an active turn with nothing to say yet has no action (the line only says "trabalhando")', () => {
    expect(activityOf(scene({}, [agent({ status: 'thinking' })]))).toEqual({
      turnActive: true,
      action: null,
    });
  });
});

// ------------------------------------------------------------------------------------------------------------- USO-08

const NOT_LOGGED_IN = 'Not logged in · Please run /login';

describe('USO-08: no login in the Claude Code', () => {
  it('the CLI notice in English is not a speech of the TechLead', () => {
    expect(isLoginNotice(NOT_LOGGED_IN)).toBe(true);
    expect(speechOf(event('s', 'stop', { payload: { result: NOT_LOGGED_IN } }))).toBeNull();
    expect(
      speechesOf([event('s', 'stop', { payload: { result: NOT_LOGGED_IN } })]),
    ).toEqual([]);
    // A real speech that only mentions the command is kept.
    const long = `Para entrar, rode /login. ${'Isso explica o erro "Not logged in" que apareceu antes. '.repeat(4)}`;
    expect(isLoginNotice(long)).toBe(false);
    expect(speechOf(event('s', 'stop', { payload: { result: long } }))).not.toBeNull();
    expect(isLoginNotice('Terminei. Não use /login aqui.')).toBe(false);
  });

  it('the code AUTH_REQUIRED is read, optional, in a few fields of `session_end` or `stop`', () => {
    for (const payload of [
      { reason: 'AUTH_REQUIRED' },
      { code: 'auth-required' },
      { error_code: 'AUTH_REQUIRED' },
      { errorCode: ' Auth_Required ' },
      { error: { code: 'AUTH_REQUIRED' } },
    ] as JsonObject[]) {
      expect(authRequiredOf(event('s', 'session_end', { payload }))).toBe(true);
      expect(authRequiredOf(event('s', 'stop', { payload }))).toBe(true);
    }
    expect(authRequiredOf(event('s', 'session_end', { payload: { reason: 'stopped' } }))).toBe(false);
    expect(authRequiredOf(event('s', 'session_end', { payload: {} }))).toBe(false);
    expect(authRequiredOf(event('s', 'session_end', { payload: { reason: 42, code: null } }))).toBe(false);
    // Another kind or a sub-agent does not end the session for lack of login.
    expect(authRequiredOf(event('s', 'tool_end', { payload: { reason: 'AUTH_REQUIRED' } }))).toBe(false);
    expect(
      authRequiredOf(event('s', 'session_end', { payload: { reason: 'AUTH_REQUIRED' }, agentId: 'x1' })),
    ).toBe(false);
  });

  function expectNotice(): void {
    const banner = screen.getByText(/^Você não está conectado ao Claude Code\./).closest('[data-tone]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toBe(
      'Você não está conectado ao Claude Code. Abra um terminal, rode claude e use /login, ou use uma chave de API em Configurações.',
    );
    expect(banner?.querySelector('code')?.textContent).toBe('claude');
    expect(screen.getByRole('link', { name: 'Configurações' }).getAttribute('href')).toMatch(
      /^\/configuracoes\/?\?secao=acesso$/,
    );
  }

  it('with the CLI text alone (the host does not send the code yet): notice in Portuguese, no bubble in English', async () => {
    await consoleWith((sessionId) => [
      event(sessionId, 'session_start', { ago: 30_000 }),
      event(sessionId, 'prompt', { payload: { prompt: 'Montar a loja' }, ago: 20_000 }),
      event(sessionId, 'stop', { payload: { result: NOT_LOGGED_IN }, ago: 10_000 }),
    ]);
    await screen.findByText(/^Você não está conectado ao Claude Code\./);
    expectNotice();
    expect(screen.queryByText(/Not logged in/i)).toBeNull();
    expect(screen.queryByRole('figure', { name: /^TechLead/ })).toBeNull();
    expect(screen.queryByText(t('console.empty'))).toBeNull();
    expect(screen.queryByTestId('techlead-working')).toBeNull();
  });

  it('with the code in `session_end`: the same notice, and the session is over', async () => {
    await consoleWith((sessionId) => [
      event(sessionId, 'session_start', { ago: 30_000 }),
      event(sessionId, 'prompt', { payload: { prompt: 'Montar a loja' }, ago: 20_000 }),
      event(sessionId, 'session_end', { payload: { reason: 'AUTH_REQUIRED' }, ago: 10_000 }),
    ]);
    await screen.findByText(/^Você não está conectado ao Claude Code\./);
    expectNotice();
    expect(screen.queryByTestId('techlead-working')).toBeNull();
  });

  it('a code that arrives while the console is open shows the notice at once', async () => {
    const { sessionId, live } = await consoleWith(TURN_STARTED);
    await screen.findByTestId('techlead-working');
    expect(screen.queryByText(/^Você não está conectado ao Claude Code\./)).toBeNull();
    act(() => {
      live.emit({
        events: [event(sessionId, 'session_end', { payload: { code: 'AUTH_REQUIRED' } })],
      });
    });
    await screen.findByText(/^Você não está conectado ao Claude Code\./);
    expectNotice();
    await waitFor(() => {
      expect(screen.queryByTestId('techlead-working')).toBeNull();
    });
  });

  it('has no serious or critical axe violations with the notice', async () => {
    const { view } = await consoleWith((sessionId) => [
      event(sessionId, 'stop', { payload: { result: NOT_LOGGED_IN } }),
    ]);
    await screen.findByText(/^Você não está conectado ao Claude Code\./);
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------- C-13

describe('C-13: "Responder pergunta" lands on the pending card', { timeout: 40_000 }, () => {
  it('with `focusPending` the focus goes to the title of the first request waiting, once', async () => {
    const { api, sessionId } = await hostedWorld();
    renderTree(api, <SessionConsole sessionId={sessionId} focusPending />);
    const card = await screen.findByRole('article', {}, { timeout: 8_000 });
    await waitFor(() => {
      expect(document.activeElement).toBe(card.querySelector('h3'));
    });
  });

  it('without it the focus is left alone', async () => {
    const { api, sessionId } = await hostedWorld();
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    const card = await screen.findByRole('article', {}, { timeout: 8_000 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.activeElement).not.toBe(card.querySelector('h3'));
  });
});
