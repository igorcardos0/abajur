import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { problem, type EscritorioApi, type NormalizedEvent } from '@escritorio/contracts';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  mountWithFixtures,
  pushChannel,
  renderTree,
  type Mounted,
} from '@/components/confirm/test-support';
import {
  hostedWorld,
  prepareConsoleTest,
  cleanConsoleTest,
} from '@/components/console/test-support';
import { makeAgent, makeController } from '@/components/shell/test-support';
import { loadFixtureEvents } from '@/lib/fixtures/testing';
import { t } from '@/lib/i18n';

import { AgentPanel } from './agent-panel';
import { resetControlStore } from './control-store';
import { PanelHarness, agentMetricsV1, runningAgentAt } from './test-harness';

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

async function mountLive(
  options: Parameters<typeof mountWithFixtures>[1] = {},
  overrides?: Parameters<typeof mountWithFixtures>[2],
) {
  const view = await mountWithFixtures(
    <PanelHarness sessionId={LIVE_SESSION} agentType={running.agentType} />,
    { speed: 1, liveStartEvents: SHOWN_EVENTS, ...options },
    overrides,
  );
  mounted.push(view);
  return view;
}

type ControlState = Awaited<ReturnType<EscritorioApi['getControlState']>>;

/** What the main answers to `getControlState` for the agent of the test: paused until `msFromNow`, stopped, or nothing. */
function controlStateOf(
  agentId: string,
  state: 'running' | 'paused' | 'stopped',
  msFromNow = 0,
): () => Promise<ControlState> {
  return () =>
    Promise.resolve({
      ok: true as const,
      data: {
        maxPauseMs: 570_000,
        targets:
          state === 'running'
            ? []
            : [
                {
                  agentId,
                  state,
                  pausedUntil:
                    state === 'paused' ? new Date(Date.now() + msFromNow).toISOString() : null,
                  queued: 0,
                },
              ],
        sessionStoppedAt: null,
      },
    });
}

const panel = () => screen.findByRole('complementary', {}, { timeout: 8_000 });

