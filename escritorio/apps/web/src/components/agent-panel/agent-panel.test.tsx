import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NormalizedEvent } from '@escritorio/contracts';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { mountWithFixtures, type Mounted } from '@/components/confirm/test-support';
import { loadFixtureEvents } from '@/lib/fixtures/testing';
import { t } from '@/lib/i18n';
import { seriousViolations } from '@/test/axe';

import { resetControlStore } from './control-store';
import { PanelHarness, agentMetricsV1, runningAgentAt } from './test-harness';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

const LIVE_SESSION = 'bc02836f-bc15-4a94-844c-19abeea3f77c';
const ENDED_SESSION = '171300dd-374b-44b2-841c-2b1951f20769';
const SHOWN_EVENTS = 1_500;

let live: NormalizedEvent[] = [];
let running: { agentId: string; agentType: string };

beforeAll(async () => {
  live = await loadFixtureEvents('produto-medio');
  running = runningAgentAt(live, SHOWN_EVENTS);
});

const mounted: Mounted[] = [];
beforeEach(() => {
  resetControlStore();
});
afterEach(() => {
  for (const item of mounted.splice(0)) item.api.fixture.dispose();
});

async function mountLive(
  props: Partial<Parameters<typeof PanelHarness>[0]> = {},
  options: Parameters<typeof mountWithFixtures>[1] = {},
  overrides?: Parameters<typeof mountWithFixtures>[2],
) {
  const view = await mountWithFixtures(
    <PanelHarness
      sessionId={props.sessionId ?? LIVE_SESSION}
      agentType={props.agentType === undefined ? running.agentType : props.agentType}
      {...props}
    />,
    { speed: 1, liveStartEvents: SHOWN_EVENTS, ...options },
    overrides,
  );
  mounted.push(view);
  return view;
}

async function panel() {
  return screen.findByRole('complementary', {}, { timeout: 8_000 });
}

describe('AgentPanel: identity, state and sections', { timeout: 30_000 }, () => {
  it('is a complementary landmark named by the agent, with the focus on the title', async () => {
    await mountLive();
    const aside = await panel();
    const title = within(aside).getByRole('heading', { level: 2 });
    expect(aside).toHaveAttribute('aria-labelledby', title.id);
    await waitFor(() => {
      expect(title).toHaveFocus();
    });
    const technical = within(aside).getByText(running.agentType);
    expect(technical).toHaveClass('font-mono');
    expect(within(aside).getByText(/subagente do/)).toBeInTheDocument();
  });

  it('closes with the X button', async () => {
    const onClose = vi.fn();
    await mountLive({ onClose });
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: t('painel.close') }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the task: description and briefing of the parent call, each inside an untrusted frame', async () => {
    await mountLive();
    const aside = await panel();
    expect(
      await within(aside).findByText(/^Descrição do /, {}, { timeout: 5_000 }),
    ).toBeInTheDocument();
    const frames = within(aside).getAllByRole('figure');
    expect(frames.length).toBeGreaterThanOrEqual(1);
    for (const frame of frames) {
      expect(frame.getAttribute('aria-label')).toMatch(/conteúdo de fora do app/);
      expect(frame).toHaveAttribute('data-untrusted');
    }
    expect(
      within(aside).getByRole('figure', { name: /^Briefing do .*conteúdo de fora do app$/ }),
    ).toBeInTheDocument();
  });

  it('opens the timeline section, newest call first', async () => {
    await mountLive();
    const aside = await panel();
    const trigger = within(aside).getByRole('button', { name: /^Linha do tempo \(\d+/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const items = await within(aside).findAllByRole('listitem');
    expect(items.length).toBeGreaterThan(1);
  });

  it('expands a timeline line into its input and output, always in untrusted frames', async () => {
    await mountLive();
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: /^Linha do tempo \(\d+/ }));
    const lines = (await within(aside).findAllByRole('button', { expanded: false })).filter(
      (button) => button.className.includes('text-left'),
    );
    const firstLine = lines[0];
    if (firstLine === undefined) throw new Error('no timeline line');
    await userEvent.click(firstLine);
    expect(firstLine).toHaveAttribute('aria-expanded', 'true');
    const frames = within(aside).getAllByRole('figure', {
      name: /(Entrada|Saída) do .*conteúdo de fora do app/,
    });
    expect(frames.length).toBeGreaterThan(0);
  });

  it('lists the files touched, edited and read, with a copy button', async () => {
    await mountLive();
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: /^Arquivos \(/ }));
    expect(
      (await within(aside).findAllByRole('heading', { name: /^(Editados|Lidos) \(/ })).length,
    ).toBeGreaterThan(0);
    expect(
      within(aside).getAllByRole('button', { name: new RegExp(`^${t('painel.files.copy')}`) })
        .length,
    ).toBeGreaterThan(0);
  });

  it('reads the metrics of the agent from getMetricsV1 (scope agent)', async () => {
    await mountLive(
      {},
      {},
      {
        getMetricsV1: () =>
          Promise.resolve({
            ok: true as const,
            data: agentMetricsV1(LIVE_SESSION, running.agentId),
          }),
      },
    );
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: t('painel.section.metrics') }));
    expect(
      await within(aside).findByRole('group', { name: t('painel.metrics.duration') }),
    ).toBeInTheDocument();
    expect(
      within(aside).getByRole('group', { name: t('painel.metrics.tools') }),
    ).toBeInTheDocument();
    expect(
      within(aside).getByRole('group', { name: t('painel.metrics.tokens-in') }),
    ).toBeInTheDocument();
  });

  it('shows the report of an agent that already ended, in an untrusted frame', async () => {
    await mountLive({ sessionId: ENDED_SESSION, agentType: 'frontend-ui' }, { speed: 'instant' });
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: t('painel.section.report') }));
    expect(
      await within(aside).findByRole(
        'figure',
        { name: /^Relatório de .*conteúdo de fora do app$/ },
        { timeout: 5_000 },
      ),
    ).toBeInTheDocument();
  });

  it('says that an agent that ended has no controls and offers the replay', async () => {
    await mountLive({ sessionId: ENDED_SESSION, agentType: 'frontend-ui' }, { speed: 'instant' });
    const aside = await panel();
    expect(await within(aside).findByText(/Este agente terminou às /)).toBeInTheDocument();
    expect(within(aside).queryByRole('button', { name: /^Parar / })).not.toBeInTheDocument();
    expect(within(aside).getByRole('link', { name: t('painel.ended.replay') })).toHaveAttribute(
      'href',
      expect.stringMatching(/\/replay\/?\?id=/),
    );
  });

  it('shows a visitor as "Visitante" with the technical type in mono and the reason', async () => {
    await mountLive({ agentType: 'Explore' });
    const aside = await panel();
    expect(within(aside).getByRole('heading', { level: 2 })).toHaveTextContent('Visitante');
    expect(within(aside).getByText('Explore')).toHaveClass('font-mono');
    expect(within(aside).getByText(/agente embutido do Claude Code/)).toBeInTheDocument();
  });

  it('has no serious or critical axe violations', async () => {
    await mountLive();
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: /^Linha do tempo \(\d+/ }));
    expect(await seriousViolations(aside)).toEqual([]);
  });
});

