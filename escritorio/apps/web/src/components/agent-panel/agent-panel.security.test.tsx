import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NormalizedEvent } from '@escritorio/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mountWithFixtures, type Mounted } from '@/components/confirm/test-support';
import { makeAgent, makeController } from '@/components/shell/test-support';
import { t } from '@/lib/i18n';
import { seriousViolations } from '@/test/axe';

import { AgentPanel } from './agent-panel';
import { resetControlStore } from './control-store';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

// SR-104 to SR-111 and SR-115 in the panel: everything an agent wrote is data. A hostile briefing, description, command and
// output must come out as inert text inside the untrusted frames, never as markup, never in a title or a button.
const SESSION = 'synthetic-session-1';
const HOSTILE_DESCRIPTION = '<img src=x onerror=alert(1)> construir a loja';
const HOSTILE_PROMPT = [
  '# Briefing <script>alert(1)</script>',
  '',
  '<iframe src="https://evil.example"></iframe>',
  '![pixel](https://evil.example/p.png) e [site](https://example.com/a) e [x](javascript:alert(1))',
  'RLO \u202e escondido e a chave [REDACTED:aws]',
].join('\n');

function event(
  partial: Partial<NormalizedEvent> & Pick<NormalizedEvent, 'kind' | 'ts'>,
): NormalizedEvent {
  return {
    event_id: `e-${partial.ts}-${partial.kind}-${partial.tool_use_id ?? ''}`,
    schema_version: 1,
    source: 'hook',
    session_id: SESSION,
    project_dir: 'C:\\Users\\voce\\loja',
    redact_version: '0',
    payload: {},
    ...partial,
  } as NormalizedEvent;
}

const events: NormalizedEvent[] = [
  event({
    kind: 'tool_start',
    ts: '2026-10-20T11:30:00.000Z',
    agent_id: 'lead-1',
    agent_type: 'lead-frontend',
    tool: 'Agent',
    tool_use_id: 'tu-spawn',
    target: 'frontend-ui',
    payload: { tool_input: { description: HOSTILE_DESCRIPTION, prompt: HOSTILE_PROMPT } },
  }),
  event({
    kind: 'agent_start',
    ts: '2026-10-20T11:30:01.000Z',
    agent_id: 'sub-1',
    agent_type: 'frontend-ui',
  }),
  event({
    kind: 'tool_start',
    ts: '2026-10-20T11:30:02.000Z',
    agent_id: 'sub-1',
    agent_type: 'frontend-ui',
    tool: 'Bash',
    tool_use_id: 'tu-bash',
    target: 'ls',
    payload: { tool_input: { command: 'echo \u202e oi\u001b[31m vermelho \u200b fim' } },
  }),
  event({
    kind: 'tool_end',
    ts: '2026-10-20T11:30:03.000Z',
    agent_id: 'sub-1',
    agent_type: 'frontend-ui',
    tool: 'Bash',
    tool_use_id: 'tu-bash',
    duration_ms: 1_200,
    payload: { tool_response: '<b onmouseover=alert(1)>negrito</b> token [REDACTED:github]' },
  }),
];

const mounted: Mounted[] = [];
beforeEach(() => {
  resetControlStore();
});
afterEach(() => {
  for (const item of mounted.splice(0)) item.api.fixture.dispose();
});

async function mountHostile() {
  const sub = makeAgent('frontend-ui', {
    agentId: 'sub-1',
    key: 'sub-1',
    agentType: 'frontend-ui',
  });
  const lead = makeAgent('lead-frontend', { agentId: 'lead-1', key: 'lead-1' });
  const controller = makeController({
    agents: [lead, { ...sub, parentKey: 'lead-1' }],
    selectedKey: 'sub-1',
    events,
  });
  const view = await mountWithFixtures(
    <AgentPanel
      sessionId={SESSION}
      controller={controller}
      mode="live"
      layout="side"
      onClose={() => undefined}
    />,
  );
  mounted.push(view);
  return screen.findByRole('complementary');
}

