// O2-FE-02: the building with the contract v1.2 data (activeAgentTypes -> stack of portraits) and with the window not
// connected to the app (read-only: "Novo projeto" and the card actions off, with the reason).
import { t } from '@/lib/i18n';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NOW,
  PROJECT_ID,
  ipcState,
  makeProject,
  makeSession,
  must,
  page,
  ready,
  renderScreen,
  resetIpc,
  setQuery,
  setViewportWidth,
} from '@/components/shell/test-support';
import { resetPrefsForTests } from '@/lib/prefs';
import { seriousViolations } from '@/test/axe';

import { portraitItems } from './session-card';
import { BuildingScreen } from './building-screen';

vi.mock('@/lib/ipc', async () => (await import('@/components/shell/test-support')).ipcModuleMock);

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/',
}));

function load(sessions: ReturnType<typeof makeSession>[]) {
  setQuery('listSessions', ready(page(sessions)));
  setQuery('listProjects', ready(page([makeProject({ projectId: PROJECT_ID, name: 'loja' })])));
  setQuery('listPendingInteractions', ready({ items: [] }));
}

beforeEach(() => {
  resetIpc();
  resetPrefsForTests();
  window.localStorage.clear();
  push.mockClear();
  setViewportWidth(1440);
  ipcState.connection = {
    ingest: 'live',
    controlServer: 'up',
    hooks: 'installed',
    lastEventAt: new Date(NOW).toISOString(),
  };
});

describe('portraitItems', () => {
  it('maps team agents to their catalog name and label, and anything else to a generic visitor', () => {
    const items = portraitItems(['techlead', 'frontend-ui', 'plugin:agente-estranho', 'Explore']);
    expect(items.map((item) => item.label)).toEqual(['TechLead', 'UI', 'Visitante', 'Visitante']);
    expect(items.slice(0, 2).map((item) => item.agentName)).toEqual(['techlead', 'frontend-ui']);
    // The raw type of a visitor never reaches the portrait name nor the label.
    expect(items.slice(2).map((item) => item.agentName)).toEqual([
      'general-purpose',
      'general-purpose',
    ]);
    expect(JSON.stringify(items)).not.toContain('agente-estranho');
    expect(new Set(items.map((item) => item.key)).size).toBe(4);
  });

  it('is empty without the field', () => {
    expect(portraitItems(undefined)).toEqual([]);
    expect(portraitItems([])).toEqual([]);
  });
});

describe('the card with activeAgentTypes (L-01)', () => {
  it('shows one portrait per active agent type, named, with +N after six', async () => {
    const types = [
      'techlead',
      'lead-frontend',
      'frontend-ui',
      'lead-backend',
      'backend-api',
      'qa-unit-integracao',
      'lead-dados',
      'general-purpose',
    ];
    load([makeSession({ sessionId: 's1', activeAgents: 8, activeAgentTypes: types })]);
    const { container } = renderScreen(<BuildingScreen />);
    const card = must(document.querySelector<HTMLElement>('[data-session="s1"]'));
    const portraits = within(card).getAllByRole('img');
    expect(portraits).toHaveLength(6);
    expect(portraits.map((p) => p.getAttribute('aria-label'))).toEqual([
      'TechLead',
      'Lead de Frontend',
      'UI',
      'Lead de Backend',
      'API',
      'Unit e Integração',
    ]);
    expect(within(card).getByText('+2')).toBeInTheDocument();
    expect(within(card).getByText('8 agentes ativos')).toBeInTheDocument();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it('without the field keeps the TechLead portrait and the count', () => {
    load([makeSession({ sessionId: 's1', activeAgents: 3 })]);
    renderScreen(<BuildingScreen />);
    const card = must(document.querySelector<HTMLElement>('[data-session="s1"]'));
    expect(within(card).queryAllByRole('img')).toHaveLength(0);
    expect(within(card).getByText('3 agentes ativos')).toBeInTheDocument();
    expect(card.querySelector('svg[aria-hidden="true"][viewBox="0 0 16 16"]')).not.toBeNull();
  });

  it('an ended session shows no portraits', () => {
    load([
      makeSession({
        sessionId: 's1',
        status: 'ended',
        activeAgents: 0,
        activeAgentTypes: ['techlead'],
      }),
    ]);
    renderScreen(<BuildingScreen />);
    const card = must(document.querySelector<HTMLElement>('[data-session="s1"]'));
    expect(within(card).queryAllByRole('img')).toHaveLength(0);
  });
});

describe('the building while the window is not connected', () => {
  beforeEach(() => {
    load([makeSession({ sessionId: 's1' })]);
  });

  it('"Novo projeto" is off and says why, then comes back', () => {
    ipcState.link = 'unavailable';
    const { rerender } = renderScreen(<BuildingScreen />);
    const off = screen.getByRole('button', { name: 'Novo projeto' });
    expect(off).toHaveAttribute('aria-disabled', 'true');
    expect(off).toHaveAccessibleDescription(t('ipc.readonly.unavailable'));
    expect(screen.queryByRole('link', { name: 'Novo projeto' })).toBeNull();

    ipcState.link = 'connected';
    rerender(<BuildingScreen />);
    expect(screen.getByRole('link', { name: 'Novo projeto' })).toBeInTheDocument();
  });

  it.each(['reconnecting', 'unavailable'] as const)(
    'with the link %s the card menu keeps reading and turns stop and delete off with the reason',
    async (link) => {
      ipcState.link = link;
      const user = userEvent.setup();
      renderScreen(<BuildingScreen />);
      const card = must(document.querySelector<HTMLElement>('[data-session="s1"]'));
      await user.click(within(card).getByRole('button', { name: 'Mais ações para loja' }));
      const menu = await screen.findByRole('menu');
      expect(within(menu).getByRole('menuitem', { name: 'Abrir' })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
      for (const name of [/Parar sessão/, /Apagar histórico do projeto/]) {
        const item = within(menu).getByRole('menuitem', { name });
        expect(item).toHaveAttribute('aria-disabled', 'true');
        expect(item).toHaveTextContent(
          t(link === 'reconnecting' ? 'ipc.readonly.reconnecting' : 'ipc.readonly.unavailable'),
        );
      }
    },
  );
});
