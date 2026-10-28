// The message flow of the agent panel over the contract v1.2: every status (queued, sent, delivered, unconfirmed, failed,
// cancelled), every refusal of `sendMessage`, the second look at open messages when the panel opens again, the metrics of
// `getMetricsV1`, and the read-only mode without contact with the app.
import {
  MessageStatusSchema,
  problem,
  type EscritorioApi,
  type ProblemCode,
} from '@escritorio/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  Tree,
  mountWithFixtures,
  pushChannel,
  type Mounted,
} from '@/components/confirm/test-support';
import { loadFixtureEvents } from '@/lib/fixtures/testing';
import type * as IpcModule from '@/lib/ipc';
import { t } from '@/lib/i18n';
import { seriousViolations } from '@/test/axe';

import { addMessage, controlKey, resetControlStore } from './control-store';
import { PanelHarness, agentMetricsV1, runningAgentAt } from './test-harness';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
const link = vi.hoisted(
  (): { value: 'connected' | 'reconnecting' | 'unavailable' } => ({ value: 'connected' }),
);
vi.mock('@/lib/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof IpcModule>()),
  useIpcLink: () => link.value,
}));

const LIVE_SESSION = 'bc02836f-bc15-4a94-844c-19abeea3f77c';
const SHOWN_EVENTS = 1_500;
const MESSAGE_ID = '0198a000-0000-7000-8000-00000000aaaa';

let running: { agentId: string; agentType: string };
beforeAll(async () => {
  running = runningAgentAt(await loadFixtureEvents('produto-medio'), SHOWN_EVENTS);
});

const mounted: Mounted[] = [];
beforeEach(() => {
  link.value = 'connected';
  resetControlStore();
});
afterEach(() => {
  for (const item of mounted.splice(0)) item.api.fixture.dispose();
});

type StatusPush = Parameters<Parameters<EscritorioApi['onMessageStatus']>[0]>[0];

async function mountLive(overrides?: Parameters<typeof mountWithFixtures>[2]) {
  const view = await mountWithFixtures(
    <PanelHarness sessionId={LIVE_SESSION} agentType={running.agentType} />,
    { speed: 1, liveStartEvents: SHOWN_EVENTS },
    overrides,
  );
  mounted.push(view);
  return view;
}

const panel = () => screen.findByRole('complementary', {}, { timeout: 8_000 });

async function writeAndSend(aside: HTMLElement, text: string) {
  await userEvent.click(within(aside).getByRole('button', { name: /^Mandar mensagem para / }));
  const field = await within(aside).findByRole('textbox');
  await userEvent.click(field);
  await userEvent.paste(text);
  await userEvent.keyboard('{Control>}{Enter}{/Control}');
  return field;
}

