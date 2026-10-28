// The console cards against a viewport that measures like a browser (src/test/viewport.ts), for the two bugs the user found
// in the installed app on 2026-10-28:
//   1. "Pergunta do TechLead" with four questions: everything answered and "Enviar respostas" stuck on "Confira antes de
//      aprovar…". The guard (SR-077) wanted half of the card on screen, which a card taller than twice the console never
//      has. Now the row of the buttons counts too, with the same 700 ms and the same window focus.
//   2. The permission card: three answers ("Aprovar só desta vez", "Aprovar para esta sessão" with the rule in words,
//      "Negar"), only two when the host has no rule, and never the "Conflito com o estado atual" toast.
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '@/lib/i18n';
import { ViewportModel } from '@/test/viewport';

import type { PendingInteraction, ThreadInteraction } from './interaction-model';
import { PermissionCard } from './permission-card';
import { PlanCard } from './plan-card';
import { QuestionCard } from './question-card';
import type { OfferedSessionRule } from './session-rule';
import { unlocked } from './test-support';
import type { AnswerResult } from './use-interactions';

const VIEWPORT = 600;
const CARD = VIEWPORT * 3;
const NOW = Date.parse('2026-10-28T19:00:00.000Z');
const SHA = 'a'.repeat(64);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let viewport: ViewportModel;

beforeEach(() => {
  viewport = new ViewportModel(VIEWPORT);
  vi.stubGlobal('IntersectionObserver', viewport.observerClass());
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function thread(
  over: Partial<PendingInteraction> & Pick<PendingInteraction, 'kind' | 'toolName' | 'input'>,
): ThreadInteraction {
  return {
    interaction: {
      requestId: '0199f3a0-0000-7000-8000-000000000001',
      toolUseId: 'toolu_01guard',
      sessionId: '0199f3a0-0000-7000-8000-0000000000aa',
      agentId: null,
      inputSha256: SHA,
      createdAt: new Date(NOW).toISOString(),
      expiresAt: new Date(NOW + 30 * 60_000).toISOString(),
      ...over,
    },
    resolution: null,
    arrivedAtMs: NOW,
    epoch: 0,
    changed: false,
  };
}

/**
 * Lays out the rendered card as one `height` px tall at the top of the page, with the row that holds `button` at its bottom,
 * and delivers the measurement. By default the card is `CARD` px: a third of it on screen, the buttons below the fold.
 */
function layOut(button: HTMLElement, height = CARD): void {
  const card = button.closest('article')?.parentElement;
  const row = button.parentElement;
  if (!card || !row) throw new Error('card or button row not found');
  viewport.place(card, 0, height);
  viewport.place(row, height - 56, 48);
  act(() => {
    viewport.flush();
  });
}

/** A card that fits the viewport, entirely on screen. */
function layOutShort(button: HTMLElement): void {
  layOut(button, VIEWPORT - 100);
}

function scrollToBottom(): void {
  act(() => {
    viewport.scrollTo(CARD - VIEWPORT);
  });
}

function scrollToTop(): void {
  act(() => {
    viewport.scrollTo(0);
  });
}

const FOUR_QUESTIONS = [
  {
    header: 'Público',
    question: 'Quem é o público principal?',
    a: 'Clientes finais',
    b: 'Lojistas',
  },
  { header: 'Prazo', question: 'Qual o prazo desejado?', a: 'Esta semana', b: 'Este mês' },
  { header: 'Stack', question: 'Qual a hospedagem?', a: 'Vercel', b: 'AWS' },
  { header: 'Idioma', question: 'Em que idioma?', a: 'Português', b: 'Inglês' },
].map(({ header, question, a, b }) => ({
  header,
  question,
  multiSelect: false,
  options: [
    { label: a, description: `Opção ${a}` },
    { label: b, description: `Opção ${b}` },
  ],
}));

describe('QuestionCard taller than the viewport (four questions)', { timeout: 20_000 }, () => {
  it('everything answered: "Enviar respostas" unlocks 700 ms after its row is on screen, and sends', async () => {
    const onSubmit = vi.fn<() => Promise<AnswerResult>>().mockResolvedValue('done');
    render(
      <QuestionCard
        item={thread({
          kind: 'question',
          toolName: 'AskUserQuestion',
          input: { questions: FOUR_QUESTIONS },
          questions: FOUR_QUESTIONS,
        })}
        resolution={null}
        agentLabel="TechLead"
        title={t('console.question.title')}
        nowMs={NOW}
        closedReason={null}
        onSubmit={onSubmit}
      />,
    );
    const submit = screen.getByRole('button', { name: t('console.question.submit') });
    layOut(submit);
    for (const question of FOUR_QUESTIONS) {
      await userEvent.click(
        screen.getByRole('radio', { name: new RegExp(question.options[0]?.label ?? '') }),
      );
    }
    // A third of the card on screen and the row below the fold: still locked well past 700 ms.
    await sleep(900);
    expect(submit).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(t('console.permission.guard'))).toBeInTheDocument();
    await userEvent.click(submit);
    expect(onSubmit).not.toHaveBeenCalled();

    // The user scrolls down to the button: the card is still only a third on screen, the row is whole.
    scrollToBottom();
    expect(submit).toHaveAttribute('aria-disabled', 'true');
    await unlocked(submit);
    expect(screen.queryByText(t('console.permission.guard'))).not.toBeInTheDocument();
    await userEvent.click(submit);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(
      Object.fromEntries(FOUR_QUESTIONS.map((q) => [q.question, q.options[0]?.label])),
      {},
    );
  });

  it('scrolled back to the top, the row is off screen and the card locks again', async () => {
    render(
      <QuestionCard
        item={thread({
          kind: 'question',
          toolName: 'AskUserQuestion',
          input: { questions: FOUR_QUESTIONS },
          questions: FOUR_QUESTIONS,
        })}
        resolution={null}
        agentLabel="TechLead"
        title={t('console.question.title')}
        nowMs={NOW}
        closedReason={null}
        onSubmit={vi.fn<() => Promise<AnswerResult>>().mockResolvedValue('done')}
      />,
    );
    const submit = screen.getByRole('button', { name: t('console.question.submit') });
    layOut(submit);
    for (const question of FOUR_QUESTIONS) {
      await userEvent.click(
        screen.getByRole('radio', { name: new RegExp(question.options[1]?.label ?? '') }),
      );
    }
    scrollToBottom();
    await unlocked(submit);
    scrollToTop();
    expect(submit).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(t('console.permission.guard'))).toBeInTheDocument();
  });
});

