import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HOSTED_PERMISSION_MODES, problem } from '@escritorio/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MODE_ORDER } from '@/components/console/mode-meta';
import {
  first,
  mountWithFixtures,
  renderTree,
  type Mounted,
} from '@/components/confirm/test-support';
import { SessionConsole } from '@/components/console/session-console';
import { setViewportWidth } from '@/components/shell/test-support';
import type { FixtureApiOptions, FolderPick } from '@/lib/fixtures';
import type * as IpcModule from '@/lib/ipc';
import { t } from '@/lib/i18n';
import { seriousViolations } from '@/test/axe';

import { NewProjectScreen } from './new-project-screen';

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
// The health of the link with the app, set by each test (the real hook is owned by the data layer).
const link = vi.hoisted((): { value: 'connected' | 'reconnecting' | 'unavailable' } => ({
  value: 'connected',
}));
vi.mock('@/lib/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof IpcModule>()),
  useIpcLink: () => link.value,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace, back: nav.back }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/novo-projeto/',
}));

const mounted: Mounted[] = [];
beforeEach(() => {
  nav.push.mockClear();
  nav.replace.mockClear();
  nav.back.mockClear();
  link.value = 'connected';
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  setViewportWidth(1440);
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const item of mounted.splice(0)) item.api.fixture.dispose();
});

async function open(picks: readonly FolderPick[] = ['loja'], options: FixtureApiOptions = {}) {
  const view = await mountWithFixtures(<NewProjectScreen />, {
    ...options,
    scenario: { folderPicks: picks, ...options.scenario },
  });
  mounted.push(view);
  return view;
}

/** R29: the type of project is required; the tests of the rest of the form start from a site. */
async function chooseKind(name = t('novo.kind.site')) {
  const radio = screen.getByRole('radio', { name });
  if (radio.getAttribute('aria-checked') !== 'true') await userEvent.click(radio);
}

async function pick() {
  await chooseKind();
  await userEvent.click(screen.getByRole('button', { name: t('novo.folder.pick') }));
  return screen.findByText('C:\\Users\\voce\\projetos\\loja');
}

async function describeProject(text = 'Uma landing page para a loja') {
  const field = screen.getByRole('textbox', { name: t('novo.description') });
  await userEvent.click(field);
  await userEvent.paste(text);
  return field;
}

const start = () => screen.getByRole('button', { name: t('novo.start') });