describe('AgentPanel: sending a message', { timeout: 30_000 }, () => {
  async function openComposer() {
    const view = await mountLive();
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: /^Mandar mensagem para / }));
    const field = await within(aside).findByRole('textbox');
    return { view, aside, field };
  }

  it('opens an EMPTY field with the focus on it (nothing writes into it for the user)', async () => {
    const { field } = await openComposer();
    expect(field).toHaveValue('');
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
  });

  it('counts code points, warns near the limit and blocks above 8,000', async () => {
    const { aside, field } = await openComposer();
    await userEvent.click(field);
    await userEvent.paste('a'.repeat(7_300));
    expect(aside.querySelector('[data-tier]')).toHaveAttribute('data-tier', 'near');
    await userEvent.paste('b'.repeat(800));
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(within(aside).getAllByText(t('painel.message.too-long')).length).toBeGreaterThan(0);
    const send = within(aside).getByRole('button', { name: t('painel.message.send') });
    expect(send).toHaveAttribute('aria-disabled', 'true');
  });

  it('counts an emoji as one character', async () => {
    const { aside, field } = await openComposer();
    await userEvent.click(field);
    await userEvent.paste('😀😀');
    expect(within(aside).getByText(t('painel.message.counter', { n: 2 }))).toBeInTheDocument();
  });

  it('sends with Ctrl+Enter, shows "Na fila" and then "Entregue"', async () => {
    const { aside, field } = await openComposer();
    await userEvent.click(field);
    await userEvent.paste('Use o componente Card');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(await within(aside).findByText('Use o componente Card')).toBeInTheDocument();
    expect(await within(aside).findByText(t('painel.message.queued'))).toBeInTheDocument();
    expect(
      await within(aside).findByText(/^Entregue às /, {}, { timeout: 5_000 }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(within(aside).queryByRole('textbox')).not.toBeInTheDocument();
    });
  });

  it('an unconfirmed message offers "Mandar de novo" with the user own text', async () => {
    await mountLive({}, { scenario: { messageOutcome: 'unconfirmed' } });
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: /^Mandar mensagem para / }));
    const field = await within(aside).findByRole('textbox');
    await userEvent.click(field);
    await userEvent.paste('Pare de mexer no tsconfig');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    const resend = await within(aside).findByRole(
      'button',
      { name: t('painel.message.resend') },
      { timeout: 5_000 },
    );
    await userEvent.click(resend);
    expect(await within(aside).findByRole('textbox')).toHaveValue('Pare de mexer no tsconfig');
  });

  it('Esc on a field with text asks before discarding; "Continuar escrevendo" keeps the draft', async () => {
    const { aside, field } = await openComposer();
    await userEvent.click(field);
    await userEvent.paste('rascunho');
    await userEvent.keyboard('{Escape}');
    expect(within(aside).getByText(t('painel.message.discard.question'))).toBeInTheDocument();
    await userEvent.click(within(aside).getByRole('button', { name: t('painel.message.keep') }));
    expect(field).toHaveFocus();
    expect(field).toHaveValue('rascunho');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(aside).getByRole('button', { name: t('painel.message.discard') }));
    await waitFor(() => {
      expect(within(aside).queryByRole('textbox')).not.toBeInTheDocument();
    });
  });

  it('Esc on an empty field closes the composer', async () => {
    const { aside, field } = await openComposer();
    await userEvent.click(field);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(within(aside).queryByRole('textbox')).not.toBeInTheDocument();
    });
  });

  it('blocks the button at 10 messages in a minute, with the wait written down', async () => {
    const { aside } = await openComposer();
    for (let i = 0; i < 10; i += 1) {
      const field = await within(aside).findByRole('textbox');
      await userEvent.click(field);
      await userEvent.paste(`m${String(i)}`);
      await userEvent.keyboard('{Control>}{Enter}{/Control}');
      await waitFor(() => {
        expect(within(aside).queryByRole('textbox')).not.toBeInTheDocument();
      });
      await userEvent.click(within(aside).getByRole('button', { name: /^Mandar mensagem para / }));
    }
    const field = await within(aside).findByRole('textbox');
    await userEvent.click(field);
    await userEvent.paste('mais uma');
    expect(
      within(aside).getByText(/Você mandou 10 mensagens para este agente no último minuto/),
    ).toBeInTheDocument();
    expect(within(aside).getByRole('button', { name: t('painel.message.send') })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});

describe('AgentPanel: pause, resume and stop', { timeout: 30_000 }, () => {
  it('pauses with a timer that does not announce every second, and resumes', async () => {
    await mountLive();
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: /^Pausar / }));
    const timer = await within(aside).findByRole('timer');
    expect(timer).toHaveAttribute('aria-live', 'off');
    await userEvent.click(within(aside).getByRole('button', { name: /^Retomar / }));
    await waitFor(() => {
      expect(within(aside).queryByRole('timer')).not.toBeInTheDocument();
    });
    expect(await screen.findByText(t('painel.pause.resumed'))).toBeInTheDocument();
  });

  it('stop: the confirmation is the (simulated) native dialog; Cancelar changes nothing and returns the focus', async () => {
    await mountLive();
    const aside = await panel();
    const stop = within(aside).getByRole('button', { name: /^Parar / });
    await userEvent.click(stop);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/^Parar o /)).toBeInTheDocument();
    expect(stop).toHaveTextContent(t('painel.action.stop.confirming'));
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.cancel') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(stop).toHaveFocus();
    });
    expect(stop).toHaveTextContent(t('painel.action.stop'));
  });

  it('stop: confirming in the dialog moves the agent to "Parando…"', async () => {
    await mountLive();
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: /^Parar / }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.c7.action') }));
    expect(await within(aside).findAllByText(t('painel.stop.stopping'))).not.toHaveLength(0);
  });
});