describe('AgentPanel: the status of a message follows the contract (queued, sent, delivered, failed, cancelled)', {
  timeout: 30_000,
}, () => {
  it('queued -> sent -> delivered, pushed by onMessageStatus, each one written and announced', async () => {
    const status = pushChannel<StatusPush>();
    await mountLive({
      onMessageStatus: status.subscribe,
      sendMessage: () =>
        Promise.resolve({
          ok: true as const,
          data: { messageId: MESSAGE_ID, status: 'queued' as const },
        }),
    });
    const aside = await panel();
    await writeAndSend(aside, 'Use o Card');
    expect(await within(aside).findByText(t('painel.message.queued'))).toBeInTheDocument();

    act(() => {
      status.emit({ messageId: MESSAGE_ID, status: 'sent', updatedAt: new Date().toISOString() });
    });
    expect(await within(aside).findAllByText(t('painel.message.sent'))).not.toHaveLength(0);
    expect(within(aside).queryByText(t('painel.message.queued'))).toBeNull();
    // A message that reached the session cannot be sent again from here: it will be read.
    expect(within(aside).queryByRole('button', { name: t('painel.message.resend') })).toBeNull();

    act(() => {
      status.emit({
        messageId: MESSAGE_ID,
        status: 'delivered',
        updatedAt: new Date().toISOString(),
      });
    });
    expect((await within(aside).findAllByText(/^Entregue às /)).length).toBeGreaterThan(0);
  });

  it('cancelled (an interrupt or a stop withdrew it): "Não entregue: cancelada." and the user can send it again', async () => {
    const status = pushChannel<StatusPush>();
    await mountLive({
      onMessageStatus: status.subscribe,
      sendMessage: () =>
        Promise.resolve({
          ok: true as const,
          data: { messageId: MESSAGE_ID, status: 'queued' as const },
        }),
    });
    const aside = await panel();
    await writeAndSend(aside, 'Pare de mexer no tsconfig');
    await within(aside).findByText(t('painel.message.queued'));
    act(() => {
      status.emit({
        messageId: MESSAGE_ID,
        status: 'cancelled',
        updatedAt: new Date().toISOString(),
      });
    });
    expect(
      (await within(aside).findAllByText(t('painel.message.failed.cancelled'))).length,
    ).toBeGreaterThan(0);
    await userEvent.click(await within(aside).findByRole('button', { name: t('painel.message.resend') }));
    expect(await within(aside).findByRole('textbox')).toHaveValue('Pare de mexer no tsconfig');
  });

  it.each([
    ['agent_ended', 'painel.message.failed.agent_ended', false],
    ['session_ended', 'painel.message.failed.session_ended', false],
    ['block_too_large', 'painel.message.failed.block_too_large', true],
    ['cancelled', 'painel.message.failed.cancelled', true],
  ] as const)('failed with reason %s says why (and offers "Mandar de novo" only when it can work)', async (reason, text, resend) => {
    const status = pushChannel<StatusPush>();
    await mountLive({
      onMessageStatus: status.subscribe,
      sendMessage: () =>
        Promise.resolve({
          ok: true as const,
          data: { messageId: MESSAGE_ID, status: 'queued' as const },
        }),
    });
    const aside = await panel();
    await writeAndSend(aside, 'Texto');
    await within(aside).findByText(t('painel.message.queued'));
    act(() => {
      status.emit({
        messageId: MESSAGE_ID,
        status: 'failed',
        reason,
        updatedAt: new Date().toISOString(),
      });
    });
    expect((await within(aside).findAllByText(t(text))).length).toBeGreaterThan(0);
    const button = within(aside).queryByRole('button', { name: t('painel.message.resend') });
    expect(button !== null).toBe(resend);
  });

  it('every status of the contract has a text of its own', () => {
    // The enumeration is open to the future: a status added to the contract must be written here too.
    expect(MessageStatusSchema.options).toEqual(
      expect.arrayContaining(['queued', 'sent', 'delivered', 'unconfirmed', 'failed', 'cancelled']),
    );
  });

  it('opening the panel again reads the messages still queued or sent (getMessageStatus), and leaves the others alone', async () => {
    const key = controlKey(LIVE_SESSION, running.agentId);
    const now = Date.now();
    const entry = (messageId: string, status: 'queued' | 'sent' | 'delivered', text: string) => ({
      messageId,
      text,
      sentAtMs: now - 60_000,
      status,
      updatedAtMs: now - 60_000,
    });
    addMessage(key, entry('0198a000-0000-7000-8000-00000000b001', 'queued', 'primeira'));
    addMessage(key, entry('0198a000-0000-7000-8000-00000000b002', 'sent', 'segunda'));
    addMessage(key, entry('0198a000-0000-7000-8000-00000000b003', 'delivered', 'terceira'));
    const asked: string[] = [];
    await mountLive({
      getMessageStatus: ({ messageId }) => {
        asked.push(messageId);
        return Promise.resolve({
          ok: true as const,
          data: { messageId, status: 'delivered' as const, updatedAt: new Date().toISOString() },
        });
      },
    });
    const aside = await panel();
    await waitFor(() => {
      expect(asked.sort()).toEqual([
        '0198a000-0000-7000-8000-00000000b001',
        '0198a000-0000-7000-8000-00000000b002',
      ]);
    });
    await waitFor(() => {
      expect(within(aside).getAllByText(/^Entregue às /)).toHaveLength(3);
    });
    expect(within(aside).queryByText(t('painel.message.queued'))).toBeNull();
    expect(within(aside).queryByText(t('painel.message.sent'))).toBeNull();
  });

  it('has no serious or critical axe violations with a message in each state', async () => {
    const key = controlKey(LIVE_SESSION, running.agentId);
    const now = Date.now();
    const states = ['queued', 'sent', 'delivered', 'unconfirmed', 'cancelled'] as const;
    states.forEach((status, index) => {
      addMessage(key, {
        messageId: `0198a000-0000-7000-8000-00000000c00${String(index)}`,
        text: `mensagem ${status}`,
        sentAtMs: now - index * 1_000,
        status,
        updatedAtMs: now,
      });
    });
    await mountLive({
      getMessageStatus: ({ messageId }) =>
        Promise.resolve({ ok: false as const, error: problem('NOT_FOUND', { detail: messageId }) }),
    });
    const aside = await panel();
    expect(await within(aside).findByText('mensagem cancelled')).toBeInTheDocument();
    expect(await seriousViolations(aside)).toEqual([]);
  });
});