describe('Novo projeto: the form and its states', { timeout: 30_000 }, () => {
  it('opens empty: no folder, login and Padrão chosen, "Começar" locked with its reason, no pre-flight', async () => {
    await open();
    expect(
      await screen.findByRole('heading', { level: 1, name: t('novo.title') }),
    ).toBeInTheDocument();
    expect(screen.getByText(t('novo.folder.none'))).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: t('novo.access.login') })).toBeChecked();
    expect(screen.getByRole('radio', { name: t('novo.mode.default') })).toBeChecked();
    expect(screen.getByRole('textbox', { name: t('novo.description') })).toHaveValue('');
    expect(start()).toHaveAttribute('aria-disabled', 'true');
    expect(start().getAttribute('aria-describedby')).toBeTruthy();
    expect(
      document.getElementById(start().getAttribute('aria-describedby') ?? ''),
    ).toHaveTextContent(t('novo.start.disabled'));
    expect(screen.queryByText(t('novo.preflight'))).toBeNull();
  });

  it('offers exactly the five modes of the contract and never the mode that skips permissions', async () => {
    await open();
    const group = await screen.findByRole('radiogroup', { name: t('novo.mode') });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(5);
    expect(radios.map((r) => r.getAttribute('value'))).toEqual([...MODE_ORDER]);
    expect([...HOSTED_PERMISSION_MODES].sort()).toEqual([...MODE_ORDER].sort());
    expect(document.body.innerHTML).not.toMatch(/bypass/i);
  });

  it('each option has its description tied by aria-describedby', async () => {
    await open();
    const radio = await screen.findByRole('radio', { name: t('novo.mode.plan') });
    expect(document.getElementById(radio.getAttribute('aria-describedby') ?? '')).toHaveTextContent(
      t('novo.mode.plan.help'),
    );
  });

  it('picks the folder with the native picker: shows the path in mono and announces it', async () => {
    await open();
    const path = await pick();
    expect(path).toHaveClass('font-mono');
    expect(screen.getByRole('button', { name: t('novo.folder.change') })).toBeInTheDocument();
    expect(await screen.findByText(/Pasta escolhida: .*loja\./)).toBeInTheDocument();
  });

  it('cancelling the picker changes nothing', async () => {
    await open(['cancel']);
    await userEvent.click(await screen.findByRole('button', { name: t('novo.folder.pick') }));
    expect(await screen.findByText(t('novo.folder.cancelled'))).toBeInTheDocument();
    expect(screen.getByText(t('novo.folder.none'))).toBeInTheDocument();
  });

  it('a forbidden folder shows the reasons in the folder section, without the technical detail', async () => {
    await open(['forbidden']);
    await userEvent.click(await screen.findByRole('button', { name: t('novo.folder.pick') }));
    expect(await screen.findByText(t('novo.folder.not-allowed'))).toBeInTheDocument();
    expect(screen.queryByText(/pasta do usuário, que não é aceita/)).toBeNull();
    expect(screen.getByText(t('novo.folder.none'))).toBeInTheDocument();
  });

  it('a folder on the first level of Desktop warns before anything is started', async () => {
    await open(['root']);
    await userEvent.click(await screen.findByRole('button', { name: t('novo.folder.pick') }));
    expect(await screen.findByText(t('novo.folder.warn.root'))).toBeInTheDocument();
  });

  it('a folder with project settings opens the pre-flight; the default is "Não carregar"', async () => {
    await open(['settings', 'loja']);
    await userEvent.click(await screen.findByRole('button', { name: t('novo.folder.pick') }));
    expect(await screen.findByText(t('novo.preflight.found'))).toBeInTheDocument();
    expect(screen.getByText(t('novo.preflight.why'))).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: t('novo.preflight.skip') })).toBeChecked();
    await userEvent.click(
      screen.getByRole('radio', { name: new RegExp(t('novo.preflight.load')) }),
    );
    expect(screen.getByRole('radio', { name: new RegExp(t('novo.preflight.load')) })).toBeChecked();
    expect(screen.getByText(t('novo.preflight.load.note'))).toBeInTheDocument();
    // Changing the folder clears the pre-flight and its choice.
    await userEvent.click(screen.getByRole('button', { name: t('novo.folder.change') }));
    await screen.findByText('C:\\Users\\voce\\projetos\\loja');
    expect(screen.queryByText(t('novo.preflight.why'))).toBeNull();
  });

  it('falls back to the generic notice when the folder cannot be inspected', async () => {
    const { api } = await open(['settings']);
    Object.assign(api, {
      inspectProjectFolder: vi.fn(() =>
        Promise.resolve({ ok: false, error: { code: 'INTERNAL_ERROR' } }),
      ),
    });
    await userEvent.click(await screen.findByRole('button', { name: t('novo.folder.pick') }));
    expect(await screen.findByText(t('novo.preflight.generic'))).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: t('novo.preflight.skip') })).toBeChecked();
  });

  it('the pre-flight lists what the folder has when the API can inspect it (contract v1.2)', async () => {
    const { api } = await open(['settings']);
    Object.assign(api, {
      inspectProjectFolder: vi.fn(() =>
        Promise.resolve({
          ok: true,
          data: {
            displayPath: 'C:\\Users\\voce\\projetos\\blog',
            files: [],
            settingsSha256: null,
            hooks: [
              {
                file: '.claude/settings.json',
                event: 'PreToolUse',
                matcher: 'Bash',
                command: 'node check.js <b>x</b>',
              },
            ],
            mcpServers: [{ file: '.mcp.json', name: 'github', type: 'stdio' }],
            allowRules: [{ file: '.claude/settings.json', rule: 'Bash(pnpm test:*)' }],
            envNames: [{ file: '.claude/settings.json', name: 'GITHUB_TOKEN' }],
            defaultModes: [],
            agents: ['revisor'],
            commands: [],
            skills: [],
            truncated: false,
          },
        }),
      ),
    });
    await userEvent.click(await screen.findByRole('button', { name: t('novo.folder.pick') }));
    expect(await screen.findByText(t('novo.preflight.hooks', { n: 1 }))).toBeInTheDocument();
    expect(screen.getByText(t('novo.preflight.mcp', { n: 1 }))).toBeInTheDocument();
    expect(screen.getByText('github (stdio)')).toBeInTheDocument();
    expect(screen.getByText('GITHUB_TOKEN')).toBeInTheDocument();
    // The hook command is a command block inside an untrusted frame; its text is inert.
    const command = screen.getByText('node check.js <b>x</b>');
    expect(command.closest('figure')).toHaveAttribute('data-untrusted');
    expect(document.querySelector('figure b')).toBeNull();
  });

  it('the permissive modes show their warning and say the Windows dialog will ask', async () => {
    await open();
    await userEvent.click(
      await screen.findByRole('radio', { name: new RegExp(t('novo.mode.acceptEdits')) }),
    );
    expect(await screen.findByText(t('novo.mode.permissive.warn'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: new RegExp(t('novo.mode.auto')) }));
    expect(await screen.findByText(t('novo.mode.auto.warn'))).toBeInTheDocument();
    expect(screen.queryByText(t('novo.mode.permissive.warn'))).toBeNull();
    expect(screen.getAllByText(t('novo.mode.native-note')).length).toBeGreaterThanOrEqual(2);
  });

  it('has no serious or critical axe violations with the pre-flight and a permissive warning open', async () => {
    const view = await open(['settings']);
    await userEvent.click(await screen.findByRole('button', { name: t('novo.folder.pick') }));
    await screen.findByText(t('novo.preflight.found'));
    await userEvent.click(screen.getByRole('radio', { name: new RegExp(t('novo.mode.auto')) }));
    await screen.findByText(t('novo.mode.auto.warn'));
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe('Novo projeto: access and the API key', { timeout: 30_000 }, () => {
  it('"Chave da API" without a key says so and opens the key sheet; saving keeps the choice and unlocks the form', async () => {
    const { api } = await open();
    await userEvent.click(await screen.findByRole('radio', { name: t('novo.access.key') }));
    expect(await screen.findByText(t('novo.access.key.missing'))).toBeInTheDocument();
    await pick();
    await describeProject();
    expect(start()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('button', { name: t('novo.access.key.configure') }));
    const sheet = await screen.findByRole('dialog', { name: t('config.access.title') });
    const field = within(sheet).getByLabelText(t('config.access.field'), { selector: 'input' });
    await userEvent.click(field);
    await userEvent.paste('sk-ant-test-chave-de-exemplo-1234567890');
    await userEvent.click(within(sheet).getByRole('button', { name: t('config.access.save') }));
    const native = await screen.findByRole('dialog', { name: t('confirm.c10.message') });
    await userEvent.click(within(native).getByRole('button', { name: t('confirm.c10.action') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('config.access.title') })).toBeNull();
    });
    expect(await screen.findByText(t('config.access.saved.title'))).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: t('novo.access.key') })).toBeChecked();
    expect(start()).not.toHaveAttribute('aria-disabled');
    const status = await api.getApiKeyStatus();
    expect(status.ok && status.data.configured).toBe(true);
  });

  it('an API key already saved shows it ready', async () => {
    await open(['loja'], { scenario: { apiKeyConfigured: true } });
    await userEvent.click(await screen.findByRole('radio', { name: t('novo.access.key') }));
    expect(await screen.findByText(t('config.access.saved.title'))).toBeInTheDocument();
  });
});

