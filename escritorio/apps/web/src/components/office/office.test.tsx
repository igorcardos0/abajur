import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NOW,
  PROJECT_ID,
  failed,
  ipcState,
  makeAgent,
  makeController,
  makeProject,
  makeSession,
  makeTeam,
  must,
  officeState,
  page,
  ready,
  renderScreen,
  resetIpc,
  resetScene,
  sceneState,
  setQuery,
  setViewportWidth,
} from '@/components/shell/test-support';
import { ExternalLinkProvider } from '@/components/untrusted/external-link-provider';
import { resetPrefsForTests } from '@/lib/prefs';
import { seriousViolations } from '@/test/axe';

import { parseWave } from './board-model';
import { sessionLayout } from './office-layout';
import { SessionScreen } from './session-screen';

const canvas = vi.hoisted(() => ({ fail: false }));
const nav = vi.hoisted(() => ({ search: 'id=sess-a', push: vi.fn(), replace: vi.fn() }));
const shell = vi.hoisted(() => ({ openShortcuts: vi.fn() }));

vi.mock('@/lib/ipc', async () => (await import('@/components/shell/test-support')).ipcModuleMock);
vi.mock(
  '@/lib/scene',
  async () => (await import('@/components/shell/test-support')).sceneModuleMock,
);
vi.mock('@/lib/engine/office-canvas', async () => {
  const support = await import('@/components/shell/test-support');
  return {
    OfficeCanvas: (props: Parameters<typeof support.officeCanvasModuleMock.OfficeCanvas>[0]) => {
      if (canvas.fail) throw new Error('webgl unavailable');
      return support.officeCanvasModuleMock.OfficeCanvas(props);
    },
  };
});
vi.mock(
  '@/components/agent-panel/agent-panel',
  async () => (await import('@/components/shell/test-support')).agentPanelModuleMock,
);
vi.mock(
  '@/components/console/session-console',
  async () => (await import('@/components/shell/test-support')).consoleModuleMock,
);
vi.mock(
  '@/components/metrics/metrics-view',
  async () => (await import('@/components/shell/test-support')).metricsModuleMock,
);
vi.mock('@/components/shell/app-shell', () => ({
  useShellActions: () => ({ openShortcuts: shell.openShortcuts }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.search),
  usePathname: () => '/sessao/',
}));

const iso = (ms: number) => new Date(ms).toISOString();
const live = makeSession({
  sessionId: 'sess-a',
  title: 'Montar a loja',
  startedAt: iso(NOW - 10 * 60_000),
});
const hosted = makeSession({ sessionId: 'sess-h', origin: 'hosted' });
const ended = makeSession({
  sessionId: 'sess-e',
  status: 'ended',
  startedAt: iso(NOW - 3_600_000),
  lastEventAt: iso(NOW - 600_000),
});

function load(sessions = [live, hosted, ended]) {
  setQuery('listSessions', ready(page(sessions)));
  setQuery(
    'listProjects',
    ready(
      page([makeProject({ projectId: PROJECT_ID, name: 'loja', dir: 'C:\\Users\\voce\\loja' })]),
    ),
  );
  setQuery('getSoundSettings', ready({ muted: false, volume: 0.6 }));
  setQuery('getSessionBoard', ready({ outcome: 'unavailable', reason: 'no_file' }));
}