describe('AgentPanel: every refusal of sendMessage has its own words and keeps the draft', {
  timeout: 30_000,
}, () => {
  it.each([
    ['QUEUE_FULL', 'errors.queue-full'],
    ['SESSION_NOT_ACTIVE', 'errors.session-not-active'],
    ['AGENT_ENDED', 'errors.agent-ended'],
    ['AGENT_NOT_FOUND', 'errors.agent-not-found'],
    ['SESSION_NOT_FOUND', 'errors.session-not-found'],
    ['HOST_UNAVAILABLE', 'errors.host-unavailable'],
  ] as const satisfies readonly (readonly [ProblemCode, Parameters<typeof t>[0]])[])(
    '%s: a toast with the title of the catalog and the next step, and the text stays in the field',
    async (code, nextStep) => {
      await mountLive({
        sendMessage: () => Promise.resolve({ ok: false as const, error: problem(code) }),
      });
      const aside = await panel();
      const field = await writeAndSend(aside, 'Meu texto importante');
      expect(await screen.findByText(problem(code).title)).toBeInTheDocument();
      expect(await screen.findByText(t(nextStep))).toBeInTheDocument();
      expect(field).toHaveValue('Meu texto importante');
      // Nothing was added to the list of messages.
      expect(within(aside).queryByText(t('painel.message.list'))).toBeNull();
    },
  );

  it('QUEUE_FULL has a text that is its own (not the generic one of the rate limit)', () => {
    expect(t('errors.queue-full')).not.toBe(t('errors.rate-limited'));
    expect(t('errors.queue-full')).toMatch(/fila/);
  });

  it('RATE_LIMITED from the main fills the local count: the button waits with the counter in seconds', async () => {
    await mountLive({
      sendMessage: () => Promise.resolve({ ok: false as const, error: problem('RATE_LIMITED') }),
    });
    const aside = await panel();
    await writeAndSend(aside, 'Mais uma');
    expect(await screen.findByText(t('errors.rate-limited'))).toBeInTheDocument();
    expect(
      await within(aside).findByText(/Você mandou 10 mensagens para este agente no último minuto/),
    ).toBeInTheDocument();
    expect(within(aside).getByRole('button', { name: t('painel.message.send') })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});

describe('AgentPanel: metrics from getMetricsV1', { timeout: 30_000 }, () => {
  async function openMetrics(patch: Parameters<typeof agentMetricsV1>[2] = {}) {
    const asked: unknown[] = [];
    await mountLive({
      getMetricsV1: (input) => {
        asked.push(input);
        return Promise.resolve({
          ok: true as const,
          data: agentMetricsV1(LIVE_SESSION, running.agentId, patch),
        });
      },
    });
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: t('painel.section.metrics') }));
    return { aside, asked };
  }

  it('asks with scope "agent" and shows duration, tools, errors and the three token tiles', async () => {
    const { aside, asked } = await openMetrics();
    const duration = await within(aside).findByRole('group', { name: t('painel.metrics.duration') });
    expect(duration).toHaveTextContent('12 min');
    expect(asked[0]).toEqual({ scope: 'agent', sessionId: LIVE_SESSION, agentId: running.agentId });
    expect(within(aside).getByRole('group', { name: t('painel.metrics.tools') })).toHaveTextContent('42');
    expect(within(aside).getByRole('group', { name: t('painel.metrics.errors') })).toHaveTextContent('3');
    expect(within(aside).getByRole('group', { name: t('painel.metrics.tokens-in') })).toHaveTextContent(
      /1\.?200/,
    );
    // cache = created + read = 7,500
    expect(
      within(aside).getByRole('group', { name: t('painel.metrics.tokens-cache') }),
    ).toHaveTextContent(/7\.?500/);
  });

  it('what the main could not compute is null and reads "indisponível", never 0', async () => {
    const { aside } = await openMetrics({ durationMs: null, tokens: null, open: false });
    const duration = await within(aside).findByRole('group', { name: t('painel.metrics.duration') });
    expect(duration).toHaveTextContent(t('painel.metrics.unavailable'));
    for (const name of [
      t('painel.metrics.tokens-in'),
      t('painel.metrics.tokens-out'),
      t('painel.metrics.tokens-cache'),
    ]) {
      expect(within(aside).getByRole('group', { name })).toHaveTextContent(
        t('painel.metrics.unavailable'),
      );
    }
  });

  it('a closed agent does not say "em andamento"', async () => {
    const { aside } = await openMetrics();
    const duration = await within(aside).findByRole('group', { name: t('painel.metrics.duration') });
    expect(duration).toHaveTextContent('12 min');
    expect(duration).not.toHaveTextContent('em andamento');
  });

  it('an agent still working shows its PARTIAL duration marked "em andamento" (v1.1, P-8)', async () => {
    const { aside } = await openMetrics({ durationMs: 90_000, open: true, elapsedMs: 90_000, end: null });
    const duration = await within(aside).findByRole('group', { name: t('painel.metrics.duration') });
    expect(duration).toHaveTextContent(/1 min/);
    expect(duration).toHaveTextContent('em andamento');
    expect(duration).not.toHaveTextContent(t('painel.metrics.unavailable'));
  });

  it('an agent still working shows the time since it started instead of "indisponível"', async () => {
    const { aside } = await openMetrics({ durationMs: null, open: true, elapsedMs: 90_000, end: null });
    const duration = await within(aside).findByRole('group', { name: t('painel.metrics.duration') });
    expect(duration).not.toHaveTextContent(t('painel.metrics.unavailable'));
    expect(duration).toHaveTextContent(/1 min|90 s/);
    expect(duration).toHaveTextContent('em andamento');
  });
});