describe('Novo projeto: validation and sending', { timeout: 30_000 }, () => {
  it('validates the description inline: required after leaving the field, too long above 8,000', async () => {
    await open();
    const field = await screen.findByRole('textbox', { name: t('novo.description') });
    await userEvent.click(field);
    await userEvent.tab();
    expect(await screen.findByText(t('novo.description.required'))).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field.getAttribute('aria-describedby')).toBeTruthy();
    await userEvent.click(field);
    await userEvent.paste('a'.repeat(8_001));
    expect(await screen.findByText(t('novo.description.too-long'))).toBeInTheDocument();
    expect(screen.getByText(t('painel.message.counter', { n: 8_001 }))).toHaveAttribute(
      'data-over',
    );
  });

  it('trying to start with errors sends nothing and puts the focus on the first field with a problem', async () => {
    const { api } = await open();
    const create = vi.spyOn(api, 'createHostedSession');
    await userEvent.click(await screen.findByRole('button', { name: t('novo.start') }));
    expect(create).not.toHaveBeenCalled();
    // R29: the type of project is the first field.
    await waitFor(() => {
      expect(screen.getAllByRole('radio', { name: t('novo.kind.app') })[0]).toHaveFocus();
    });
    expect(screen.getByText(t('novo.kind.required'))).toBeInTheDocument();
    await chooseKind();
    await userEvent.click(start());
    await waitFor(() => {
      expect(screen.getByRole('button', { name: t('novo.folder.pick') })).toHaveFocus();
    });
    await pick();
    await userEvent.click(start());
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: t('novo.description') })).toHaveFocus();
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('R29: a video needs the format and the starting point, and both go to createHostedSession', async () => {
    const { api } = await open();
    const create = vi.spyOn(api, 'createHostedSession');
    await chooseKind(t('novo.kind.video'));
    await userEvent.click(screen.getByRole('button', { name: t('novo.folder.pick') }));
    await screen.findAllByText(/voce.projetos.loja/);
    await describeProject('Criativo do app de agenda');
    await userEvent.click(start());
    expect(await screen.findByText(t('novo.video.required'))).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('radio', { name: t('novo.video.format.reels') }));
    await userEvent.click(screen.getByRole('radio', { name: t('novo.video.source.prompt') }));
    await userEvent.click(start());
    await waitFor(() => {
      expect(create).toHaveBeenCalledTimes(1);
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        projectKind: 'video',
        videoFormat: 'reels',
        videoSource: 'prompt',
      }),
    );
  });

  it('starts once: a double click calls createHostedSession one time and locks the fields', async () => {
    const { api } = await open();
    const create = vi.spyOn(api, 'createHostedSession');
    await pick();
    await describeProject();
    const button = start();
    await userEvent.dblClick(button);
    await waitFor(() => {
      expect(nav.push).toHaveBeenCalledTimes(1);
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        access: 'claude-login',
        permissionMode: 'default',
        description: 'Uma landing page para a loja',
        loadProjectSettings: false,
      }),
    );
  });

  it('a permissive mode asks the Windows dialog (C2); Cancelar says nothing was started and keeps the form', async () => {
    const { api } = await open();
    const create = vi.spyOn(api, 'createHostedSession');
    await pick();
    await describeProject();
    await userEvent.click(
      screen.getByRole('radio', { name: new RegExp(t('novo.mode.acceptEdits')) }),
    );
    await userEvent.click(start());
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(t('confirm.c2.message', { modo: 'Aceitar edições' })),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', {
        name: t('confirm.c2.action', { modo: 'Aceitar edições' }),
      }),
    ).toBeInTheDocument();
    expect(dialog.textContent).toContain('C:\\Users\\voce\\projetos\\loja');
    // The page behind the dialog is hidden from assistive technology while it is open; the button still says what happens.
    expect(screen.getByText(t('novo.start.confirming'))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.cancel') }));
    expect(await screen.findByText(t('novo.start.cancelled'))).toBeInTheDocument();
    expect(nav.push).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: t('novo.description') })).toHaveValue(
      'Uma landing page para a loja',
    );
    expect(
      screen.getByRole('radio', { name: new RegExp(t('novo.mode.acceptEdits')) }),
    ).toBeChecked();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('loading the project settings asks one dialog for the mode and the settings (C2 + C4)', async () => {
    await open(['settings']);
    await chooseKind();
    await userEvent.click(await screen.findByRole('button', { name: t('novo.folder.pick') }));
    await screen.findByText(t('novo.preflight.found'));
    await describeProject();
    await userEvent.click(screen.getByRole('radio', { name: new RegExp(t('novo.mode.auto')) }));
    await userEvent.click(
      screen.getByRole('radio', { name: new RegExp(t('novo.preflight.load')) }),
    );
    await userEvent.click(start());
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(t('confirm.c2c4.message', { modo: 'Automático' })),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: t('confirm.c2c4.action') }),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.cancel') }));
    await screen.findByText(t('novo.start.cancelled'));
  });

  it.each([
    ['FOLDER_NOT_ALLOWED', 'novo.folder.not-allowed'],
    ['NOT_FOUND', 'novo.folder.expired'],
  ] as const)('%s from the server shows on the folder section', async (code, text) => {
    const { api } = await open();
    vi.spyOn(api, 'createHostedSession').mockResolvedValueOnce({ ok: false, error: problem(code) });
    await pick();
    await describeProject();
    await userEvent.click(start());
    expect(await screen.findByText(t(text))).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Escolher pasta|Trocar pasta/ })).toHaveFocus();
    });
  });

  it('VALIDATION_FAILED for the description shows on the description field', async () => {
    const { api } = await open();
    vi.spyOn(api, 'createHostedSession').mockResolvedValueOnce({
      ok: false,
      error: problem('VALIDATION_FAILED', {
        errors: [{ path: 'description', code: 'TOO_SMALL', message: 'x' }],
      }),
    });
    await pick();
    await describeProject();
    await userEvent.click(start());
    expect(await screen.findByText(t('errors.validation-failed'))).toBeInTheDocument();
  });

  it('API_KEY_NOT_CONFIGURED from the server shows on the access section', async () => {
    const { api } = await open(['loja'], { scenario: { apiKeyConfigured: true } });
    vi.spyOn(api, 'createHostedSession').mockResolvedValueOnce({
      ok: false,
      error: problem('API_KEY_NOT_CONFIGURED'),
    });
    await userEvent.click(await screen.findByRole('radio', { name: t('novo.access.key') }));
    await pick();
    await describeProject();
    await userEvent.click(start());
    expect((await screen.findAllByText(t('novo.access.key.missing'))).length).toBeGreaterThan(0);
  });

  it('OPERATION_IN_PROGRESS says a project is already starting', async () => {
    const { api } = await open();
    vi.spyOn(api, 'createHostedSession').mockResolvedValueOnce({
      ok: false,
      error: problem('OPERATION_IN_PROGRESS'),
    });
    await pick();
    await describeProject();
    await userEvent.click(start());
    expect(await screen.findByText(t('novo.start.in-progress'))).toBeInTheDocument();
  });

  it('another error shows as a toast with its title and next step', async () => {
    const { api } = await open();
    vi.spyOn(api, 'createHostedSession').mockResolvedValueOnce({
      ok: false,
      error: problem('HOST_UNAVAILABLE'),
    });
    await pick();
    await describeProject();
    await userEvent.click(start());
    expect(await screen.findByText(t('errors.host-unavailable'))).toBeInTheDocument();
  });
});

