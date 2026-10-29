import type { NormalizedEvent } from '@escritorio/contracts';
import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  emit,
  ipcState,
  makeProject,
  makeSession,
  page,
  PROJECT_ID,
  ready,
  renderScreen,
  resetIpc,
  setQuery,
} from '@/components/shell/test-support';
import type { Overview } from '@/components/shell/use-overview';
import { resetPrefsForTests, updatePrefs } from '@/lib/prefs';

import { TeamChat } from './team-chat';

vi.mock('@/lib/ipc', async () => (await import('@/components/shell/test-support')).ipcModuleMock);

let pathname = '/';
let search = '';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
}));

let seq = 0;
function ev(
  sessionId: string,
  partial: Partial<NormalizedEvent> & Pick<NormalizedEvent, 'kind'>,
  minute: number,
): NormalizedEvent {
  seq += 1;
  return {
    event_id: `0192f0c0-0000-7000-8000-${String(seq).padStart(12, '0')}`,
    schema_version: 1,
    source: 'sdk',
    session_id: sessionId,
    project_dir: 'C:\\Users\\voce\\loja',
    redact_version: '0',
    ts: new Date(Date.now() + minute * 60_000).toISOString(),
    payload: {},
    ...partial,
  } as NormalizedEvent;
}

function call(sessionId: string, description: string, minute: number): NormalizedEvent {
  return ev(
    sessionId,
    {
      kind: 'tool_start',
      tool: 'Agent',
      tool_use_id: `tu-${String(minute)}`,
      target: 'lead-frontend',
      payload: { tool_input: { description, subagent_type: 'lead-frontend', prompt: 'faça' } },
    },
    minute,
  );
}

function overviewOf(sessions = [makeSession()]): Overview {
  return {
    sessions: { ...ready(page(sessions)), refetch: vi.fn() },
    projects: { ...ready(page([makeProject()])), refetch: vi.fn() },
    pending: [],
    projectName: (id) => (id === PROJECT_ID ? 'loja' : ''),
  } as Overview;
}

beforeEach(() => {
  resetIpc();
  resetPrefsForTests();
  window.localStorage.clear();
  pathname = '/';
  search = '';
});

describe('TeamChat', () => {
  it('shows the conversation of the session on screen, in plain words', () => {
    pathname = '/sessao/';
    search = 'id=sess-b';
    setQuery('getSessionTimeline', (input: unknown) =>
      ready(
        page(
          (input as { sessionId: string }).sessionId === 'sess-b'
            ? [
                ev(
                  'sess-b',
                  { kind: 'prompt', payload: { prompt: '/techlead faz a landing' } },
                  -5,
                ),
                call('sess-b', 'O1-FE-01 landing completa', -4),
              ]
            : [],
        ),
      ),
    );
    renderScreen(
      <TeamChat overview={overviewOf([makeSession(), makeSession({ sessionId: 'sess-b' })])} />,
    );
    const chat = screen.getByRole('region', { name: 'Conversa do time' });
    expect(within(chat).getByText('faz a landing')).toBeInTheDocument();
    expect(within(chat).getByText(/^Frontend, .*: landing completa\.$/)).toBeInTheDocument();
    expect(within(chat).getByText(/^TechLead → Lead de Frontend · /)).toBeInTheDocument();
    const asked = ipcState.calls
      .filter((c) => c.method === 'getSessionTimeline')
      .map((c) => JSON.stringify(c.input));
    expect(asked.some((text) => text.includes('"sessionId":"sess-b"'))).toBe(true);
  });

  it('follows the most recent session outside a session screen and adds the live lines', () => {
    setQuery('getSessionTimeline', ready(page([])));
    renderScreen(<TeamChat overview={overviewOf()} />);
    expect(screen.getByText(/Ninguém conversou ainda/)).toBeInTheDocument();
    emit('onEvents', {
      events: [call('sess-a', 'arrumar o menu', 1), call('outra-sessao-1', 'não é daqui', 1)],
    });
    expect(screen.getByText(/^Frontend, .*: arrumar o menu\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/não é daqui/)).not.toBeInTheDocument();
  });

  it('minimizes to a button that counts the new lines, and remembers it', () => {
    setQuery('getSessionTimeline', ready(page([call('sess-a', 'antiga', -10)])));
    renderScreen(<TeamChat overview={overviewOf()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Minimizar a conversa do time' }));
    expect(screen.queryByRole('region', { name: 'Conversa do time' })).not.toBeInTheDocument();
    const launcher = screen.getByRole('button', { name: 'Abrir a conversa do time' });
    expect(launcher).toHaveFocus();
    expect(window.localStorage.getItem('escritorio.ui-prefs.v1')).toContain('"teamChatOpen":false');

    emit('onEvents', { events: [call('sess-a', 'nova tarefa', 5)] });
    expect(
      screen.getByRole('button', { name: 'Abrir a conversa do time (1 nova)' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Abrir a conversa do time/ }));
    expect(screen.getByRole('region', { name: 'Conversa do time' })).toBeInTheDocument();
  });

  it('closes with Escape', () => {
    setQuery('getSessionTimeline', ready(page([])));
    renderScreen(<TeamChat overview={overviewOf()} />);
    fireEvent.keyDown(screen.getByRole('region', { name: 'Conversa do time' }), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Abrir a conversa do time' })).toBeInTheDocument();
  });

  it('says so when there is no session yet', () => {
    updatePrefs({ teamChatOpen: true });
    renderScreen(<TeamChat overview={overviewOf([])} />);
    expect(screen.getByText(/Nenhuma sessão ainda/)).toBeInTheDocument();
  });

  it('shows agent text as text only', () => {
    setQuery(
      'getSessionTimeline',
      ready(page([call('sess-a', '<img src=x onerror=alert(1)> limpar', 1)])),
    );
    const { container } = renderScreen(<TeamChat overview={overviewOf()} />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(/<img src=x onerror=alert\(1\)> limpar/)).toBeInTheDocument();
  });
});