describe(
  'AgentPanel: pause counter (the main is the source: getControlState, onControlState, onControlNotice)',
  {
    timeout: 30_000,
  },
  () => {
    it('a pause that was already active when the panel opened shows the counter until pausedUntil (L-06)', async () => {
      await mountLive({}, { getControlState: controlStateOf(running.agentId, 'paused', 300_000) });
      const aside = await panel();
      const timer = await within(aside).findByRole('timer');
      expect(timer).toHaveAttribute('aria-live', 'off');
      expect(timer).not.toHaveAttribute('data-warn');
      expect(timer).toHaveTextContent(
        /Pausado · libera sozinho em 4 min \d+ s|Pausado · libera sozinho em 5 min 0 s/,
      );
      // "Retomar" is offered, not "Pausar".
      expect(within(aside).getByRole('button', { name: /^Retomar / })).toBeInTheDocument();
      expect(within(aside).queryByRole('button', { name: /^Pausar / })).toBeNull();
    });

    it('one minute before the end it warns, offers "Parar agente" and announces it once, assertively', async () => {
      await mountLive({}, { getControlState: controlStateOf(running.agentId, 'paused', 55_000) });
      const aside = await panel();
      const timer = await within(aside).findByRole('timer');
      expect(timer).toHaveAttribute('data-warn');
      expect(timer).toHaveTextContent(
        /A pausa libera sozinha em \d+ s\. Depois disso o agente segue\. Parar agora\?/,
      );
      expect(
        within(aside).getByRole('button', { name: t('painel.pause.stop') }),
      ).toBeInTheDocument();
      expect(within(aside).getByRole('button', { name: /^Retomar / })).toBeInTheDocument();
      const assertive = aside.querySelector('[aria-live="assertive"]');
      expect(assertive?.textContent).toMatch(/A pausa libera sozinha em/);
    });

    it('"Parar agente" of the warning opens the same Windows confirmation as "Parar"', async () => {
      await mountLive({}, { getControlState: controlStateOf(running.agentId, 'paused', 55_000) });
      const aside = await panel();
      await userEvent.click(
        await within(aside).findByRole('button', { name: t('painel.pause.stop') }),
      );
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/^Parar o /)).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.cancel') }));
    });

    it('at the limit the pause frees itself: toast, the counter goes away (the local clock covers a late push)', async () => {
      await mountLive({}, { getControlState: controlStateOf(running.agentId, 'paused', 1_500) });
      const aside = await panel();
      expect(await within(aside).findByRole('timer')).toBeInTheDocument();
      expect(
        await screen.findByText(t('painel.pause.released'), {}, { timeout: 6_000 }),
      ).toBeInTheDocument();
      await waitFor(() => {
        expect(within(aside).queryByRole('timer')).not.toBeInTheDocument();
      });
    });

    it('the main frees the pause (onControlState running + onControlNotice pause_auto_released): the screen follows and says it once', async () => {
      const state = pushChannel<{
        sessionId: string;
        agentId: string | null;
        state: 'running' | 'paused' | 'stopped';
        pausedUntil: string | null;
      }>();
      const notice = pushChannel<Parameters<Parameters<EscritorioApi['onControlNotice']>[0]>[0]>();
      await mountLive(
        {},
        {
          getControlState: controlStateOf(running.agentId, 'paused', 300_000),
          onControlState: state.subscribe,
          onControlNotice: notice.subscribe,
        },
      );
      const aside = await panel();
      expect(await within(aside).findByRole('timer')).toBeInTheDocument();
      // The pause of ANOTHER agent changes nothing here.
      act(() => {
        state.emit({
          sessionId: LIVE_SESSION,
          agentId: 'outro-agente',
          state: 'running',
          pausedUntil: null,
        });
      });
      expect(within(aside).getByRole('timer')).toBeInTheDocument();
      act(() => {
        state.emit({
          sessionId: LIVE_SESSION,
          agentId: running.agentId,
          state: 'running',
          pausedUntil: null,
        });
        notice.emit({
          kind: 'pause_auto_released',
          target: { sessionId: LIVE_SESSION, agentId: running.agentId },
          at: new Date().toISOString(),
          message: 'Pausa encerrada: liberado automaticamente.',
        });
      });
      await waitFor(() => {
        expect(within(aside).queryByRole('timer')).not.toBeInTheDocument();
      });
      // Said once even though the push and the notice both reported it: the toast and, for readers, the live region.
      const said = await screen.findAllByText(t('painel.pause.released'));
      expect(said.length).toBeGreaterThanOrEqual(1);
      expect(said.length).toBeLessThanOrEqual(2);
      // "Pausar" is back.
      expect(within(aside).getByRole('button', { name: /^Pausar / })).toBeInTheDocument();
    });

    it('a pause made outside the panel (onControlState paused) shows the counter without any click here', async () => {
      const state = pushChannel<{
        sessionId: string;
        agentId: string | null;
        state: 'running' | 'paused' | 'stopped';
        pausedUntil: string | null;
      }>();
      await mountLive({}, { onControlState: state.subscribe });
      const aside = await panel();
      expect(within(aside).queryByRole('timer')).toBeNull();
      act(() => {
        state.emit({
          sessionId: LIVE_SESSION,
          agentId: running.agentId,
          state: 'paused',
          pausedUntil: new Date(Date.now() + 200_000).toISOString(),
        });
      });
      expect(await within(aside).findByRole('timer')).toBeInTheDocument();
    });

    it('with the real adapter: pausing through the API is followed by the panel, and a panel opened later reads it (getControlState)', async () => {
      const view = await mountLive();
      const aside = await panel();
      expect(within(aside).queryByRole('timer')).toBeNull();
      const paused = await view.api.pauseAgent({
        sessionId: LIVE_SESSION,
        agentId: running.agentId,
      });
      expect(paused.ok).toBe(true);
      expect(await within(aside).findByRole('timer')).toBeInTheDocument();
      // Close everything and open the panel again: the pause comes from the main, not from the memory of the screen.
      view.unmount();
      resetControlStore();
      const again = renderTree(
        view.api,
        <PanelHarness sessionId={LIVE_SESSION} agentType={running.agentType} />,
      );
      const second = await panel();
      expect(await within(second).findByRole('timer')).toBeInTheDocument();
      again.unmount();
    });
  },
);

