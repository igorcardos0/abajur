// The hosted console over the contract v1.2: the speech of the TechLead (L-09), the indicator read from
// `getHostedSessionInfo` (L-08), "Interromper" (L-10), the stop of the session and the read-only mode without contact with
// the app. What the fixtures cannot be told to do is put in with `vi.spyOn` on the adapter or with `overrideApi`.
import {
  EVENT_SCHEMA_VERSION,
  problem,
  type EscritorioApi,
  type JsonObject,
  type NormalizedEvent,
} from '@escritorio/contracts';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { first, overrideApi, pushChannel, renderTree } from '@/components/confirm/test-support';
import type * as IpcModule from '@/lib/ipc';
import { t } from '@/lib/i18n';
import { seriousViolations } from '@/test/axe';

import { SessionConsole } from './session-console';
import { speechOf, speechesOf, MAX_SPEECH_CHARS } from './techlead-speech';
import { cleanConsoleTest, hostedWorld, prepareConsoleTest } from './test-support';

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

beforeEach(() => {
  link.value = 'connected';
  prepareConsoleTest();
});
afterEach(cleanConsoleTest);

// ----------------------------------------------------------------------------------------------- the speech of the TechLead

let counter = 0;
function stopEvent(
  sessionId: string,
  payload: JsonObject,
  extra: { readonly agentId?: string; readonly ts?: string; readonly source?: 'sdk' | 'hook' } = {},
): NormalizedEvent {
  counter += 1;
  return {
    event_id: `0198a000-0000-7000-8000-${String(counter).padStart(12, '0')}`,
    schema_version: EVENT_SCHEMA_VERSION,
    source: extra.source ?? 'sdk',
    session_id: sessionId,
    project_dir: null,
    ...(extra.agentId === undefined ? {} : { agent_id: extra.agentId }),
    ts: extra.ts ?? new Date(Date.now() - 60_000 + counter * 1_000).toISOString(),
    redact_version: 'test',
    payload,
    kind: 'stop',
  };
}

describe('speechOf: the opaque payload of a stop event is read defensively', () => {
  const SESSION = 'sessao-de-teste-123';

  it('takes `result` (SDK) first and `last_assistant_message` (hook) next', () => {
    expect(speechOf(stopEvent(SESSION, { result: 'do SDK', last_assistant_message: 'do hook' }))?.text).toBe(
      'do SDK',
    );
    expect(speechOf(stopEvent(SESSION, { last_assistant_message: 'do hook' }))?.text).toBe('do hook');
    expect(speechOf(stopEvent(SESSION, { result: '   ', last_assistant_message: 'do hook' }))?.text).toBe(
      'do hook',
    );
  });

  it.each([
    ['empty object', {}],
    ['blank', { result: '   \n\t' }],
    ['empty string', { result: '' }],
    ['a number', { result: 42 }],
    ['an object', { result: { text: 'oi' } }],
    ['a list', { result: ['oi'] }],
    ['null', { result: null }],
    ['both unusable', { result: false, last_assistant_message: 7 }],
  ] as const)('%s makes no speech', (_name, payload) => {
    expect(speechOf(stopEvent(SESSION, payload as JsonObject))).toBeNull();
  });

  it('only the stop of the main thread is the TechLead; a sub-agent and other kinds are not', () => {
    expect(speechOf(stopEvent(SESSION, { result: 'oi' }, { agentId: 'fx-frontend-ui' }))).toBeNull();
    const other = { ...stopEvent(SESSION, { result: 'oi' }), kind: 'tool_end' } as NormalizedEvent;
    expect(speechOf(other)).toBeNull();
  });

  it('an enormous text is cut in memory, the same turn told by the SDK and by the hook is one speech', () => {
    const huge = speechOf(stopEvent(SESSION, { result: 'x'.repeat(MAX_SPEECH_CHARS * 2) }));
    expect(huge?.text.length).toBe(MAX_SPEECH_CHARS);
    const twice = speechesOf([
      stopEvent(SESSION, { result: 'Pronto.' }, { source: 'sdk' }),
      stopEvent(SESSION, { last_assistant_message: 'Pronto.' }, { source: 'hook' }),
      stopEvent(SESSION, { result: 'Outra coisa.' }),
    ]);
    expect(twice.map((speech) => speech.text)).toEqual(['Pronto.', 'Outra coisa.']);
  });
});