describe('AgentPanel: untrusted content', () => {
  it('shows a hostile description and briefing as inert text inside untrusted frames', async () => {
    const aside = await mountHostile();
    const description = await within(aside).findByText(HOSTILE_DESCRIPTION);
    expect(description.closest('figure')).toHaveAttribute('data-untrusted');
    const briefing = within(aside).getByRole('figure', {
      name: /^Briefing do .*conteúdo de fora do app$/,
    });
    expect(briefing.textContent).toContain('<script>alert(1)</script>');
    expect(briefing.textContent).toContain('<iframe src="https://evil.example"></iframe>');
    // Nothing the agent wrote became an element.
    for (const tag of ['img', 'script', 'iframe', 'object', 'embed', 'b']) {
      expect(aside.querySelector(tag)).toBeNull();
    }
    // The remote image became a text link, and the javascript: link is not a link.
    expect(within(briefing).getByText(/imagem: evil\.example/)).toBeInTheDocument();
    expect(aside.querySelector('a[href^="javascript:"]')).toBeNull();
    // The RLO control is a visible escape and the secret is a chip, not text.
    expect(briefing.textContent).toContain('⟨U+202E⟩');
    expect(
      within(briefing).getByRole('img', { name: 'segredo mascarado, tipo aws' }),
    ).toBeInTheDocument();
  });

  it('never builds a title, a button or an accessible name from what the agent wrote', async () => {
    const aside = await mountHostile();
    await within(aside).findByText(HOSTILE_DESCRIPTION);
    // Headings and buttons of the app itself; the Markdown inside an untrusted frame may have its own (lowered) headings.
    const outside = (el: HTMLElement) => el.closest('figure') === null;
    const names = [
      ...within(aside)
        .getAllByRole('heading')
        .filter(outside)
        .map((h) => h.textContent),
      ...within(aside)
        .getAllByRole('button')
        .filter(outside)
        .map((b) => b.textContent),
      ...within(aside)
        .getAllByRole('button')
        .filter(outside)
        .map((b) => b.getAttribute('aria-label')),
    ].join(' | ');
    expect(names).not.toMatch(/script|onerror|evil|hostil|negrito|construir a loja/i);
  });

  it('shows the command and the output of a tool call with visible escapes and a secret chip', async () => {
    const aside = await mountHostile();
    await userEvent.click(within(aside).getByRole('button', { name: /^Linha do tempo \(\d+/ }));
    const line = (await within(aside).findAllByRole('button', { expanded: false })).find((b) =>
      b.className.includes('text-left'),
    );
    if (line === undefined) throw new Error('no timeline line');
    await userEvent.click(line);
    const input = within(aside).getByRole('figure', {
      name: /^Entrada do Bash .*conteúdo de fora do app$/,
    });
    expect(input.textContent).toContain('⟨U+202E⟩');
    expect(input.textContent).toContain('⟨U+200B⟩');
    expect(input.textContent).not.toContain('\u001b');
    const output = within(aside).getByRole('figure', {
      name: /^Saída do Bash .*conteúdo de fora do app$/,
    });
    expect(output.textContent).toContain('<b onmouseover=alert(1)>negrito</b>');
    expect(
      within(output).getByRole('img', { name: 'segredo mascarado, tipo github' }),
    ).toBeInTheDocument();
    expect(aside.querySelector('b')).toBeNull();
  });

  it('has no serious or critical axe violations with the hostile content open', async () => {
    const aside = await mountHostile();
    await within(aside).findByText(HOSTILE_DESCRIPTION);
    await userEvent.click(within(aside).getByRole('button', { name: /^Linha do tempo \(\d+/ }));
    expect(await seriousViolations(aside)).toEqual([]);
  });

  it('the message field is empty on open and nothing quotes the agent into it (SR-111)', async () => {
    const aside = await mountHostile();
    await userEvent.click(within(aside).getByRole('button', { name: /^Mandar mensagem para / }));
    const field = await within(aside).findByRole('textbox');
    expect(field).toHaveValue('');
    expect(within(aside).getByLabelText(t('painel.message.label', { rotulo: 'UI' }))).toBe(field);
  });
});