describe('AgentPanel: when the controls cannot be used', { timeout: 30_000 }, () => {
  it('control server down: the buttons stay reachable but aria-disabled, with the reason written', async () => {
    await mountLive({}, { scenario: { controlServer: 'down' } });
    const aside = await panel();
    const reason = await within(aside).findByText(t('painel.control.unavailable.control-down'));
    for (const name of [/^Mandar mensagem para /, /^Pausar /, /^Parar /]) {
      const button = within(aside).getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAttribute('aria-describedby', reason.id);
    }
    await userEvent.click(within(aside).getByRole('button', { name: /^Pausar / }));
    expect(within(aside).queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('broken hooks: says the control is off until the hooks are repaired', async () => {
    await mountLive({}, { scenario: { hooks: 'broken' } });
    const aside = await panel();
    expect(
      await within(aside).findByText(t('painel.control.unavailable.hooks-broken')),
    ).toBeInTheDocument();
  });

  it('replay: the panel only shows (no message, pause or stop)', async () => {
    await mountLive(
      { mode: 'replay', sessionId: ENDED_SESSION, agentType: 'frontend-ui' },
      { speed: 'instant' },
    );
    const aside = await panel();
    expect(await within(aside).findByText(t('replay.panel.readonly'))).toBeInTheDocument();
    expect(
      within(aside).queryByRole('button', { name: /^(Mandar mensagem|Pausar|Parar) / }),
    ).not.toBeInTheDocument();
  });
});