describe('Novo projeto: leaving', { timeout: 30_000 }, () => {
  it('without a description it goes back at once', async () => {
    await open();
    await userEvent.click(await screen.findByRole('button', { name: t('novo.cancel') }));
    expect(nav.back).toHaveBeenCalledTimes(1);
  });

  it('with a description it asks first: "Continuar aqui" stays, "Sair" leaves', async () => {
    await open();
    await describeProject();
    await userEvent.click(screen.getByRole('button', { name: t('novo.cancel') }));
    expect(nav.back).not.toHaveBeenCalled();
    expect(screen.getByText(t('confirm.in-app.leave-new'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('confirm.in-app.stay') }));
    expect(screen.getByRole('textbox', { name: t('novo.description') })).toHaveValue(
      'Uma landing page para a loja',
    );
    await userEvent.click(screen.getByRole('button', { name: t('novo.cancel') }));
    await userEvent.click(screen.getByRole('button', { name: t('confirm.in-app.leave') }));
    expect(nav.back).toHaveBeenCalledTimes(1);
  });
});

describe('Novo projeto -> Console (adapter de fixtures real)', { timeout: 60_000 }, () => {
  it('creates the session, goes to /sessao/?id=&aba=console and the console shows the mode and the first question', async () => {
    const { api } = await open();
    await pick();
    await describeProject('Quero uma landing para a loja, com catálogo e formulário de contato.');
    await userEvent.click(start());
    await waitFor(() => {
      expect(nav.push).toHaveBeenCalledTimes(1);
    });
    const href = String(nav.push.mock.calls[0]?.[0]);
    const url = new URL(href, 'http://app.local');
    expect(url.pathname).toBe('/sessao/');
    expect(url.searchParams.get('aba')).toBe('console');
    const id = url.searchParams.get('id') ?? '';
    expect(id).not.toBe('');
    // What the form chose is what the console says (SR-114): it is read from the main, not remembered by the window.
    const info = await api.getHostedSessionInfo({ sessionId: id });
    expect(info.ok && info.data).toMatchObject({
      permissionMode: 'default',
      access: 'claude-login',
      projectSettingsLoaded: false,
    });
    mounted.pop()?.unmount();
    renderTree(api, <SessionConsole sessionId={id} />);
    expect(await screen.findByText(/^Modo: Padrão/)).toBeInTheDocument();
    expect(
      await screen.findByRole('article', { name: t('console.question.title') }, { timeout: 8_000 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Quero uma landing para a loja, com catálogo/)).toBeInTheDocument();
  });
});

describe(
  'Novo projeto: the session id that arrives later (contract v1.2)',
  { timeout: 60_000 },
  () => {
    it('createHostedSession with sessionId null waits for onSessionsChanged and opens the console of THAT session', async () => {
      const { api } = await open(['loja'], { scenario: { hostedSessionIdLag: 400 } });
      const original = api.createHostedSession.bind(api);
      let answered: { hostedSessionId: string; sessionId: string | null } | null = null;
      vi.spyOn(api, 'createHostedSession').mockImplementation(async (input) => {
        const result = await original(input);
        if (result.ok && result.data.outcome === 'created') {
          answered = {
            hostedSessionId: result.data.hostedSessionId,
            sessionId: result.data.sessionId,
          };
        }
        return result;
      });
      await pick();
      await describeProject();
      await userEvent.click(start());
      // Nothing is opened before the session exists, and the button says it is starting.
      expect(nav.push).not.toHaveBeenCalled();
      expect((await screen.findAllByText(t('novo.start.starting'))).length).toBeGreaterThan(0);
      await waitFor(
        () => {
          expect(nav.push).toHaveBeenCalledTimes(1);
        },
        { timeout: 10_000 },
      );
      // The main answered without the session id; the screen found it by the hosted session it belongs to.
      expect(answered).toMatchObject({ sessionId: null });
      const url = new URL(String(nav.push.mock.calls[0]?.[0]), 'http://app.local');
      expect(url.pathname).toBe('/sessao/');
      expect(url.searchParams.get('aba')).toBe('console');
      const id = url.searchParams.get('id') ?? '';
      expect(id).not.toBe('');
      const info = await api.getHostedSessionInfo({ sessionId: id });
      expect(info.ok && info.data.hostedSessionId).toBe(
        (answered as { hostedSessionId: string } | null)?.hostedSessionId,
      );
    });

    it('SESSION_LIMIT_REACHED: a toast with the title and the next step, the form stays as it was', async () => {
      const { api } = await open();
      vi.spyOn(api, 'createHostedSession').mockResolvedValueOnce({
        ok: false,
        error: problem('SESSION_LIMIT_REACHED'),
      });
      await pick();
      await describeProject();
      await userEvent.click(start());
      expect(await screen.findByText(problem('SESSION_LIMIT_REACHED').title)).toBeInTheDocument();
      expect(await screen.findByText(t('errors.session-limit-reached'))).toBeInTheDocument();
      expect(nav.push).not.toHaveBeenCalled();
      expect(screen.getByRole('textbox', { name: t('novo.description') })).toHaveValue(
        'Uma landing page para a loja',
      );
      // The form is usable again: a second try is possible.
      await waitFor(() => {
        expect(start()).not.toHaveAttribute('aria-disabled');
      });
    });

    it('an expired folder token found while inspecting asks for the folder again', async () => {
      const { api } = await open(['settings']);
      vi.spyOn(api, 'inspectProjectFolder').mockResolvedValueOnce({
        ok: false,
        error: problem('NOT_FOUND'),
      });
      await userEvent.click(await screen.findByRole('button', { name: t('novo.folder.pick') }));
      expect(await screen.findByText(t('novo.folder.expired'))).toBeInTheDocument();
      expect(screen.getByText(t('novo.folder.none'))).toBeInTheDocument();
    });

    it('a pre-flight list cut by the main says so', async () => {
      const { api } = await open(['settings']);
      vi.spyOn(api, 'inspectProjectFolder').mockResolvedValueOnce({
        ok: true,
        data: {
          displayPath: 'C:\\Users\\voce\\projetos\\blog',
          files: [],
          settingsSha256: null,
          hooks: [],
          mcpServers: [{ file: '.mcp.json', name: 'docs', type: 'stdio' }],
          allowRules: [],
          envNames: [],
          defaultModes: [],
          agents: [],
          commands: [],
          skills: [],
          truncated: true,
        },
      });
      await userEvent.click(await screen.findByRole('button', { name: t('novo.folder.pick') }));
      expect(await screen.findByText(t('novo.preflight.truncated'))).toBeInTheDocument();
    });
  },
);

describe('Novo projeto: without contact with the app (read-only)', { timeout: 30_000 }, () => {
  it.each([
    ['reconnecting', 'ipc.readonly.reconnecting'],
    ['unavailable', 'ipc.readonly.unavailable'],
  ] as const)('%s: the picker and "Começar" are disabled and say why', async (state, text) => {
    link.value = state;
    const { api } = await open();
    const pickFolder = vi.spyOn(api, 'pickProjectFolder');
    const create = vi.spyOn(api, 'createHostedSession');
    const reason = first(await screen.findAllByText(t(text)));
    const picker = screen.getByRole('button', { name: t('novo.folder.pick') });
    expect(picker).toHaveAttribute('aria-disabled', 'true');
    expect(picker.getAttribute('aria-describedby')).toContain(reason.id);
    await userEvent.click(picker);
    expect(pickFolder).not.toHaveBeenCalled();
    expect(start()).toHaveAttribute('aria-disabled', 'true');
    expect(
      document.getElementById(start().getAttribute('aria-describedby') ?? ''),
    ).toHaveTextContent(t(text));
    await userEvent.click(start());
    expect(create).not.toHaveBeenCalled();
  });

  it('it has no serious or critical axe violations', async () => {
    link.value = 'reconnecting';
    const view = await open();
    await screen.findAllByText(t('ipc.readonly.reconnecting'));
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});
