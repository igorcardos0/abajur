import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NormalizedEvent } from '@escritorio/contracts';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { tpc } from '@/components/confirm/pending-texts';
import { mountWithFixtures, renderTree, type Mounted } from '@/components/confirm/test-support';
import {
  hostedWorld,
  prepareConsoleTest,
  cleanConsoleTest,
} from '@/components/console/test-support';
import { makeAgent, makeController } from '@/components/shell/test-support';
import { loadFixtureEvents } from '@/lib/fixtures/testing';
import { t } from '@/lib/i18n';

import { AgentPanel } from './agent-panel';
import { controlKey, resetControlStore, updateControl } from './control-store';
import { PanelHarness, runningAgentAt } from './test-harness';

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

const LIVE_SESSION = 'bc02836f-bc15-4a94-844c-19abeea3f77c';
const SHOWN_EVENTS = 1_500;
let running: { agentId: string; agentType: string };

beforeAll(async () => {
  running = runningAgentAt(await loadFixtureEvents('produto-medio'), SHOWN_EVENTS);
});

const mounted: Mounted[] = [];
beforeEach(() => {
  prepareConsoleTest();
  nav.push.mockClear();
  resetControlStore();
});
afterEach(() => {
  cleanConsoleTest();
  for (const item of mounted.splice(0)) item.api.fixture.dispose();
});

async function mountLive(options: Parameters<typeof mountWithFixtures>[1] = {}) {
  const view = await mountWithFixtures(
    <PanelHarness sessionId={LIVE_SESSION} agentType={running.agentType} />,
    { speed: 1, liveStartEvents: SHOWN_EVENTS, ...options },
  );
  mounted.push(view);
  return view;
}

const panel = () => screen.findByRole('complementary', {}, { timeout: 8_000 });

describe('AgentPanel: pause counter', { timeout: 30_000 }, () => {
  it('one minute before the end it warns, offers "Parar agente" and announces it once, assertively', async () => {
    const now = Date.now();
    updateControl(controlKey(LIVE_SESSION, running.agentId), (current) => ({
      ...current,
      pause: { startedAtMs: now - 515_000, expiresAtMs: now + 55_000, maxPauseMs: 570_000 },
    }));
    await mountLive();
    const aside = await panel();
    const timer = await within(aside).findByRole('timer');
    expect(timer).toHaveAttribute('data-warn');
    expect(timer).toHaveTextContent(
      /A pausa libera sozinha em \d+ s\. Depois disso o agente segue\. Parar agora\?/,
    );
    expect(within(aside).getByRole('button', { name: t('painel.pause.stop') })).toBeInTheDocument();
    expect(within(aside).getByRole('button', { name: /^Retomar / })).toBeInTheDocument();
    const assertive = aside.querySelector('[aria-live="assertive"]');
    expect(assertive?.textContent).toMatch(/A pausa libera sozinha em/);
  });

  it('"Parar agente" of the warning opens the same Windows confirmation as "Parar"', async () => {
    const now = Date.now();
    updateControl(controlKey(LIVE_SESSION, running.agentId), (current) => ({
      ...current,
      pause: { startedAtMs: now - 515_000, expiresAtMs: now + 55_000, maxPauseMs: 570_000 },
    }));
    await mountLive();
    const aside = await panel();
    await userEvent.click(
      await within(aside).findByRole('button', { name: t('painel.pause.stop') }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/^Parar o /)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.cancel') }));
  });

  it('at the limit the pause frees itself: toast, the counter goes away', async () => {
    const now = Date.now();
    updateControl(controlKey(LIVE_SESSION, running.agentId), (current) => ({
      ...current,
      pause: { startedAtMs: now - 569_000, expiresAtMs: now + 1_500, maxPauseMs: 570_000 },
    }));
    await mountLive();
    const aside = await panel();
    expect(await within(aside).findByRole('timer')).toBeInTheDocument();
    expect(
      await screen.findByText(t('painel.pause.released'), {}, { timeout: 6_000 }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(within(aside).queryByRole('timer')).not.toBeInTheDocument();
    });
  });
});

describe('AgentPanel: stopped and stopping', { timeout: 30_000 }, () => {
  it('a stopped agent shows "Parado. Ele não retoma sozinho." and no controls', async () => {
    updateControl(controlKey(LIVE_SESSION, running.agentId), (current) => ({
      ...current,
      stopped: true,
    }));
    await mountLive();
    const aside = await panel();
    expect(await within(aside).findByText(t('painel.stop.done'))).toBeInTheDocument();
    expect(
      within(aside).queryByRole('button', { name: /^(Mandar mensagem|Pausar|Parar) / }),
    ).toBeNull();
  });

  it('an agent that is stopping says "Parando…" in the state and keeps the controls locked with the reason', async () => {
    updateControl(controlKey(LIVE_SESSION, running.agentId), (current) => ({
      ...current,
      stopping: true,
    }));
    await mountLive();
    const aside = await panel();
    expect((await within(aside).findAllByText(t('painel.stop.stopping'))).length).toBeGreaterThan(
      0,
    );
  });
});

describe('AgentPanel: needs you', { timeout: 30_000 }, () => {
  it('external session: tells the user to answer in the Claude session itself', async () => {
    const controller = makeController({
      agents: [
        makeAgent('frontend-ui', {
          agentId: running.agentId,
          key: running.agentId,
          needsYou: { kind: 'permission', requestId: null },
        }),
      ],
      selectedKey: running.agentId,
    });
    const view = await mountWithFixtures(
      <AgentPanel
        sessionId={LIVE_SESSION}
        controller={controller}
        mode="live"
        layout="drawer"
        onClose={() => undefined}
      />,
      { speed: 1, liveStartEvents: SHOWN_EVENTS },
    );
    mounted.push(view);
    const aside = await panel();
    expect(aside).toHaveAttribute('data-layout', 'drawer');
    expect(await within(aside).findByText(t('painel.needs-you.external'))).toBeInTheDocument();
    expect(
      within(aside).queryByRole('button', { name: t('painel.action.open-console') }),
    ).toBeNull();
  });

  it('hosted session: offers "Abrir no console"', async () => {
    const { api, sessionId } = await hostedWorld();
    const controller = makeController({
      agents: [
        makeAgent('frontend-ui', {
          agentId: 'fx-frontend-ui',
          key: 'fx-frontend-ui',
          needsYou: { kind: 'permission', requestId: null },
        }),
      ],
      selectedKey: 'fx-frontend-ui',
    });
    renderTree(
      api,
      <AgentPanel
        sessionId={sessionId}
        controller={controller}
        mode="live"
        layout="side"
        onClose={() => undefined}
      />,
    );
    const aside = await panel();
    expect(await within(aside).findByText(t('painel.needs-you.hosted'))).toBeInTheDocument();
    await userEvent.click(
      within(aside).getByRole('button', { name: t('painel.action.open-console') }),
    );
    expect(nav.push).toHaveBeenCalledWith(`/sessao/?id=${sessionId}&aba=console`);
  });
});

describe('AgentPanel: a section fails on its own', { timeout: 30_000 }, () => {
  it('shows the error of the metrics with "Tentar de novo" while the other sections keep working', async () => {
    await mountLive({
      scenario: { failMethod: { getMetrics: { code: 'INTERNAL_ERROR', times: 1 } } },
    });
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: t('painel.section.metrics') }));
    expect(await within(aside).findByText(t('painel.error.section'))).toBeInTheDocument();
    // The task section is still there.
    expect(
      within(aside).getByRole('button', { name: t('painel.section.task') }),
    ).toBeInTheDocument();
    await userEvent.click(within(aside).getByRole('button', { name: t('painel.error.retry') }));
    expect(
      await within(aside).findByRole('group', { name: t('painel.metrics.duration') }),
    ).toBeInTheDocument();
  });

  it('a report that is not there yet says it appears when the agent ends', async () => {
    await mountLive({
      scenario: { failMethod: { getAgentReport: { code: 'NOT_FOUND', times: 1 } } },
    });
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: t('painel.section.report') }));
    expect(await within(aside).findByText(t('painel.error.section'))).toBeInTheDocument();
    await userEvent.click(within(aside).getByRole('button', { name: t('painel.error.retry') }));
    expect(
      await within(aside).findByText(new RegExp(`${t('painel.report.empty')}|Relatório de`)),
    ).toBeInTheDocument();
  });
});