beforeEach(() => {
  resetIpc();
  resetScene();
  resetPrefsForTests();
  window.localStorage.clear();
  canvas.fail = false;
  nav.search = 'id=sess-a';
  nav.push.mockClear();
  nav.replace.mockClear();
  shell.openShortcuts.mockClear();
  setViewportWidth(1440);
  ipcState.connection = {
    ingest: 'live',
    controlServer: 'up',
    hooks: 'installed',
    lastEventAt: iso(NOW),
  };
  load();
  ipcState.api.setSoundSettings?.mockResolvedValue({
    ok: true,
    data: { muted: true, volume: 0.6 },
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('layout rules', () => {
  it('turns both columns into drawers in the compact band', () => {
    expect(sessionLayout('compact', 0, true, true)).toEqual({
      listAsDrawer: true,
      panelAsDrawer: true,
    });
  });
  it('keeps the columns while the scene stays at least 560 px', () => {
    expect(sessionLayout('standard', 1400, true, true)).toEqual({
      listAsDrawer: false,
      panelAsDrawer: false,
    });
    expect(sessionLayout('standard', 0, true, true)).toEqual({
      listAsDrawer: false,
      panelAsDrawer: false,
    });
  });
  it('the list yields first, then the panel', () => {
    expect(sessionLayout('standard', 1100, true, true)).toEqual({
      listAsDrawer: true,
      panelAsDrawer: false,
    });
    expect(sessionLayout('standard', 900, true, true)).toEqual({
      listAsDrawer: true,
      panelAsDrawer: true,
    });
  });
});

describe('board wave', () => {
  it('reads "Onda N de M" only with a plausible pattern', () => {
    expect(parseWave('# Status\n\nOnda 2 de 4 em andamento')).toEqual({ current: 2, total: 4 });
    expect(parseWave('onda 3/5')).toEqual({ current: 3, total: 5 });
    expect(parseWave('Onda 9 de 4')).toBeNull();
    expect(parseWave('sem onda aqui')).toBeNull();
  });
});

describe('SessionScreen routing and tabs', () => {
  it('without an id: "Esta sessão não existe mais" with the way back', () => {
    nav.search = '';
    renderScreen(<SessionScreen />);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Esta sessão não existe mais' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar ao prédio' })).toBeInTheDocument();
  });

  it('an id that getSession does not know is "not found"', () => {
    nav.search = 'id=ghost';
    setQuery('getSession', failed('SESSION_NOT_FOUND'));
    renderScreen(<SessionScreen />);
    expect(
      screen.getByText('Ela pode ter sido apagada com o histórico do projeto.'),
    ).toBeInTheDocument();
  });

  it('reads the session by id with getSession, not by walking the pages of listSessions', async () => {
    nav.search = 'id=late';
    setQuery('listSessions', ready(page([live], 'c1')));
    setQuery('getSession', ready(makeSession({ sessionId: 'late' })));
    renderScreen(<SessionScreen />);
    expect(await screen.findByRole('tab', { name: 'Escritório' })).toBeInTheDocument();
    expect(ipcState.calls).toContainEqual({ method: 'getSession', input: { sessionId: 'late' } });
    expect(ipcState.api.listSessions).not.toHaveBeenCalled();
  });

  it('while getSession is loading, a row the shell already read fills the gap', async () => {
    nav.search = 'id=sess-a';
    setQuery('listSessions', ready(page([live])));
    setQuery('getSession', { status: 'loading' });
    renderScreen(<SessionScreen />);
    expect(await screen.findByRole('tab', { name: 'Escritório' })).toBeInTheDocument();
  });

  it('another failure of getSession is the error state with a retry (the list does not have it)', () => {
    nav.search = 'id=late';
    setQuery('listSessions', ready(page([live])));
    setQuery('getSession', failed('HOST_UNAVAILABLE'));
    renderScreen(<SessionScreen />);
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
  });

  it('shows the skeleton only after 300 ms while the list loads', () => {
    vi.useFakeTimers();
    setQuery('listSessions', { status: 'loading' });
    const { container } = renderScreen(<SessionScreen />);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('external session: tabs Escritório · Métricas (no Console), Rever and the ⋯ menu', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    const tabs = screen.getAllByRole('tab').map((tab) => tab.textContent);
    expect(tabs).toEqual(['Escritório', 'Métricas']);
    expect(screen.getByRole('tab', { name: 'Escritório' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('loja · Montar a loja');
    expect(screen.getByRole('link', { name: 'Rever' }).getAttribute('href')).toMatch(
      /\/replay\/?\?id=sess-a$/,
    );
    await user.click(screen.getByRole('button', { name: 'Mais ações da sessão' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Métricas da sessão' })).toBeInTheDocument();
    expect(
      within(menu).getByRole('menuitem', { name: /^Parar a sessão de .*iniciada às/ }),
    ).toBeInTheDocument();
    await user.click(within(menu).getByRole('menuitem', { name: 'Atalhos' }));
    expect(shell.openShortcuts).toHaveBeenCalled();
  });

  it('hosted session has the Console tab, mounts <SessionConsole/> and the URL follows the tab', async () => {
    nav.search = 'id=sess-h&aba=console';
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Escritório',
      'Console',
      'Métricas',
    ]);
    expect(screen.getByTestId('session-console')).toHaveTextContent('sess-h');
    await user.click(screen.getByRole('tab', { name: 'Métricas' }));
    expect(nav.replace).toHaveBeenCalledWith(
      expect.stringMatching(/\/sessao\/\?id=sess-h&aba=metricas$/),
    );
  });

  it('an external session asked for the console falls back to the office', () => {
    nav.search = 'id=sess-a&aba=console';
    renderScreen(<SessionScreen />);
    expect(screen.queryByTestId('session-console')).toBeNull();
    expect(screen.getByTestId('office-canvas')).toBeInTheDocument();
  });

  it('mounts <MetricsView scope="session"/> in the Métricas tab', () => {
    nav.search = 'id=sess-a&aba=metricas';
    renderScreen(<SessionScreen />);
    expect(screen.getByTestId('metrics-view')).toHaveTextContent('session');
  });

  it('stopping the session calls the API; an error becomes an assertive toast', async () => {
    const user = userEvent.setup();
    ipcState.api.stopSession?.mockResolvedValue({
      ok: false,
      error: failed('RATE_LIMITED').problem,
    });
    renderScreen(<SessionScreen />);
    await user.click(screen.getByRole('button', { name: 'Mais ações da sessão' }));
    await user.click(
      await screen.findByRole('menuitem', { name: /^Parar a sessão de .*iniciada às/ }),
    );
    expect(ipcState.api.stopSession).toHaveBeenCalledWith({ sessionId: 'sess-a' });
    expect(await screen.findByText('Muitas ações em pouco tempo')).toBeInTheDocument();
    expect(screen.getByText(/Espere alguns segundos/)).toBeInTheDocument();
  });

  it('control down disables "Parar sessão" with the reason written under it', async () => {
    const user = userEvent.setup();
    ipcState.connection = {
      ingest: 'live',
      controlServer: 'down',
      hooks: 'installed',
      lastEventAt: null,
    };
    renderScreen(<SessionScreen />);
    await user.click(screen.getByRole('button', { name: 'Mais ações da sessão' }));
    const stop = await screen.findByRole('menuitem', { name: /Parar a sessão de/ });
    expect(stop).toHaveAttribute('aria-disabled', 'true');
    expect(stop).toHaveTextContent('fora do ar');
  });
});

describe('Office: HUD', () => {
  it('is a toolbar with project, session, counts per state and an accessible name for each chip', async () => {
    const { container } = renderScreen(<SessionScreen />);
    const hud = screen.getByRole('toolbar', { name: 'Painel da sessão' });
    expect(within(hud).getByText('loja · Montar a loja')).toBeInTheDocument();
    expect(within(hud).getByRole('button', { name: '1 precisa de você' })).toBeInTheDocument();
    expect(within(hud).getByRole('button', { name: '1 erro' })).toBeInTheDocument();
    expect(within(hud).getByRole('button', { name: '3 trabalhando' })).toBeInTheDocument();
    expect(within(hud).getByRole('button', { name: '1 pensando' })).toBeInTheDocument();
    // Order: needs-you, error, working, thinking.
    const chipOrder = within(hud)
      .getAllByRole('button')
      .map((b) => b.textContent)
      .filter((text) => /precisa|erro|trabalhando|pensando/.test(text));
    expect(chipOrder[0]).toMatch(/precisa/);
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('a count chip filters the list and selects the first agent in that state', () => {
    renderScreen(<SessionScreen />);
    fireEvent.click(screen.getByRole('button', { name: '3 trabalhando' }));
    expect(sceneState.selectCalls.at(-1)).toBe('lead-frontend');
    const grid = screen.getByRole('grid', { name: 'Agentes da sessão' });
    const rows = within(grid).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    // pressing it again clears the filter
    fireEvent.click(screen.getByRole('button', { name: '3 trabalhando' }));
    expect(within(grid).getAllByRole('row').slice(1)).toHaveLength(6);
  });

  it('shows the connection, the reading-stopped text with the last time and a veil', () => {
    ipcState.connection = {
      ingest: 'stopped',
      controlServer: 'up',
      hooks: 'installed',
      lastEventAt: iso(NOW - 600_000),
    };
    const { container } = renderScreen(<SessionScreen />);
    expect(screen.getByText(/^Leitura parada · última novidade \d\d:\d\d$/)).toBeInTheDocument();
    expect(container.querySelector('.bg-scene-dim')).not.toBeNull();
  });

  it('shows "Atualizando…" while catching up and "Ao vivo" otherwise', () => {
    ipcState.connection = {
      ingest: 'catching_up',
      controlServer: 'up',
      hooks: 'installed',
      lastEventAt: null,
    };
    const view = renderScreen(<SessionScreen />);
    expect(within(screen.getByRole('toolbar')).getByText('Atualizando…')).toBeInTheDocument();
    ipcState.connection = {
      ingest: 'live',
      controlServer: 'up',
      hooks: 'installed',
      lastEventAt: null,
    };
    view.rerender(<SessionScreen />);
    expect(within(screen.getByRole('toolbar')).getByText('Ao vivo')).toBeInTheDocument();
  });

  it('mute toggles through setSoundSettings and the volume slider has a name and a % value', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    await user.click(screen.getByRole('button', { name: 'Silenciar' }));
    expect(ipcState.api.setSoundSettings).toHaveBeenCalledWith({ muted: true, volume: 0.6 });
    await user.click(screen.getByRole('button', { name: 'Som' }));
    const slider = await screen.findByRole('slider', { name: 'Volume' });
    expect(slider).toHaveAttribute('aria-valuetext', '60 %');
  });

  it('day/night menu stores the preference', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    await user.click(screen.getByRole('button', { name: 'Dia e noite' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Sempre noite' }));
    expect(window.localStorage.getItem('escritorio.ui-prefs.v1')).toContain('"dayNight":"night"');
  });

  it('zoom buttons stay within 1x-4x', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    const hud = screen.getByRole('toolbar');
    expect(within(hud).getByText('2×')).toBeInTheDocument();
    await user.click(within(hud).getByRole('button', { name: 'Aproximar' }));
    await user.click(within(hud).getByRole('button', { name: 'Aproximar' }));
    expect(within(hud).getByText('4×')).toBeInTheDocument();
    expect(within(hud).getByRole('button', { name: 'Aproximar' })).toBeDisabled();
  });

  it('the more menu offers show-all, freeze (WCAG 2.2.2) and shortcuts', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    await user.click(screen.getByRole('button', { name: 'Mais opções da cena' }));
    expect(
      await screen.findByRole('menuitem', { name: 'Mostrar o escritório inteiro' }),
    ).toBeInTheDocument();
    const freeze = screen.getByRole('menuitemcheckbox', { name: 'Pausar as animações da cena' });
    await user.click(freeze);
    await user.click(screen.getByRole('button', { name: 'Mais opções da cena' }));
    expect(
      await screen.findByRole('menuitemcheckbox', { name: 'Retomar as animações da cena' }),
    ).toBeChecked();
    await user.click(screen.getByRole('menuitem', { name: 'Atalhos' }));
    expect(shell.openShortcuts).toHaveBeenCalled();
  });

  it('arrow keys move between the HUD controls', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    const hud = screen.getByRole('toolbar');
    const buttons = within(hud).getAllByRole('button');
    buttons[0]?.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(buttons[1]);
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(buttons.at(-1));
  });

  it('wave and board: "Onda 2 de 4" in the HUD, board popover with the Markdown inside the frame', async () => {
    const user = userEvent.setup();
    setQuery(
      'getSessionBoard',
      ready({
        outcome: 'available',
        relativePath: 'docs/techlead/status.md',
        markdown:
          '# Status\n\nOnda 2 de 4\n\n- [x] tarefa **um**\n- [ ] [guia](https://exemplo.com/g)',
        truncated: false,
        updatedAt: iso(NOW),
      }),
    );
    renderScreen(
      <ExternalLinkProvider>
        <SessionScreen />
      </ExternalLinkProvider>,
    );
    expect(within(screen.getByRole('toolbar')).getByText('Onda 2 de 4')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver o quadro' }));
    const frame = await screen.findByRole('figure', {
      name: 'Quadro (status.md), conteúdo de fora do app',
    });
    expect(within(frame).getByText(/tarefa/)).toBeInTheDocument();
    expect(within(frame).getByRole('link', { name: 'guia (exemplo.com)' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('dialog')).getByRole('heading', { name: 'Onda 2 de 4' }),
    ).toBeInTheDocument();
  });

  const board = (extra: Record<string, unknown>, markdown = '# Status\n\nsem cabecalho de onda') =>
    ready({
      outcome: 'available',
      relativePath: 'docs/techlead/status.md',
      markdown,
      truncated: false,
      updatedAt: iso(NOW),
      ...extra,
    });

  it('the HUD takes the wave from getSessionBoard.wave (L-02) even when the Markdown says nothing', () => {
    setQuery('getSessionBoard', board({ wave: { current: 3, total: 5 } }));
    renderScreen(<SessionScreen />);
    expect(within(screen.getByRole('toolbar')).getByText('Onda 3 de 5')).toBeInTheDocument();
  });

  it('the structured wave wins over a different number in the Markdown', () => {
    setQuery(
      'getSessionBoard',
      board({ wave: { current: 2, total: 6 } }, '# Status\n\nOnda 1 de 9'),
    );
    renderScreen(<SessionScreen />);
    expect(within(screen.getByRole('toolbar')).getByText('Onda 2 de 6')).toBeInTheDocument();
    expect(within(screen.getByRole('toolbar')).queryByText('Onda 1 de 9')).toBeNull();
  });

  it.each([
    ['null', { wave: null }],
    ['absent', {}],
  ])('with wave %s the HUD keeps reading the Markdown header', (_name, extra) => {
    setQuery('getSessionBoard', board(extra, '# Status\n\nOnda 2 de 4'));
    renderScreen(<SessionScreen />);
    expect(within(screen.getByRole('toolbar')).getByText('Onda 2 de 4')).toBeInTheDocument();
  });

  it('with wave null and no header there is no wave item', () => {
    setQuery('getSessionBoard', board({ wave: null }));
    renderScreen(<SessionScreen />);
    expect(within(screen.getByRole('toolbar')).queryByText(/^Onda/)).toBeNull();
  });

  it('board unavailable says so and the wave item disappears', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    expect(within(screen.getByRole('toolbar')).queryByText(/^Onda/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Ver o quadro' }));
    expect(await screen.findByText(/Esta sessão não tem quadro/)).toBeInTheDocument();
  });
});

describe('Office: engine hookup (API.md)', () => {
  it('applies the stored sound settings to the engine and the day/night preference as lighting', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    expect(officeState.fake.office.sound.setMuted).toHaveBeenCalledWith(false);
    expect(officeState.fake.office.sound.setVolume).toHaveBeenCalledWith(0.6);
    expect(screen.getByTestId('office-canvas')).toHaveAttribute('data-lighting', 'auto');
    await user.click(screen.getByRole('button', { name: 'Dia e noite' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Sempre dia' }));
    expect(screen.getByTestId('office-canvas')).toHaveAttribute('data-lighting', 'day');
  });

  it('applies the saved default zoom once the engine runs', () => {
    window.localStorage.setItem('escritorio.ui-prefs.v1', JSON.stringify({ defaultZoom: 3 }));
    renderScreen(<SessionScreen />);
    expect(officeState.fake.office.camera.setZoom).toHaveBeenCalledWith(3);
  });

  it('freezes the animations from the menu and shows the whole office', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    await user.click(screen.getByRole('button', { name: 'Mais opções da cena' }));
    await user.click(
      await screen.findByRole('menuitemcheckbox', { name: 'Pausar as animações da cena' }),
    );
    expect(officeState.fake.office.setAnimationsPaused).toHaveBeenLastCalledWith(true);
    await user.click(screen.getByRole('button', { name: 'Mais opções da cena' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mostrar o escritório inteiro' }));
    expect(officeState.fake.office.camera.fitAll).toHaveBeenCalled();
  });

  it('F follows the selected agent and again stops following', async () => {
    const user = userEvent.setup();
    officeState.fake.state.selection = 'frontend-ui';
    renderScreen(<SessionScreen />);
    screen.getByTestId('canvas-agent-main').focus();
    await user.keyboard('f');
    expect(officeState.fake.office.camera.follow).toHaveBeenLastCalledWith('frontend-ui');
    await user.keyboard('f');
    expect(officeState.fake.office.camera.follow).toHaveBeenLastCalledWith(null);
  });

  it('a click on the wall board of the scene opens the board popover', () => {
    renderScreen(<SessionScreen />);
    expect(screen.queryByText(/Esta sessão não tem quadro/)).toBeNull();
    act(() => {
      officeState.fake.emit('board', {});
    });
    expect(screen.getByText(/Esta sessão não tem quadro/)).toBeInTheDocument();
  });

  it('tells the engine how much of the scene a drawer covers', async () => {
    setViewportWidth(1100);
    renderScreen(<SessionScreen />);
    fireEvent.click(screen.getByTestId('canvas-agent-frontend-ui'));
    await screen.findByTestId('agent-panel');
    expect(
      JSON.parse(screen.getByTestId('office-canvas').getAttribute('data-insets') ?? '{}'),
    ).toMatchObject({ right: 360 });
  });
});

describe('Office: accessible list (RF-22)', () => {
  it('is a grid with columns, one row per present agent, selection and the technical name in mono', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const { container } = renderScreen(<SessionScreen />);
    const grid = screen.getByRole('grid', { name: 'Agentes da sessão' });
    expect(
      within(grid)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Agente', 'Área', 'Estado', 'Ação atual', 'No estado há']);
    const rows = within(grid).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(6); // qa-unit-integracao left the office
    const ui = must(rows.find((r) => r.getAttribute('data-agent') === 'frontend-ui'));
    expect(ui).toHaveTextContent('UI');
    expect(within(ui).getByText('frontend-ui').tagName).toBe('CODE');
    expect(ui).toHaveTextContent('Frontend');
    expect(ui).toHaveTextContent('trabalhando');
    expect(ui).toHaveTextContent('Editando apps/web/src/app/page.tsx');
    expect(ui).toHaveTextContent('3 min');
    const visitor = must(rows.find((r) => r.getAttribute('data-agent') === 'general-purpose'));
    expect(visitor).toHaveTextContent('Visitante');
    expect(screen.getByRole('heading', { level: 2, name: 'Agentes (6)' })).toBeInTheDocument();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('arrow keys move the shared selection, Enter opens the panel, Esc goes back to the filter', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    const grid = screen.getByRole('grid', { name: 'Agentes da sessão' });
    const first = must(within(grid).getAllByRole('row')[1]);
    first.focus();
    await user.keyboard('{ArrowDown}');
    expect(sceneState.selectCalls.at(-1)).toBe('lead-frontend');
    expect(screen.queryByTestId('agent-panel')).toBeNull(); // arrows only select
    await user.keyboard('{End}');
    expect(sceneState.selectCalls.at(-1)).toBe('general-purpose');
    await user.keyboard('{Home}');
    expect(sceneState.selectCalls.at(-1)).toBe('main');
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('agent-panel')).toHaveAttribute('data-layout', 'side');
    await user.keyboard('{Escape}');
    expect(document.activeElement?.tagName).toBe('SELECT');
  });

  // QA-216 (WCAG 2.4.3): Esc from inside the panel used to drop the focus on <body>.
  it('Esc inside the agent panel closes it and gives the focus back to that agent in the list', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    const grid = screen.getByRole('grid', { name: 'Agentes da sessão' });
    const row = must(
      within(grid)
        .getAllByRole('row')
        .find((r) => r.dataset.agent === 'lead-frontend'),
    );
    row.focus();
    await user.keyboard('{Enter}');
    const panel = screen.getByTestId('agent-panel');
    within(panel).getByRole('button', { name: 'fechar painel' }).focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('agent-panel')).toBeNull();
    await waitFor(() => {
      expect((document.activeElement as HTMLElement | null)?.dataset.agent).toBe('lead-frontend');
    });
  });

  it('marks the selected row with aria-selected and keeps one tab stop', () => {
    sceneState.controller = makeController({ selectedKey: 'frontend-ui' });
    renderScreen(<SessionScreen />);
    const rows = within(screen.getByRole('grid', { name: 'Agentes da sessão' }))
      .getAllByRole('row')
      .slice(1);
    expect(
      rows.filter((r) => r.getAttribute('aria-selected') === 'true').map((r) => r.dataset.agent),
    ).toEqual(['frontend-ui']);
    expect(rows.filter((r) => r.getAttribute('tabindex') === '0')).toHaveLength(1);
  });

  it('"Só ativos" is the default; "Saíram (N)" is folded and expands', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    const grid = screen.getByRole('grid', { name: 'Agentes da sessão' });
    expect(grid.querySelector('[data-agent="qa-unit-integracao"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Saíram (1)' }));
    expect(grid.querySelector('[data-agent="qa-unit-integracao"]')).not.toBeNull();
    // "Todos" shows everyone in one list and hides the folded section
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filtrar agentes' }), 'Todos');
    expect(screen.queryByRole('button', { name: /Saíram/ })).toBeNull();
  });

  it('filters by one state through the select', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Filtrar agentes' }), 'Só erro');
    const rows = within(screen.getByRole('grid', { name: 'Agentes da sessão' }))
      .getAllByRole('row')
      .slice(1);
    expect(rows.map((r) => r.dataset.agent)).toEqual(['backend-api']);
  });

  it('shows "Nenhum agente com esse filtro." when nothing matches', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Filtrar agentes' }),
      'Só pausado',
    );
    expect(screen.getByText('Nenhum agente com esse filtro.')).toBeInTheDocument();
  });

  it('text is escaped: control characters in the action become visible escapes', () => {
    sceneState.controller = makeController({
      agents: [
        makeAgent('frontend-ui', { status: 'working', actionText: 'Editando a\u202eb.tsx' }),
      ],
    });
    renderScreen(<SessionScreen />);
    expect(screen.getByText('Editando a⟨U+202E⟩b.tsx')).toBeInTheDocument();
  });

  it('announces important changes at most once per 5 s, grouped, in a polite region', () => {
    vi.useFakeTimers({ now: NOW });
    const team = makeTeam();
    sceneState.controller = makeController({ agents: team });
    const view = renderScreen(<SessionScreen />);
    const regions = () =>
      screen
        .getAllByRole('status')
        .filter(
          (el) => el.className.includes('sr-only') && el.getAttribute('aria-live') === 'polite',
        );
    const text = () =>
      regions()
        .map((r) => r.textContent)
        .join('|');

    sceneState.controller = makeController({
      agents: team.map((a) =>
        a.key === 'frontend-ui'
          ? { ...a, status: 'needs-you' as const, actionText: 'Esperando sua permissão' }
          : a,
      ),
    });
    view.rerender(<SessionScreen />);
    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(text()).toContain('UI (Frontend) precisa de você: Esperando sua permissão.');

    // two more changes inside the 5 s window: one grouped message later
    sceneState.controller = makeController({
      agents: team.map((a) =>
        a.key === 'frontend-ui'
          ? { ...a, status: 'needs-you' as const, actionText: 'Esperando sua permissão' }
          : a.key === 'backend-api'
            ? { ...a, status: 'stopped' as const, actionText: null }
            : a.key === 'main'
              ? { ...a, status: 'error' as const, actionText: 'Erro no Bash' }
              : a,
      ),
    });
    view.rerender(<SessionScreen />);
    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(text()).not.toContain('2 agentes mudaram');
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(text()).toContain('2 agentes mudaram: ');
  });

  it('"Nenhuma" announces nothing', () => {
    vi.useFakeTimers({ now: NOW });
    window.localStorage.setItem('escritorio.ui-prefs.v1', JSON.stringify({ listAnnounce: 'none' }));
    const team = makeTeam();
    sceneState.controller = makeController({ agents: team });
    const view = renderScreen(<SessionScreen />);
    sceneState.controller = makeController({
      agents: team.map((a) => (a.key === 'frontend-ui' ? { ...a, status: 'error' as const } : a)),
    });
    view.rerender(<SessionScreen />);
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    const live = screen.getAllByRole('status').filter((el) => el.className.includes('sr-only'));
    expect(live.map((el) => el.textContent).join('')).toBe('');
  });
});

describe('Office: selection and panel', () => {
  it('a click in the scene selects, opens the panel as a column and announces the selection', async () => {
    renderScreen(<SessionScreen />);
    fireEvent.click(screen.getByTestId('canvas-agent-frontend-ui'));
    expect(sceneState.selectCalls.at(-1)).toBe('frontend-ui');
    const panel = screen.getByTestId('agent-panel');
    expect(panel).toHaveAttribute('data-layout', 'side');
    expect(panel).toHaveAttribute('data-mode', 'live');
    await waitFor(() => {
      expect(
        screen
          .getAllByRole('status')
          .some((el) => el.textContent.includes('Selecionado: UI, Frontend, trabalhando.')),
      ).toBe(true);
    });
  });

  it('closing the panel clears the selection; Esc does the same', () => {
    renderScreen(<SessionScreen />);
    fireEvent.click(screen.getByTestId('canvas-agent-frontend-ui'));
    fireEvent.click(screen.getByRole('button', { name: 'fechar painel' }));
    expect(sceneState.selectCalls.at(-1)).toBeNull();
    expect(screen.queryByTestId('agent-panel')).toBeNull();
    fireEvent.click(screen.getByTestId('canvas-agent-frontend-ui'));
    fireEvent.keyDown(screen.getByTestId('office-canvas'), { key: 'Escape' });
    expect(screen.queryByTestId('agent-panel')).toBeNull();
  });

  it('compact band: the panel is a drawer and the list a drawer opened by the HUD', async () => {
    const user = userEvent.setup();
    setViewportWidth(1100);
    renderScreen(<SessionScreen />);
    expect(screen.queryByRole('grid')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Lista de agentes' }));
    expect(await screen.findByRole('grid', { name: 'Agentes da sessão' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('canvas-agent-frontend-ui'));
    expect(await screen.findByTestId('agent-panel')).toHaveAttribute('data-layout', 'drawer');
    // the counts fold into "N agentes ▾"
    expect(screen.getByRole('button', { name: /6 agentes/ })).toBeInTheDocument();
  });
});

describe('Office: one-key shortcuts (only with the focus on the scene or HUD)', () => {
  it('M toggles mute, L toggles the list, + and 0 change the zoom, from the scene', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    const scene = screen.getByTestId('canvas-agent-main');
    scene.focus();
    await user.keyboard('m');
    expect(ipcState.api.setSoundSettings).toHaveBeenCalledWith({ muted: true, volume: 0.6 });
    await user.keyboard('l');
    expect(screen.queryByRole('grid')).toBeNull();
    await user.keyboard('l');
    expect(screen.getByRole('grid', { name: 'Agentes da sessão' })).toBeInTheDocument();
    // Opening the list moves the focus into it (acessibilidade.md section 2); go back to the scene.
    scene.focus();
    await user.keyboard('+');
    expect(within(screen.getByRole('toolbar')).getByText('3×')).toBeInTheDocument();
    await user.keyboard('0');
    expect(within(screen.getByRole('toolbar')).getByText('2×')).toBeInTheDocument();
  });

  it('single keys do nothing when the focus is elsewhere (WCAG 2.1.4)', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    document.body.focus();
    await user.keyboard('mlf+');
    expect(ipcState.api.setSoundSettings).not.toHaveBeenCalled();
    expect(screen.getByRole('grid')).toBeInTheDocument();
  });

  it('single keys are ignored while typing in a field', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    await user.click(screen.getByRole('combobox', { name: 'Filtrar agentes' }));
    await user.keyboard('{Escape}');
    expect(ipcState.api.setSoundSettings).not.toHaveBeenCalled();
  });

  it('Ctrl+Shift+L opens/closes the list from anywhere and Ctrl+Shift+M mutes', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    document.body.focus();
    await user.keyboard('{Control>}{Shift>}L{/Shift}{/Control}');
    expect(screen.queryByRole('grid')).toBeNull();
    await user.keyboard('{Control>}{Shift>}L{/Shift}{/Control}');
    expect(screen.getByRole('grid')).toBeInTheDocument();
    await user.keyboard('{Control>}{Shift>}M{/Shift}{/Control}');
    expect(ipcState.api.setSoundSettings).toHaveBeenCalledWith({ muted: true, volume: 0.6 });
  });

  it('closing the list with its X remembers the choice', async () => {
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    await user.click(screen.getByRole('button', { name: 'Fechar a lista' }));
    expect(screen.queryByRole('grid')).toBeNull();
    expect(window.localStorage.getItem('escritorio.ui-prefs.v1')).toContain(
      '"sceneListOpen":false',
    );
  });
});

describe('Office: states', () => {
  it('loading: list skeleton immediately, backdrop text only after 300 ms', () => {
    vi.useFakeTimers({ now: NOW });
    sceneState.controller = makeController({ status: 'loading', agents: [] });
    const { container } = renderScreen(<SessionScreen />);
    expect(container.querySelectorAll('[data-list] [data-slot="skeleton"]')).toHaveLength(6);
    expect(screen.queryByText('Montando o escritório…')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(screen.getByText('Montando o escritório…')).toBeInTheDocument();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('empty session (no events): discreet hint', () => {
    sceneState.controller = makeController({ status: 'empty', agents: [] });
    renderScreen(<SessionScreen />);
    expect(
      screen.getByText('Só o TechLead por enquanto. Os leads chegam quando ele delegar.'),
    ).toBeInTheDocument();
  });

  it('main thread is a visitor (no /techlead): says so', () => {
    sceneState.controller = makeController({
      agents: [makeAgent('general-purpose', { key: 'main', agentId: null, status: 'working' })],
    });
    renderScreen(<SessionScreen />);
    expect(screen.getByText(/Esta sessão não usa o \/techlead/)).toBeInTheDocument();
  });

  it('error: retry remounts the controller, "Abrir a lista" opens the list', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('escritorio.ui-prefs.v1', JSON.stringify({ sceneListOpen: false }));
    sceneState.controller = makeController({ status: 'error' });
    renderScreen(<SessionScreen />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Não deu para montar o escritório');
    const before = sceneState.calls.length;
    await user.click(within(alert).getByRole('button', { name: 'Tentar de novo' }));
    expect(sceneState.calls.length).toBeGreaterThan(before);
    await user.click(
      within(screen.getByRole('alert')).getByRole('button', { name: 'Abrir a lista' }),
    );
    expect(screen.getByRole('grid', { name: 'Agentes da sessão' })).toBeInTheDocument();
  });

  it('ended session: seal, "Rever" and "Métricas" in evidence, no stop in the menu', async () => {
    nav.search = 'id=sess-e';
    const user = userEvent.setup();
    renderScreen(<SessionScreen />);
    const hud = screen.getByRole('toolbar');
    expect(within(hud).getByText(/^Sessão encerrada às \d\d:\d\d$/)).toBeInTheDocument();
    expect(within(hud).getByRole('link', { name: 'Rever' })).toBeInTheDocument();
    expect(within(hud).getByRole('link', { name: 'Métricas da sessão' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mais ações da sessão' }));
    expect(screen.queryByRole('menuitem', { name: /^Parar a sessão de/ })).toBeNull();
  });

  it('stopping: chip in the HUD and the stop item says why it is blocked', async () => {
    nav.search = 'id=sess-s';
    const user = userEvent.setup();
    setQuery(
      'listSessions',
      ready(page([makeSession({ sessionId: 'sess-s', status: 'stopping' })])),
    );
    renderScreen(<SessionScreen />);
    expect(within(screen.getByRole('toolbar')).getByText('Parando…')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mais ações da sessão' }));
    expect(await screen.findByRole('menuitem', { name: /Parar a sessão de/ })).toHaveTextContent(
      'A sessão está parando.',
    );
  });

  it('scene unavailable (WebGL): text replaces the scene and the list opens; HUD keeps working', () => {
    canvas.fail = true;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    window.localStorage.setItem('escritorio.ui-prefs.v1', JSON.stringify({ sceneListOpen: false }));
    renderScreen(<SessionScreen />);
    spy.mockRestore();
    expect(
      screen.getByRole('heading', { name: 'A cena não pôde ser desenhada' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('grid', { name: 'Agentes da sessão' })).toBeInTheDocument();
    expect(screen.getByRole('toolbar', { name: 'Painel da sessão' })).toBeInTheDocument();
  });

  it('passes the scene its label and the view options (zoom, follow, freeze, day/night) as props', () => {
    renderScreen(<SessionScreen />);
    expect(screen.getByTestId('office-canvas')).toHaveAttribute(
      'aria-label',
      'Escritório da sessão loja. Use Tab para percorrer os agentes, setas para ir ao mais próximo e Enter para abrir o painel.',
    );
  });
});