const LONG_DIFF = Array.from({ length: 120 }, (_, i) => `linha ${String(i)}`).join('\n');

function permission(sessionRule?: PendingInteraction['sessionRule']): ThreadInteraction {
  return thread({
    kind: 'permission',
    toolName: 'Read',
    input: { file_path: '~/.claude/time-dev/PROTOCOLO.md' },
    ...(sessionRule === undefined ? {} : { sessionRule }),
  });
}

function renderPermission(
  item: ThreadInteraction,
  onAnswer = vi.fn<() => Promise<AnswerResult>>().mockResolvedValue('done'),
) {
  render(
    <PermissionCard
      item={item}
      resolution={null}
      from="Pedido de TechLead · TechLead"
      agentLabel="TechLead"
      nowMs={NOW}
      closedReason={null}
      onAnswer={onAnswer}
    />,
  );
  return onAnswer;
}

describe('PermissionCard: the three answers and the rule in words', { timeout: 20_000 }, () => {
  const RULE = { toolName: 'Read', ruleContent: '~/.claude/time-dev/**' };

  it('with a rule from the host: "Aprovar só desta vez", "Aprovar para esta sessão" (with the rule in words) and "Negar"', () => {
    renderPermission(permission(RULE));
    const card = screen.getByRole('article');
    const buttons = within(card)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(buttons).toEqual(
      expect.arrayContaining([
        t('console.permission.deny'),
        t('console.permission.approve-session'),
        t('console.permission.approve-once'),
      ]),
    );
    expect(t('console.permission.approve-once')).toBe('Aprovar só desta vez');
    expect(t('console.permission.approve-session')).toBe('Aprovar para esta sessão');
    const sentence = t('console.permission.session-rule', {
      regra: 'ler arquivos em ~/.claude/time-dev e nas subpastas (só leitura)',
    });
    expect(sentence).toBe(
      'Aprovar para esta sessão permite ler arquivos em ~/.claude/time-dev e nas subpastas (só leitura) sem perguntar de novo, até a sessão terminar.',
    );
    expect(within(card).getByText(sentence)).toBeInTheDocument();
    const forSession = within(card).getByRole('button', {
      name: t('console.permission.approve-session'),
    });
    // Both approvals wait for the guard; the session one is described by the rule too.
    expect(forSession).toHaveAttribute('aria-disabled', 'true');
    expect(forSession).toHaveAccessibleDescription(expect.stringContaining(sentence));
    expect(card).not.toHaveTextContent(/Conflito/);
  });

  // The examples of docs/techlead/pedidos/hosted-session-approve.md (contract v1.4): the four scopes and a v1.3 producer.
  const SCOPES: readonly (readonly [string, OfferedSessionRule, string])[] = [
    [
      'command',
      { toolName: 'Bash', ruleContent: 'npm run build', scope: 'command', target: 'npm run build' },
      'rodar o comando npm run build',
    ],
    [
      'domain',
      {
        toolName: 'WebFetch',
        ruleContent: 'domain:docs.example.com',
        scope: 'domain',
        target: 'docs.example.com',
      },
      'abrir páginas de docs.example.com',
    ],
    [
      'read_file',
      {
        toolName: 'Read',
        ruleContent: '//c/Users/igord/Projetos/outro/README.md',
        scope: 'read_file',
        target: 'C:\\Users\\igord\\Projetos\\outro\\README.md',
      },
      'ler o arquivo C:\\Users\\igord\\Projetos\\outro\\README.md (só leitura)',
    ],
    [
      'read_folder',
      {
        toolName: 'Read',
        ruleContent: '//c/Users/igord/Projetos/outro/**',
        scope: 'read_folder',
        target: 'C:\\Users\\igord\\Projetos\\outro',
      },
      'ler arquivos em C:\\Users\\igord\\Projetos\\outro e nas subpastas (só leitura)',
    ],
    [
      'no scope (v1.3)',
      { toolName: 'Bash', ruleContent: 'npm run build' },
      'rodar o comando npm run build',
    ],
  ];

  it.each(SCOPES)(
    'scope %s: the session button and the rule in words',
    (_scope, sessionRule, words) => {
      renderPermission(permission(sessionRule));
      const card = screen.getByRole('article');
      const sentence = t('console.permission.session-rule', { regra: words });
      expect(within(card).getByText(sentence)).toBeInTheDocument();
      expect(
        within(card).getByRole('button', { name: t('console.permission.approve-session') }),
      ).toHaveAccessibleDescription(expect.stringContaining(sentence));
    },
  );

  it('markup in the target shows as literal text, never as formatting', () => {
    const sessionRule: OfferedSessionRule = {
      toolName: 'Read',
      ruleContent: '//c/x/**',
      scope: 'read_folder',
      target: 'C:\\x\\<b>negrito</b> **forte** `code`',
    };
    renderPermission(permission(sessionRule));
    const chip = screen.getByText(
      t('console.permission.session-rule', {
        regra:
          'ler arquivos em C:\\x\\<b>negrito</b> **forte** `code` e nas subpastas (só leitura)',
      }),
    );
    // One text node: no <b>, no <strong>, no <code> made out of the target.
    expect(chip.childElementCount).toBe(0);
  });

  it('"Aprovar para esta sessão" sends allow_session with the rule in words for the summary', async () => {
    const onAnswer = renderPermission(permission(RULE));
    const forSession = screen.getByRole('button', {
      name: t('console.permission.approve-session'),
    });
    layOutShort(forSession);
    await unlocked(forSession);
    await userEvent.click(forSession);
    expect(onAnswer).toHaveBeenCalledWith({
      decision: 'allow_session',
      report: 'allow-session',
      rule: 'ler arquivos em ~/.claude/time-dev e nas subpastas (só leitura)',
    });
  });

  it('"Aprovar só desta vez" sends allow_once', async () => {
    const onAnswer = renderPermission(permission(RULE));
    const once = screen.getByRole('button', { name: t('console.permission.approve-once') });
    layOutShort(once);
    await unlocked(once);
    await userEvent.click(once);
    expect(onAnswer).toHaveBeenCalledWith({
      decision: 'allow_once',
      report: 'allow-once',
      rule: null,
    });
  });

  it('without a rule from the host: only "Aprovar só desta vez" and "Negar", no rule and no conflict message', async () => {
    const onAnswer = renderPermission(permission());
    const card = screen.getByRole('article');
    expect(
      within(card).queryByRole('button', { name: t('console.permission.approve-session') }),
    ).toBeNull();
    expect(
      within(card).getByRole('button', { name: t('console.permission.approve-once') }),
    ).toBeInTheDocument();
    expect(
      within(card).getByRole('button', { name: t('console.permission.deny') }),
    ).toBeInTheDocument();
    expect(card).not.toHaveTextContent(/sem perguntar de novo/);
    expect(card).not.toHaveTextContent(/Conflito/);
    expect(card).not.toHaveTextContent(t('console.permission.no-rule'));
    const once = within(card).getByRole('button', { name: t('console.permission.approve-once') });
    layOutShort(once);
    await unlocked(once);
    await userEvent.click(once);
    expect(onAnswer).toHaveBeenCalledWith({
      decision: 'allow_once',
      report: 'allow-once',
      rule: null,
    });
  });

  it('a card taller than the viewport (long diff) unlocks with its button row on screen, and locks when it leaves', async () => {
    renderPermission(
      thread({
        kind: 'permission',
        toolName: 'Edit',
        input: {
          file_path: 'src/app/page.tsx',
          old_string: LONG_DIFF,
          new_string: `${LONG_DIFF}\nfim`,
        },
        sessionRule: { toolName: 'Edit', ruleContent: 'src/app/**' },
      }),
    );
    const once = screen.getByRole('button', { name: t('console.permission.approve-once') });
    const forSession = screen.getByRole('button', {
      name: t('console.permission.approve-session'),
    });
    layOut(once);
    scrollToBottom();
    await unlocked(once);
    await unlocked(forSession);
    scrollToTop();
    expect(once).toHaveAttribute('aria-disabled', 'true');
    expect(forSession).toHaveAttribute('aria-disabled', 'true');
    // "Negar" never waits.
    expect(screen.getByRole('button', { name: t('console.permission.deny') })).not.toHaveAttribute(
      'aria-disabled',
    );
  });
});

describe('PlanCard taller than the viewport', { timeout: 20_000 }, () => {
  it('"Aprovar o plano" unlocks with its button row on screen and locks again when it leaves', async () => {
    const onAnswer = vi.fn<() => Promise<AnswerResult>>().mockResolvedValue('done');
    render(
      <PlanCard
        item={thread({
          kind: 'permission',
          toolName: 'ExitPlanMode',
          input: { plan: `# Plano\n\n${LONG_DIFF}` },
        })}
        resolution={null}
        agentLabel="TechLead"
        nowMs={NOW}
        closedReason={null}
        onAnswer={onAnswer}
      />,
    );
    const approve = screen.getByRole('button', { name: t('console.plan.approve') });
    layOut(approve);
    await sleep(800);
    expect(approve).toHaveAttribute('aria-disabled', 'true');
    scrollToBottom();
    await unlocked(approve);
    scrollToTop();
    expect(approve).toHaveAttribute('aria-disabled', 'true');
    scrollToBottom();
    await unlocked(approve);
    await userEvent.click(approve);
    expect(onAnswer).toHaveBeenCalledWith({
      decision: 'allow_once',
      report: 'plan-approved',
      rule: null,
    });
  });
});