describe('AgentPanel: stopped and stopping', { timeout: 30_000 }, () => {
  it('a stopped agent shows "Parado. Ele não retoma sozinho." and no controls', async () => {
    await mountLive({}, { getControlState: controlStateOf(running.agentId, 'stopped') });
    const aside = await panel();
    expect(await within(aside).findByText(t('painel.stop.done'))).toBeInTheDocument();
    expect(
      within(aside).queryByRole('button', { name: /^(Mandar mensagem|Pausar|Parar) / }),
    ).toBeNull();
  });

  it('stopAgent answers "stopping": the state says "Parando…" until the main reports it stopped', async () => {
    const state = pushChannel<{
      sessionId: string;
      agentId: string | null;
      state: 'running' | 'paused' | 'stopped';
      pausedUntil: string | null;
    }>();
    const view = await mountLive(
      {},
      {
        onControlState: state.subscribe,
        stopAgent: () =>
          Promise.resolve({ ok: true as const, data: { outcome: 'stopping' as const } }),
      },
    );
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: /^Parar / }));
    expect((await within(aside).findAllByText(t('painel.stop.stopping'))).length).toBeGreaterThan(
      0,
    );
    expect(within(aside).queryByText(t('painel.stop.done'))).toBeNull();
    act(() => {
      state.emit({
        sessionId: LIVE_SESSION,
        agentId: running.agentId,
        state: 'stopped',
        pausedUntil: null,
      });
    });
    expect(await within(aside).findByText(t('painel.stop.done'))).toBeInTheDocument();
    expect(
      within(aside).queryByRole('button', { name: /^(Mandar mensagem|Pausar|Parar) / }),
    ).toBeNull();
    expect(view.api).toBeDefined();
  });

  it('stopAgent answers "stopped": the final state and no controls', async () => {
    await mountLive(
      {},
      {
        stopAgent: () =>
          Promise.resolve({ ok: true as const, data: { outcome: 'stopped' as const } }),
      },
    );
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: /^Parar / }));
    expect((await within(aside).findAllByText(t('painel.stop.done'))).length).toBeGreaterThan(0);
    expect(
      within(aside).queryByRole('button', { name: /^(Mandar mensagem|Pausar|Parar) / }),
    ).toBeNull();
  });

  it('stopAgent answers "cancelled": nothing changes, no toast of failure, and the focus returns to "Parar"', async () => {
    await mountLive(
      {},
      {
        stopAgent: () =>
          Promise.resolve({ ok: true as const, data: { outcome: 'cancelled' as const } }),
      },
    );
    const aside = await panel();
    const stop = within(aside).getByRole('button', { name: /^Parar / });
    await userEvent.click(stop);
    await waitFor(() => {
      expect(stop).toHaveFocus();
    });
    expect(stop).toHaveTextContent(t('painel.action.stop'));
    expect(within(aside).queryByText(t('painel.stop.done'))).toBeNull();
    expect(within(aside).queryByText(t('painel.stop.stopping'))).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(t('errors.internal-error'))).toBeNull();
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
    expect(nav.push).toHaveBeenCalledWith(`/sessao/?id=${sessionId}&aba=console&foco=pedido`);
  });
});

describe('AgentPanel: a section fails on its own', { timeout: 30_000 }, () => {
  it('shows the error of the metrics with "Tentar de novo" while the other sections keep working', async () => {
    let calls = 0;
    await mountLive(
      {},
      {
        getMetricsV1: () => {
          calls += 1;
          return Promise.resolve(
            calls === 1
              ? { ok: false as const, error: problem('INTERNAL_ERROR') }
              : { ok: true as const, data: agentMetricsV1(LIVE_SESSION, running.agentId) },
          );
        },
      },
    );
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
    expect(t('painel.action.stop.label', { rotulo: 'UI' })).toBe('Parar UI');
    expect(within(aside).getByRole('button', { name: 'Parar UI' })).toBeInTheDocument();
  });
});
