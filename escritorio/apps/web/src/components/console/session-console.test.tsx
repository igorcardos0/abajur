import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRealtimeApi, first, renderTree } from '@/components/confirm/test-support';
import { setViewportWidth } from '@/components/shell/test-support';
import { systemClock, type FixtureClock } from '@/lib/fixtures/clock';
import { t } from '@/lib/i18n';
import { seriousViolations } from '@/test/axe';

import { SessionConsole } from './session-console';
import {
  answerUntilPermissions,
  card,
  cleanConsoleTest,
  hostedWorld,
  prepareConsoleTest,
  unlocked,
} from './test-support';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

const disposables: { fixture: { dispose: () => void } }[] = [];
beforeEach(prepareConsoleTest);
afterEach(() => {
  cleanConsoleTest();
  for (const api of disposables.splice(0)) api.fixture.dispose();
});

describe('SessionConsole: the hosted TechLead script, end to end', { timeout: 90_000 }, () => {
  it('3 questions, a plan with a change request, then 3 permissions, with the audit trail of each answer', async () => {
    // The adapter's time runs with the real clock plus `skew`: the rate-limit window below is crossed by moving the clock
    // forward, not by sleeping 10 real seconds (QA-111).
    let skew = 0;
    const clock: FixtureClock = { ...systemClock, now: () => Date.now() + skew };
    const { api, sessionId } = await hostedWorld({ clock });
    renderTree(api, <SessionConsole sessionId={sessionId} />);

    // ---- the questions (one AskUserQuestion call with three questions)
    const questions = await card(t('console.question.title'));
    const submit = within(questions).getByRole('button', { name: t('console.question.submit') });
    expect(submit).toHaveAttribute('aria-disabled', 'true');
    expect(within(questions).getByText(t('console.question.incomplete'))).toBeInTheDocument();
    expect(within(questions).getAllByRole('group').length).toBeGreaterThanOrEqual(3);
    await userEvent.click(within(questions).getByRole('radio', { name: /Clientes finais/ }));
    await userEvent.click(within(questions).getByRole('checkbox', { name: /Catálogo/ }));
    // The option with a preview shows it as safe Markdown.
    expect(await within(questions).findByText('grade de produtos')).toBeInTheDocument();
    await userEvent.click(within(questions).getByRole('checkbox', { name: /Contato/ }));
    await userEvent.click(within(questions).getByRole('radio', { name: /Esta semana/ }));
    await unlocked(submit);
    await userEvent.click(submit);
    await waitFor(() => {
      expect(questions).toHaveTextContent(/Respondido às \d{2}:\d{2}:/);
    });
    expect(questions).toHaveTextContent('Clientes finais');
    expect(questions).toHaveTextContent('Catálogo, Contato');
    expect(questions).toHaveTextContent('Esta semana');

    // ---- the plan: ask for a change first
    const plan = await card(t('console.plan.title'));
    expect(within(plan).getByText('Plano da loja')).toBeInTheDocument();
    await userEvent.click(within(plan).getByRole('button', { name: t('console.plan.changes') }));
    const why = within(plan).getByRole('textbox', { name: t('console.plan.changes.label') });
    await userEvent.type(why, 'Inclua um blog');
    const send = within(plan).getByRole('button', { name: t('console.plan.changes.send') });
    await unlocked(send);
    await userEvent.click(send);
    await waitFor(() => {
      expect(plan).toHaveTextContent(/Mudanças pedidas às \d{2}:\d{2}/);
    });
    // The TechLead proposes it again, revised; approve this one.
    const revised = await card(t('console.plan.title'), 1);
    expect(await within(revised).findByText(/Revisado conforme o pedido/)).toBeInTheDocument();
    const approve = within(revised).getByRole('button', { name: t('console.plan.approve') });
    await unlocked(approve);
    await userEvent.click(approve);
    await waitFor(() => {
      expect(revised).toHaveTextContent(/Plano aprovado às \d{2}:\d{2}/);
    });

    // ---- permission 1: Bash, approved once
    const bash = await card('O Bash quer rodar um comando');
    await waitFor(() => {
      expect(bash).toHaveTextContent(/Pedido de UI · frontend-ui/);
    });
    expect(within(bash).getByText('pnpm add react-hook-form@7.66.0')).toBeInTheDocument();
    // The rule `Bash(pnpm add:*)` in words, next to its button.
    expect(bash).toHaveTextContent(
      'Aprovar para esta sessão permite rodar comandos que começam com pnpm add sem perguntar de novo, até a sessão terminar.',
    );
    expect(bash).toHaveTextContent(t('console.permission.reason'));
    expect(
      within(bash).getByText('O comando altera o package.json').closest('figure'),
    ).toHaveAttribute('data-untrusted');
    const once = within(bash).getByRole('button', { name: t('console.permission.approve-once') });
    await unlocked(once);
    await userEvent.click(once);
    await waitFor(() => {
      expect(bash).toHaveTextContent(/Aprovado uma vez às \d{2}:\d{2}/);
    });

    // ---- permission 2: Edit, approved for the session through the (simulated) Windows dialog
    const edit = await card('O Edit quer editar um arquivo');
    expect(edit).toHaveTextContent('- <h1>Loja</h1>');
    expect(edit).toHaveTextContent('+ <h1>Loja da Aurora</h1>');
    const forSession = within(edit).getByRole('button', {
      name: t('console.permission.approve-session'),
    });
    await unlocked(forSession);
    await userEvent.click(forSession);
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(t('confirm.c1.message', { ferramenta: 'Edit' })),
    ).toBeInTheDocument();
    // The Windows dialog (the main's) shows the exact rule; the card summary keeps it in words.
    expect(within(dialog).getByText(/Regra: Edit\(src\/app\/\*\*\)/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.c1.action') }));
    await waitFor(() => {
      expect(edit).toHaveTextContent(
        /Aprovado para a sessão às \d{2}:\d{2} · editar arquivos em src\/app/,
      );
    });

    // ---- permission 3: Write, denied with a reason (the contract allows 5 answers every 10 s per session). The host has
    // no session rule for it: only "Aprovar só desta vez" and "Negar".
    skew += 10_000;
    const write = await card('O Write quer criar ou substituir um arquivo');
    expect(
      within(write).queryByRole('button', { name: t('console.permission.approve-session') }),
    ).toBeNull();
    expect(
      within(write).getByRole('button', { name: t('console.permission.approve-once') }),
    ).toBeInTheDocument();
    // ...and past the minimum age of the new card (SR-077 `CARD_TOO_RECENT`, 700 ms), which the sleep used to cover too.
    skew += 1_000;
    await userEvent.click(
      within(write).getByRole('button', { name: t('console.permission.deny.reason') }),
    );
    await userEvent.type(
      within(write).getByRole('textbox', { name: t('console.permission.deny.reason.label') }),
      'Não precisa deste arquivo',
    );
    await userEvent.click(
      within(write).getByRole('button', { name: t('console.permission.deny') }),
    );
    await waitFor(() => {
      expect(write).toHaveTextContent(/Negado às \d{2}:\d{2}/);
    });

    // ---- the audit trail has each answer, with how it was confirmed (RF-21)
    const trail = await api.getSessionTimeline({ sessionId, kinds: ['user_action'], limit: 200 });
    if (!trail.ok) throw new Error('timeline');
    const actions = trail.data.items.flatMap((e) => (e.kind === 'user_action' ? [e] : []));
    expect(actions.map((e) => `${e.action}:${e.confirmation}`)).toEqual([
      'create_session:none',
      'answer_question:card',
      'deny:card',
      'approve_once:card',
      'approve_once:card',
      'approve_session:native_dialog',
      'deny:card',
    ]);
    const pending = await api.listPendingInteractions({ sessionId });
    expect(pending.ok && pending.data.items).toEqual([]);
  });
});

describe(
  'SessionConsole: the native confirmation of "Aprovar para a sessão"',
  { timeout: 60_000 },
  () => {
    it('Cancelar in the Windows dialog leaves the card pending and the focus on the button', async () => {
      const { api, sessionId } = await hostedWorld();
      await answerUntilPermissions(api, sessionId);
      renderTree(api, <SessionConsole sessionId={sessionId} />);
      const bash = await card('O Bash quer rodar um comando');
      const forSession = within(bash).getByRole('button', {
        name: t('console.permission.approve-session'),
      });
      await unlocked(forSession);
      await userEvent.click(forSession);
      const dialog = await screen.findByRole('dialog');
      expect(
        within(dialog).getByText(t('confirm.c1.message', { ferramenta: 'Bash' })),
      ).toBeInTheDocument();
      expect(bash).toHaveTextContent(t('console.permission.confirming'));
      await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.cancel') }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(bash).toHaveAttribute('data-state', 'pending');
      await waitFor(() => {
        expect(forSession).toHaveFocus();
      });
      const trail = await api.getSessionTimeline({ sessionId, kinds: ['user_action'], limit: 200 });
      if (!trail.ok) throw new Error('timeline');
      expect(
        trail.data.items.some((e) => e.kind === 'user_action' && e.action === 'approve_session'),
      ).toBe(false);
    });
  },
);

describe('SessionConsole: states of the page', { timeout: 30_000 }, () => {
  it('a session that does not exist yet says the TechLead is starting', async () => {
    const api = createRealtimeApi();
    await api.fixture.ready();
    disposables.push(api);
    renderTree(api, <SessionConsole sessionId="inexistente-123" />);
    expect(await screen.findByText(t('console.starting'))).toBeInTheDocument();
  });

  it('an external session shows the empty state that explains where to answer', async () => {
    const api = createRealtimeApi();
    await api.fixture.ready();
    disposables.push(api);
    const sessions = await api.listSessions({ limit: 200 });
    if (!sessions.ok) throw new Error('sessions');
    const external = first(sessions.data.items.filter((s) => s.origin === 'external'));
    renderTree(api, <SessionConsole sessionId={external.sessionId} />);
    expect(await screen.findByText(t('console.external.title'))).toBeInTheDocument();
    expect(screen.getByText(t('console.external.body'))).toBeInTheDocument();
  });

  it('shows the user request in the conversation and the empty state while nothing was asked', async () => {
    const { api, sessionId } = await hostedWorld({ hostedStepDelayMs: 600_000 });
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    expect(
      await screen.findByText(
        /Quero uma landing para a loja, com catálogo e formulário de contato\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(t('console.empty'))).toBeInTheDocument();
    expect(screen.getByText(t('console.pending.empty'))).toBeInTheDocument();
  });

  it('the pending request is listed in the side column and activating it focuses the card title', async () => {
    const { api, sessionId } = await hostedWorld();
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    const questions = await card(t('console.question.title'));
    const aside = screen.getByRole('complementary', { name: /Pendências e sessão/ });
    expect(await within(aside).findByText(t('console.pending', { n: 1 }))).toBeInTheDocument();
    await userEvent.click(within(aside).getByRole('button', { name: /Pergunta do TechLead/ }));
    await waitFor(() => {
      expect(
        within(questions).getByRole('heading', { name: t('console.question.title') }),
      ).toHaveFocus();
    });
  });

  it('the conversation is a polite log and the initial focus is never a button that approves', async () => {
    const { api, sessionId } = await hostedWorld();
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    await card(t('console.question.title'));
    const log = screen.getByRole('log', { name: t('console.chat.label') });
    expect(log).toHaveAttribute('aria-live', 'polite');
    expect(log).toHaveAttribute('aria-relevant', 'additions');
    expect(document.body).toHaveFocus();
  });

  it('compact width: the side column becomes a "Pendências (N)" button that opens a drawer', async () => {
    setViewportWidth(1100);
    const { api, sessionId } = await hostedWorld();
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    await card(t('console.question.title'));
    expect(
      screen.queryByRole('complementary', { name: /Pendências e sessão/ }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      await screen.findByRole('button', { name: t('console.pending', { n: 1 }) }),
    );
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('has no serious or critical axe violations with the question card open', async () => {
    const { api, sessionId } = await hostedWorld();
    const view = renderTree(api, <SessionConsole sessionId={sessionId} />);
    await card(t('console.question.title'));
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe('SessionConsole: the message to the TechLead', { timeout: 30_000 }, () => {
  it('sends with Ctrl+Enter and shows the bubble with its delivery status (hosted: queued, sent, then delivered)', async () => {
    const { api, sessionId } = await hostedWorld();
    renderTree(api, <SessionConsole sessionId={sessionId} />);
    await card(t('console.question.title'));
    const field = screen.getByRole('textbox', { name: t('console.composer.label') });
    expect(field).toHaveValue('');
    expect(screen.getByText(t('console.composer.hint'))).toBeInTheDocument();
    await userEvent.click(field);
    await userEvent.paste('Pode começar pelo catálogo');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(await screen.findByText('Pode começar pelo catálogo')).toBeInTheDocument();
    expect(
      (await screen.findAllByText(/^Entregue às /, {}, { timeout: 8_000 })).length,
    ).toBeGreaterThan(0);
    expect(field).toHaveValue('');
  });
});