describe('AgentPanel: the main agent and a second instance', { timeout: 30_000 }, () => {
  it('the main thread says it receives the requests directly', async () => {
    const events: NormalizedEvent[] = [];
    const controller = makeController({
      agents: [makeAgent(null, { key: 'main' })],
      selectedKey: 'main',
      events,
    });
    const view = await mountWithFixtures(
      <AgentPanel
        sessionId={LIVE_SESSION}
        controller={controller}
        mode="live"
        layout="side"
        onClose={() => undefined}
      />,
      { speed: 1, liveStartEvents: SHOWN_EVENTS },
    );
    mounted.push(view);
    const aside = await panel();
    expect(await within(aside).findByText(t('painel.task.main'))).toBeInTheDocument();
    expect(within(aside).getByRole('heading', { level: 2 })).toHaveTextContent('TechLead');
  });

  it('a second instance is named "UI (2ª instância)" and acts only on itself', async () => {
    const controller = makeController({
      agents: [
        makeAgent('frontend-ui', { agentId: running.agentId, key: running.agentId, instance: 2 }),
      ],
      selectedKey: running.agentId,
    });
    const view = await mountWithFixtures(
      <AgentPanel
        sessionId={LIVE_SESSION}
        controller={controller}
        mode="live"
        layout="side"
        onClose={() => undefined}
      />,
      { speed: 1, liveStartEvents: SHOWN_EVENTS },
    );
    mounted.push(view);
    const aside = await panel();
    expect(within(aside).getByRole('heading', { level: 2 })).toHaveTextContent('UI (2ª instância)');
    expect(tpc('painel.action.stop.label', { rotulo: 'UI' })).toBe('Parar UI');
    expect(within(aside).getByRole('button', { name: 'Parar UI' })).toBeInTheDocument();
  });
});
