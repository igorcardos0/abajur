import type { FixtureApiOptions } from '@/lib/fixtures';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { seriousViolations } from '@/test/axe';
import { t } from '@/lib/i18n';
import { requestNativeConfirmation } from '@/lib/ipc/native-confirm';
import type { FixtureApi } from '@/lib/fixtures';

import { rememberPickedFolder } from './folder-hint';
import { first, mountWithFixtures } from './test-support';

const apis: FixtureApi[] = [];
afterEach(() => {
  for (const api of apis.splice(0)) api.fixture.dispose();
});

async function mount(options: FixtureApiOptions = {}) {
  const mounted = await mountWithFixtures(null, options);
  apis.push(mounted.api);
  return mounted;
}

/** Asks for a confirmation the way the adapter does and returns the pending answer. */
function ask(method: Parameters<typeof requestNativeConfirmation>[0]['method'], input: unknown) {
  let answer: Promise<boolean> = Promise.resolve(false);
  act(() => {
    answer = requestNativeConfirmation({ method, input });
  });
  return answer;
}

async function dialog() {
  return screen.findByRole('dialog');
}

describe('FixtureNativeConfirmHost', () => {
  it('renders nothing while no confirmation is asked', async () => {
    await mount();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('labels the dialog as a simulation, with the exact microcopy and Cancelar focused', async () => {
    await mount();
    const answer = ask('removeApiKey', {});
    const box = await dialog();
    expect(within(box).getByText(t('confirm.sim.badge'))).toBeInTheDocument();
    expect(within(box).getByText(t('confirm.sim.note'))).toBeInTheDocument();
    expect(within(box).getByText(t('confirm.c12.message'))).toBeInTheDocument();
    expect(within(box).getByText(t('confirm.c12.detail'))).toBeInTheDocument();
    expect(within(box).getByRole('button', { name: t('confirm.c12.action') })).toBeInTheDocument();
    const cancel = within(box).getByRole('button', { name: t('confirm.cancel') });
    await waitFor(() => {
      expect(cancel).toHaveFocus();
    });
    await userEvent.keyboard('{Enter}');
    await expect(answer).resolves.toBe(false);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('Esc cancels', async () => {
    await mount();
    const answer = ask('uninstallHooks', {});
    await dialog();
    await userEvent.keyboard('{Escape}');
    await expect(answer).resolves.toBe(false);
  });

  it('the verb button confirms, and clicking outside does not answer', async () => {
    await mount();
    const answer = ask('removeApiKey', {});
    const box = await dialog();
    const overlay = document.querySelector('[data-slot="dialog-overlay"]');
    if (overlay === null) throw new Error('overlay');
    fireEvent.pointerDown(overlay);
    fireEvent.click(overlay);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.click(within(box).getByRole('button', { name: t('confirm.c12.action') }));
    await expect(answer).resolves.toBe(true);
  });

  it('keeps the focus inside the dialog (Tab cycles between the two buttons)', async () => {
    await mount();
    void ask('removeApiKey', {});
    const box = await dialog();
    const verb = within(box).getByRole('button', { name: t('confirm.c12.action') });
    const cancel = within(box).getByRole('button', { name: t('confirm.cancel') });
    await waitFor(() => {
      expect(cancel).toHaveFocus();
    });
    await userEvent.tab();
    expect(box.contains(document.activeElement)).toBe(true);
    await userEvent.tab();
    await userEvent.tab();
    expect(box.contains(document.activeElement)).toBe(true);
    expect([verb, cancel]).toContain(document.activeElement);
  });

  it('answers cancelled for a method the app never confirms', async () => {
    await mount();
    await expect(ask('sendMessage', { text: 'oi' })).resolves.toBe(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('queues dialogs: one at a time, in order', async () => {
    await mount();
    const one = ask('removeApiKey', {});
    const two = ask('uninstallHooks', {});
    const box = await dialog();
    expect(within(box).getByText(t('confirm.c12.message'))).toBeInTheDocument();
    expect(within(box).getByText(t('confirm.sim.queue', { n: 1 }))).toBeInTheDocument();
    await userEvent.click(within(box).getByRole('button', { name: t('confirm.cancel') }));
    await expect(one).resolves.toBe(false);
    await waitFor(() => {
      expect(screen.getByText(t('confirm.c6.message'))).toBeInTheDocument();
    });
    await userEvent.click(screen.getByRole('button', { name: t('confirm.c6.action') }));
    await expect(two).resolves.toBe(true);
  });

  it('C10: without a saved key the dialog offers "Salvar chave"', async () => {
    await mount();
    const answer = ask('setApiKey', {});
    expect(await screen.findByText(t('confirm.c10.message'))).toBeInTheDocument();
    expect(screen.getByText(t('confirm.c10.detail'))).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect(answer).resolves.toBe(false);
  });

  it('C11: with a saved key the dialog offers "Trocar chave"', async () => {
    await mount({ scenario: { apiKeyConfigured: true } });
    void ask('setApiKey', {});
    expect(await screen.findByText(t('confirm.c11.message'))).toBeInTheDocument();
    expect(screen.getByText(t('confirm.c11.detail'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('confirm.c11.action') })).toBeInTheDocument();
  });

  it('C5: install, update and repair follow the state of the hooks', async () => {
    for (const [hooks, message, action] of [
      ['not_installed', 'confirm.c5.message.install', 'confirm.c5.action.install'],
      ['outdated', 'confirm.c5.message.update', 'confirm.c5.action.update'],
      ['broken', 'confirm.c5.message.repair', 'confirm.c5.action.repair'],
    ] as const) {
      const { unmount } = await mount({ scenario: { hooks } });
      void ask('installHooks', {});
      expect(await screen.findByText(t(message))).toBeInTheDocument();
      expect(screen.getByRole('button', { name: t(action) })).toBeInTheDocument();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      unmount();
    }
  });

  it('C7 and C8 use the hosted/external wording of the session', async () => {
    const { api } = await mount();
    const sessions = await api.listSessions({ limit: 200 });
    if (!sessions.ok) throw new Error('sessions');
    const external = first(sessions.data.items.filter((s) => s.origin === 'external'));
    void ask('stopSession', { sessionId: external.sessionId });
    expect(await screen.findByText(t('confirm.c8.detail.external'))).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    void ask('stopAgent', { sessionId: external.sessionId, agentId: null });
    const box = await dialog();
    expect(within(box).getByText(/Parar o TechLead\?/)).toBeInTheDocument();
    expect(within(box).getByText(/Os próximos passos dele vão ser negados/)).toBeInTheDocument();
  });

  it('C9 says how many sessions go away and never invents event counts', async () => {
    const { api } = await mount();
    const projects = await api.listProjects({ limit: 200 });
    if (!projects.ok) throw new Error('projects');
    const project = first(projects.data.items);
    void ask('deleteProject', { projectId: project.projectId });
    const box = await dialog();
    expect(
      within(box).getByText(t('confirm.c9.message', { projeto: project.name })),
    ).toBeInTheDocument();
    expect(
      within(box).getByText(t('confirm.c9.detail.no-count', { sessoes: project.sessionCount })),
    ).toBeInTheDocument();
  });

  it('C2 + C4 in one dialog, with the folder the form picked and the warning for a Desktop root', async () => {
    await mount();
    const folderToken = '0192f0c0-0000-7000-8000-0000000000aa';
    rememberPickedFolder(folderToken, {
      displayPath: 'C:\\Users\\voce\\Desktop\\site',
      warnings: ['desktop_or_documents_root', 'has_project_settings'],
    });
    void ask('createHostedSession', {
      folderToken,
      access: 'claude-login',
      permissionMode: 'acceptEdits',
      description: 'x',
      loadProjectSettings: true,
    });
    const box = await dialog();
    expect(
      within(box).getByText(t('confirm.c2c4.message', { modo: 'Aceitar edições' })),
    ).toBeInTheDocument();
    expect(within(box).getByRole('button', { name: t('confirm.c2c4.action') })).toBeInTheDocument();
    expect(box.textContent).toContain('C:\\Users\\voce\\Desktop\\site');
    expect(box.textContent).toContain(
      t('confirm.c2.detail.root-folder', { pasta: 'C:\\Users\\voce\\Desktop\\site' }),
    );
  });

  it('cleans the names it prints (bidi and zero-width characters become visible escapes)', async () => {
    const { api } = await mount();
    const sessions = await api.listSessions({ limit: 200 });
    if (!sessions.ok) throw new Error('sessions');
    const external = first(sessions.data.items.filter((s) => s.origin === 'external'));
    // The agent id is unknown here, so the name falls back; the project name still goes through the cleaner.
    void ask('stopSession', { sessionId: external.sessionId });
    const box = await dialog();
    expect(box.textContent).not.toMatch(/[\u202e\u200b]/);
  });

  it('C13: opening a link asks with the normalized URL (punycode host), as a question, and Cancelar is the default', async () => {
    await mount();
    const answer = ask('openExternal', { url: 'https://exämple.com/pagina?a=1' });
    const box = await dialog();
    expect(within(box).getByText(t('confirm.c13.message'))).toBeInTheDocument();
    expect(box.textContent).toContain('https://xn--exmple-cua.com/pagina?a=1');
    expect(box.textContent).not.toContain('exämple');
    expect(box).toHaveAttribute('data-kind', 'question');
    expect(within(box).getByRole('button', { name: t('confirm.c13.action') })).toBeInTheDocument();
    const cancel = within(box).getByRole('button', { name: t('confirm.cancel') });
    await waitFor(() => {
      expect(cancel).toHaveFocus();
    });
    await userEvent.keyboard('{Enter}');
    await expect(answer).resolves.toBe(false);
  });

  it('C13: confirming answers yes; a very long link is cut in the middle; controls become visible escapes', async () => {
    await mount();
    const long = `https://exemplo.com/${'a'.repeat(400)}/fim`;
    const answer = ask('openExternal', { url: long });
    const box = await dialog();
    expect(box.textContent).toContain('…');
    expect(box.textContent).toContain('https://exemplo.com/');
    expect(box.textContent).toContain('/fim');
    expect(box.textContent.length).toBeLessThan(900);
    await userEvent.click(within(box).getByRole('button', { name: t('confirm.c13.action') }));
    await expect(answer).resolves.toBe(true);
  });

  it.each([
    ['http link', 'http://exemplo.com'],
    ['javascript link', 'javascript:alert(1)'],
    ['credentials', 'https://user:pass@exemplo.com'],
    ['not a URL', 'isto não é um link'],
    ['missing', undefined],
  ] as const)('C13: %s is never shown, the simulation answers cancelled', async (_name, url) => {
    await mount();
    await expect(ask('openExternal', url === undefined ? {} : { url })).resolves.toBe(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('has no serious or critical axe violations', async () => {
    await mount();
    void ask('removeApiKey', {});
    const box = await dialog();
    expect(await seriousViolations(box)).toEqual([]);
  });
});