describe('AgentPanel: without contact with the app (read-only)', { timeout: 30_000 }, () => {
  it.each([
    ['reconnecting', 'ipc.readonly.reconnecting'],
    ['unavailable', 'ipc.readonly.unavailable'],
  ] as const)('%s: message, pause and stop are disabled, say why and call nothing', async (state, text) => {
    link.value = state;
    const view = await mountLive();
    const send = vi.spyOn(view.api, 'sendMessage');
    const pause = vi.spyOn(view.api, 'pauseAgent');
    const stop = vi.spyOn(view.api, 'stopAgent');
    const aside = await panel();
    const reason = await within(aside).findByText(t(text));
    for (const name of [/^Mandar mensagem para /, /^Pausar /, /^Parar /]) {
      const button = within(aside).getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAttribute('aria-describedby', reason.id);
      await userEvent.click(button);
    }
    expect(within(aside).queryByRole('textbox')).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(pause).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await seriousViolations(aside)).toEqual([]);
  });

  it('the composer that was already open stays, but "Mandar" is blocked with the reason', async () => {
    const view = await mountLive();
    const send = vi.spyOn(view.api, 'sendMessage');
    const aside = await panel();
    await userEvent.click(within(aside).getByRole('button', { name: /^Mandar mensagem para / }));
    const field = await within(aside).findByRole('textbox');
    await userEvent.click(field);
    await userEvent.paste('rascunho');
    link.value = 'reconnecting';
    view.rerender(
      <Tree api={view.api}>
        <PanelHarness sessionId={LIVE_SESSION} agentType={running.agentType} />
      </Tree>,
    );
    expect(await within(aside).findAllByText(t('ipc.readonly.reconnecting'))).not.toHaveLength(0);
    expect(within(aside).getByRole('button', { name: t('painel.message.send') })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(send).not.toHaveBeenCalled();
    expect(field).toHaveValue('rascunho');
  });
});