/** A quiet hosted console whose `stop` events are the ones the test gives, plus a way to push new ones (`onEvents`). */
async function consoleWithStops(stops: NormalizedEvent[]) {
  const { api, sessionId } = await hostedWorld({ hostedStepDelayMs: 600_000 });
  const real = api.getSessionTimeline.bind(api);
  const events = pushChannel<{ events: NormalizedEvent[] }>();
  const shown = overrideApi(api, {
    getSessionTimeline: (input) =>
      input.kinds?.length === 1 && input.kinds[0] === 'stop'
        ? Promise.resolve({
            ok: true as const,
            data: { items: stops.map((e) => ({ ...e, session_id: sessionId })), nextCursor: null },
          })
        : real(input),
    onEvents: events.subscribe,
  });
  const view = renderTree(shown, <SessionConsole sessionId={sessionId} />);
  await screen.findByText(t('console.mode.label', { modo: 'Padrão', efeito: t('console.mode.default.effect') }));
  return { api, sessionId, view, events };
}

describe('SessionConsole: what the TechLead says (L-09)', { timeout: 40_000 }, () => {
  it('the end of each turn is a bubble on the left, labelled "TechLead · hora", inside the untrusted frame, in Markdown', async () => {
    await consoleWithStops([
      stopEvent('x', { result: 'Vou começar pelo **catálogo**.\n\n- itens\n- filtros' }),
      stopEvent('x', { last_assistant_message: 'Terminei a primeira parte.' }, { source: 'hook' }),
    ]);
    const first = await screen.findByText('catálogo');
    const frame = first.closest('figure');
    expect(frame).toHaveAttribute('data-untrusted');
    expect(frame).toHaveAttribute('data-variant', 'bubble');
    expect(frame?.getAttribute('aria-label')).toMatch(/^TechLead · \d{2}:\d{2}, conteúdo de fora do app$/);
    expect(screen.getByText('Terminei a primeira parte.').closest('figure')).toHaveAttribute(
      'data-untrusted',
    );
    // The empty state is gone: the TechLead has already said something.
    expect(screen.queryByText(t('console.empty'))).toBeNull();
  });

  it('a payload with nothing to show makes no bubble', async () => {
    await consoleWithStops([
      stopEvent('x', {}),
      stopEvent('x', { result: '   ' }),
      stopEvent('x', { result: 12 }),
      stopEvent('x', { result: { a: 1 } }),
      stopEvent('x', { result: 'de um subagente' }, { agentId: 'fx-frontend-ui' }),
    ]);
    expect(await screen.findByText(t('console.empty'))).toBeInTheDocument();
    expect(screen.queryByRole('figure', { name: /^TechLead/ })).toBeNull();
  });

  it('hostile text stays text: no element is created from it, `javascript:` is not a link, a huge text is bounded', async () => {
    const huge = `INICIO-${'a'.repeat(400_000)}-FIM`;
    await consoleWithStops([
      stopEvent('x', {
        result:
          '<img src=x onerror="alert(1)"> <script>alert(2)</script> [clique aqui](javascript:alert(3)) <a href="https://exemplo.com">html</a> ‮ [REDACTED:aws-access-key]',
      }),
      stopEvent('x', { result: huge }),
    ]);
    const frames = await screen.findAllByRole('figure', { name: /^TechLead/ });
    expect(frames).toHaveLength(2);
    const [hostile, big] = frames as [HTMLElement, HTMLElement];

    // The tags are shown as characters, never built.
    expect(hostile.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(hostile.textContent).toContain('<script>alert(2)</script>');
    expect(hostile.querySelector('img, script, iframe, object, embed, style')).toBeNull();
    expect(document.querySelector('script:not([type])')?.textContent ?? '').not.toContain('alert(2)');
    // `javascript:` never becomes a link, and neither does the raw anchor.
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
    expect(hostile.querySelector('a')).toBeNull();
    expect(hostile.textContent).toContain('clique aqui');
    // The bidi mark is an escape the user can see; the masked secret is a chip.
    expect(hostile.textContent).not.toContain('‮');
    expect(hostile.textContent).toContain('U+202E');

    // 400,000 characters: 64 KB shown and "Mostrar mais" for the rest, the page does not hold the whole text.
    expect(big.textContent.length).toBeLessThan(80_000);
    expect(within(big).getByRole('button', { name: t('common.show-more') })).toBeInTheDocument();
    expect(big.textContent).toContain('INICIO-');
    expect(big.textContent).not.toContain('-FIM');
  });

  it('a speech that arrives while the console is open is added and announced; the ones already there are not', async () => {
    const { sessionId, events } = await consoleWithStops([stopEvent('x', { result: 'Primeira fala.' })]);
    expect(await screen.findByText('Primeira fala.')).toBeInTheDocument();
    // The one that was already there was not announced as new.
    expect(document.querySelector('[aria-live] ')?.textContent ?? '').not.toContain(
      t('console.speech.announce'),
    );
    act(() => {
      events.emit({ events: [stopEvent(sessionId, { result: 'Segunda fala, ao vivo.' })] });
      // Another session's stop is not ours.
      events.emit({ events: [stopEvent('outra-sessao-999', { result: 'Fala de outra sessão.' })] });
    });
    expect(await screen.findByText('Segunda fala, ao vivo.')).toBeInTheDocument();
    expect(screen.queryByText('Fala de outra sessão.')).toBeNull();
    await waitFor(() => {
      expect(
        Array.from(document.querySelectorAll('[aria-live]')).some((region) =>
          region.textContent.includes(t('console.speech.announce')),
        ),
      ).toBe(true);
    });
  });

  it('has no serious or critical axe violations with speeches in the conversation', async () => {
    const { view } = await consoleWithStops([
      stopEvent('x', { result: '# Plano\n\n1. um\n2. dois\n\n```bash\npnpm test\n```' }),
    ]);
    await screen.findByText('pnpm test');
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------- the indicator from the main (L-08)

describe('SessionConsole: the indicator is read from getHostedSessionInfo (L-08)', { timeout: 40_000 }, () => {
  it('the mode, the settings and the access come from the main: a console opened from scratch says them right', async () => {
    const { api, sessionId } = await hostedWorld({ scenario: { hostedMode: 'acceptEdits' } });
    const ask = vi.spyOn(api, 'getHostedSessionInfo');
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    const mode = await screen.findByText(/^Modo: Aceitar edições/);
    expect(mode.closest('[data-style]')).toHaveAttribute('data-style', 'permissive');
    expect(mode.closest('[role="status"]')).toHaveTextContent(t('console.project-settings.off'));
    expect(mode.closest('[role="status"]')).toHaveTextContent(t('console.access.login'));
    expect(ask).toHaveBeenCalledWith({ sessionId });
  });

  it('project settings loaded and access by key are written', async () => {
    const { api, sessionId } = await hostedWorld();
    const shown = overrideApi(api, {
      getHostedSessionInfo: () =>
        Promise.resolve({
          ok: true as const,
          data: {
            hostedSessionId: '0198a000-0000-7000-8000-00000000f001',
            access: 'api-key' as const,
            permissionMode: 'plan' as const,
            projectSettingsLoaded: true,
            state: 'running' as const,
            startedAt: new Date(Date.now() - 60_000).toISOString(),
          },
        }),
    });
    renderTree(shown, <SessionConsole sessionId={sessionId} />);
    const mode = await screen.findByText(/^Modo: Planejar/);
    expect(mode.closest('[role="status"]')).toHaveTextContent(t('console.project-settings.loaded'));
    expect(mode.closest('[role="status"]')).toHaveTextContent(t('console.access.key'));
  });

  it('SESSION_NOT_FOUND: says the mode is not informed, never a guess', async () => {
    const { api, sessionId } = await hostedWorld();
    const shown = overrideApi(api, {
      getHostedSessionInfo: () =>
        Promise.resolve({ ok: false as const, error: problem('SESSION_NOT_FOUND') }),
    });
    renderTree(shown, <SessionConsole sessionId={sessionId} />);
    expect(await screen.findByText(t('console.mode.unknown'))).toBeInTheDocument();
    expect(screen.queryByText(/^Modo: /)).toBeNull();
  });

  it('state "stopping" shows the notice and blocks the composer; "ended" closes the console', async () => {
    const { api, sessionId } = await hostedWorld({ hostedStepDelayMs: 600_000 });
    const answers = { state: 'stopping' as 'running' | 'stopping' | 'ended' };
    const shown = overrideApi(api, {
      getHostedSessionInfo: () =>
        Promise.resolve({
          ok: true as const,
          data: {
            hostedSessionId: '0198a000-0000-7000-8000-00000000f002',
            access: 'claude-login' as const,
            permissionMode: 'default' as const,
            projectSettingsLoaded: false,
            state: answers.state,
            startedAt: new Date(Date.now() - 60_000).toISOString(),
          },
        }),
    });
    const view = renderTree(shown, <SessionConsole sessionId={sessionId} />);
    expect((await screen.findAllByText(t('console.stopping'))).length).toBeGreaterThan(0);
    expect(screen.getByRole('textbox', { name: t('console.composer.label') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('painel.message.send') })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    view.unmount();

    answers.state = 'ended';
    renderTree(shown, <SessionConsole sessionId={sessionId} />);
    expect(await screen.findByText(t('console.ended'))).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: t('console.composer.label') })).toBeNull();
  });

  it('changing the mode reads the indicator again (nothing is kept in the window)', async () => {
    const { api, sessionId } = await hostedWorld();
    const ask = vi.spyOn(api, 'getHostedSessionInfo');
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    await screen.findByText(/^Modo: Padrão/);
    const before = ask.mock.calls.length;
    await userEvent.click(screen.getByRole('button', { name: new RegExp(t('console.mode.change')) }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Planejar/ }));
    expect(await screen.findByText(/^Modo: Planejar/)).toBeInTheDocument();
    expect(ask.mock.calls.length).toBeGreaterThan(before);
  });
});

// ----------------------------------------------------------------------------------------------------- Interromper (L-10)

describe('SessionConsole: Interromper (L-10)', { timeout: 40_000 }, () => {
  async function openConsole(overrides: Partial<EscritorioApi> = {}) {
    const { api, sessionId } = await hostedWorld({ hostedStepDelayMs: 600_000 });
    const shown = overrideApi(api, overrides);
    const view = renderTree(shown, <SessionConsole sessionId={sessionId} />);
    await screen.findByText(/^Modo: Padrão/);
    return { api, sessionId, view };
  }

  it('calls interruptSession with the session, says "Interrompido…" under the composer and keeps the session open', async () => {
    const { api, sessionId } = await openConsole();
    const interrupt = vi.spyOn(api, 'interruptSession');
    const stop = vi.spyOn(api, 'stopSession');
    await userEvent.click(screen.getByRole('button', { name: t('console.interrupt') }));
    await waitFor(() => {
      expect(interrupt).toHaveBeenCalledWith({ sessionId });
    });
    expect((await screen.findAllByText(t('console.interrupted'))).length).toBeGreaterThan(0);
    expect(stop).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    // The composer is still there and the next message clears the notice.
    const field = screen.getByRole('textbox', { name: t('console.composer.label') });
    await userEvent.click(field);
    await userEvent.paste('Continue pelo catálogo');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => {
      expect(screen.queryByText(t('console.interrupted'))).toBeNull();
    });
    expect(screen.getByText(t('console.composer.hint'))).toBeInTheDocument();
  });

  it('while it runs the button says "Interrompendo…" and cannot be pressed twice', async () => {
    let release: (() => void) | null = null;
    const slow = vi.fn(
      () =>
        new Promise<{ ok: true; data: { outcome: 'interrupted' } }>((resolve) => {
          release = () => {
            resolve({ ok: true, data: { outcome: 'interrupted' } });
          };
        }),
    );
    await openConsole({ interruptSession: slow });
    const button = screen.getByRole('button', { name: t('console.interrupt') });
    await userEvent.click(button);
    expect(await screen.findByRole('button', { name: t('console.interrupting') })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: t('console.interrupting') }));
    expect(slow).toHaveBeenCalledTimes(1);
    act(() => {
      release?.();
    });
    expect(await screen.findByRole('button', { name: t('console.interrupt') })).toBeInTheDocument();
  });

  it.each([
    ['SESSION_NOT_ACTIVE', 'errors.session-not-active'],
    ['RATE_LIMITED', 'errors.rate-limited'],
    ['HOST_UNAVAILABLE', 'errors.host-unavailable'],
  ] as const)('%s: a toast with the next step, and the notice "Interrompido" does not appear', async (code, text) => {
    await openConsole({
      interruptSession: () => Promise.resolve({ ok: false as const, error: problem(code) }),
    });
    await userEvent.click(screen.getByRole('button', { name: t('console.interrupt') }));
    expect(await screen.findByText(t(text))).toBeInTheDocument();
    expect(screen.queryByText(t('console.interrupted'))).toBeNull();
  });

  it('the messages in the queue become "cancelled" when the main says so (onMessageStatus)', async () => {
    const status = pushChannel<{
      messageId: string;
      status: 'queued' | 'sent' | 'delivered' | 'unconfirmed' | 'failed' | 'cancelled';
      reason?: 'agent_ended' | 'session_ended' | 'block_too_large' | 'cancelled';
      updatedAt: string;
    }>();
    await openConsole({
      onMessageStatus: status.subscribe,
      sendMessage: () =>
        Promise.resolve({
          ok: true as const,
          data: { messageId: '0198a000-0000-7000-8000-00000000d001', status: 'queued' as const },
        }),
    });
    const field = screen.getByRole('textbox', { name: t('console.composer.label') });
    await userEvent.click(field);
    await userEvent.paste('Mensagem na fila');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(await screen.findByText(t('painel.message.queued'))).toBeInTheDocument();
    act(() => {
      status.emit({
        messageId: '0198a000-0000-7000-8000-00000000d001',
        status: 'sent',
        updatedAt: new Date().toISOString(),
      });
    });
    expect(await screen.findAllByText(t('painel.message.sent'))).not.toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: t('console.interrupt') }));
    await screen.findAllByText(t('console.interrupted'));
    act(() => {
      status.emit({
        messageId: '0198a000-0000-7000-8000-00000000d001',
        status: 'cancelled',
        updatedAt: new Date().toISOString(),
      });
    });
    expect(
      (await screen.findAllByText(t('painel.message.failed.cancelled'))).length,
    ).toBeGreaterThan(0);
  });

  it('with the real adapter: a message to the TechLead goes queued -> sent and Interromper withdraws it', async () => {
    const { sessionId } = await openConsole();
    const field = screen.getByRole('textbox', { name: t('console.composer.label') });
    await userEvent.click(field);
    await userEvent.paste('Esta mensagem vai ser retirada');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await screen.findByText('Esta mensagem vai ser retirada');
    await userEvent.click(screen.getByRole('button', { name: t('console.interrupt') }));
    expect(
      (await screen.findAllByText(t('painel.message.failed.cancelled'), {}, { timeout: 8_000 }))
        .length,
    ).toBeGreaterThan(0);
    expect(sessionId).not.toBe('');
  });

  it('the TechLead message goes through the console and passes by "sent" (real adapter), then "delivered"', async () => {
    await openConsole();
    const field = screen.getByRole('textbox', { name: t('console.composer.label') });
    await userEvent.click(field);
    await userEvent.paste('Pode começar');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect((await screen.findAllByText(t('painel.message.sent'), {}, { timeout: 8_000 })).length).toBeGreaterThan(0);
    expect(
      (await screen.findAllByText(/^Entregue às /, {}, { timeout: 8_000 })).length,
    ).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------------------------------------------- Parar sessão

describe('SessionConsole: Parar sessão (the Windows dialog is the main one)', { timeout: 40_000 }, () => {
  async function openConsole(overrides: Partial<EscritorioApi>) {
    const { api, sessionId } = await hostedWorld({ hostedStepDelayMs: 600_000 });
    const shown = overrideApi(api, overrides);
    renderTree(shown, <SessionConsole sessionId={sessionId} />);
    await screen.findByText(/^Modo: Padrão/);
    return { api, sessionId };
  }

  it('cancelled: nothing changes, no failure toast, no notice of stopping, and the app opened no dialog of its own', async () => {
    await openConsole({
      stopSession: () => Promise.resolve({ ok: true as const, data: { outcome: 'cancelled' as const } }),
    });
    await userEvent.click(screen.getByRole('button', { name: t('console.stop') }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: t('console.stop') })).not.toHaveAttribute(
        'aria-disabled',
      );
    });
    expect(screen.queryByText(t('console.stopping'))).toBeNull();
    expect(screen.queryByText(t('console.stop.stopped'))).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stopping: the notice "Parando a sessão…" blocks the composer', async () => {
    await openConsole({
      stopSession: () => Promise.resolve({ ok: true as const, data: { outcome: 'stopping' as const } }),
    });
    await userEvent.click(screen.getByRole('button', { name: t('console.stop') }));
    expect((await screen.findAllByText(t('console.stopping'))).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: t('painel.message.send') })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('stopped: the toast says it is over', async () => {
    await openConsole({
      stopSession: () => Promise.resolve({ ok: true as const, data: { outcome: 'stopped' as const } }),
    });
    await userEvent.click(screen.getByRole('button', { name: t('console.stop') }));
    expect(await screen.findByText(t('console.stop.stopped'))).toBeInTheDocument();
  });

  it('stopped while the session list still says active: the console reads the host again and shows the end (seen in the real app)', async () => {
    let ended = false;
    const { api, sessionId } = await hostedWorld({ hostedStepDelayMs: 600_000 });
    const real = api.getHostedSessionInfo.bind(api);
    const shown = overrideApi(api, {
      stopSession: () => {
        ended = true;
        return Promise.resolve({ ok: true as const, data: { outcome: 'stopped' as const } });
      },
      getHostedSessionInfo: async (input) => {
        const result = await real(input);
        return ended && result.ok
          ? { ok: true as const, data: { ...result.data, state: 'ended' as const } }
          : result;
      },
    });
    renderTree(shown, <SessionConsole sessionId={sessionId} />);
    await screen.findByText(/^Modo: Padrão/);
    await userEvent.click(screen.getByRole('button', { name: t('console.stop') }));
    expect(await screen.findByText(t('console.ended'), {}, { timeout: 8_000 })).toBeInTheDocument();
  });

  it('with the real adapter the confirmation is the simulated Windows dialog (C8), and confirming ends the session', async () => {
    const { api, sessionId } = await hostedWorld({ hostedStepDelayMs: 600_000 });
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    await screen.findByText(/^Modo: Padrão/);
    await userEvent.click(screen.getByRole('button', { name: t('console.stop') }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Parar a sessão de /)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.c8.action') }));
    expect(await screen.findByText(t('console.ended'), {}, { timeout: 8_000 })).toBeInTheDocument();
  });
});

// ------------------------------------------------------------------------------------------------- read-only without link

describe('SessionConsole: without contact with the app (read-only)', { timeout: 40_000 }, () => {
  it.each([
    ['reconnecting', 'ipc.readonly.reconnecting'],
    ['unavailable', 'ipc.readonly.unavailable'],
  ] as const)('%s: mode, interrupt, stop and the composer are disabled with the reason, and nothing is called', async (state, text) => {
    link.value = state;
    const { api, sessionId } = await hostedWorld({ hostedStepDelayMs: 600_000 });
    const interrupt = vi.spyOn(api, 'interruptSession');
    const stop = vi.spyOn(api, 'stopSession');
    const mode = vi.spyOn(api, 'setSessionPermissionMode');
    const send = vi.spyOn(api, 'sendMessage');
    const view = renderTree(api, <SessionConsole sessionId={sessionId} />);
    await screen.findByText(/^Modo: Padrão/);
    const reasons = await screen.findAllByText(t(text));
    const reasonId = reasons[0]?.id ?? '';
    expect(reasonId).not.toBe('');
    for (const name of [
      new RegExp(`^${t('console.interrupt')}$`),
      new RegExp(`^${t('console.stop')}$`),
      new RegExp(t('console.mode.change')),
    ]) {
      const button = screen.getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button.getAttribute('aria-describedby')).toBe(reasonId);
      await userEvent.click(button);
    }
    expect(screen.queryByRole('menuitem')).toBeNull();
    // Nor by keyboard: Enter, Space and the arrows leave the menu closed.
    const trigger = screen.getByRole('button', { name: new RegExp(t('console.mode.change')) });
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.queryByRole('menuitem')).toBeNull();
    expect(interrupt).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(mode).not.toHaveBeenCalled();
    // The composer keeps the draft but cannot send it.
    const field = screen.getByRole('textbox', { name: t('console.composer.label') });
    await userEvent.click(field);
    await userEvent.paste('rascunho');
    expect(screen.getByRole('button', { name: t('painel.message.send') })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(send).not.toHaveBeenCalled();
    expect(field).toHaveValue('rascunho');
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it('the cards of the requests are frozen: no answer goes out', async () => {
    link.value = 'reconnecting';
    const { api, sessionId } = await hostedWorld();
    const question = vi.spyOn(api, 'answerQuestion');
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    const card = await screen.findByRole('article', { name: t('console.question.title') }, { timeout: 8_000 });
    const submit = within(card).getByRole('button', { name: t('console.question.submit') });
    await userEvent.click(first(within(card).getAllByRole('radio')));
    await userEvent.click(submit);
    expect(question).not.toHaveBeenCalled();
    expect(submit).toHaveAttribute('aria-disabled', 'true');
  });
});
