import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { problem } from '@escritorio/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetApiKeyChange } from '@/components/console/api-key-change';
import { mountWithFixtures, type Mounted } from '@/components/confirm/test-support';
import { setViewportWidth } from '@/components/shell/test-support';
import type { FixtureApiOptions } from '@/lib/fixtures';
import { t } from '@/lib/i18n';
import { resetPrefsForTests } from '@/lib/prefs';
import { seriousViolations } from '@/test/axe';

import { SettingsScreen } from './settings-screen';

const nav = vi.hoisted(() => ({ search: '', push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace, back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
  usePathname: () => '/configuracoes/',
}));

const mounted: Mounted[] = [];
beforeEach(() => {
  nav.search = '';
  nav.push.mockClear();
  nav.replace.mockClear();
  resetPrefsForTests();
  resetApiKeyChange();
  setViewportWidth(1440);
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const item of mounted.splice(0)) item.api.fixture.dispose();
});

async function open(section: string, options: FixtureApiOptions = {}) {
  nav.search = section === '' ? '' : `secao=${section}`;
  const view = await mountWithFixtures(<SettingsScreen />, options);
  mounted.push(view);
  return view;
}

describe('Configurações: sections', { timeout: 30_000 }, () => {
  it('opens on Hooks by default and falls back to it for an unknown section', async () => {
    await open('');
    expect(
      await screen.findByRole('heading', { level: 1, name: t('config.title') }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { level: 2, name: t('config.section.hooks') }),
    ).toBeInTheDocument();
    mounted.pop()?.unmount();
    await open('nao-existe');
    expect(
      await screen.findByRole('heading', { level: 2, name: t('config.section.hooks') }),
    ).toBeInTheDocument();
  });

  it('lists the sections in a nav with the current one marked; each link keeps the URL contract', async () => {
    await open('sons');
    const navigation = await screen.findByRole('navigation', { name: t('config.nav.label') });
    const current = within(navigation).getByRole('link', { name: t('config.section.sound') });
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(
      within(navigation).getByRole('link', { name: t('config.section.access') }),
    ).toHaveAttribute('href', expect.stringContaining('secao=acesso'));
    expect(
      await screen.findByRole('heading', { level: 2, name: t('config.section.sound') }),
    ).toBeInTheDocument();
  });

  it('compact width turns the sections into tabs', async () => {
    setViewportWidth(1100);
    await open('acesso');
    const tabs = await screen.findByRole('tablist', { name: t('config.nav.label') });
    expect(
      within(tabs).getByRole('tab', { name: t('config.section.access'), selected: true }),
    ).toBeInTheDocument();
    await userEvent.click(within(tabs).getByRole('tab', { name: t('config.section.sound') }));
    expect(nav.replace).toHaveBeenCalledWith(expect.stringContaining('secao=sons'));
  });
});

describe('Hooks', { timeout: 30_000 }, () => {
  it.each([
    [
      'installed',
      'config.hooks.state.installed',
      'config.hooks.installed.body',
      'config.hooks.uninstall',
      null,
    ],
    [
      'outdated',
      'config.hooks.state.outdated',
      'config.hooks.outdated.body',
      'config.hooks.update',
      'config.hooks.uninstall',
    ],
    [
      'not_installed',
      'config.hooks.state.missing',
      'config.hooks.missing.body',
      'config.hooks.install',
      null,
    ],
    [
      'broken',
      'config.hooks.state.broken',
      'config.hooks.broken.body',
      'config.hooks.repair',
      'config.hooks.uninstall',
    ],
  ] as const)('%s: chip, text and the right actions', async (hooks, chip, body, primary, other) => {
    await open('hooks', { scenario: { hooks } });
    expect(await screen.findByText(t(chip))).toBeInTheDocument();
    expect(screen.getByText(t(body))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t(primary) })).toBeInTheDocument();
    if (other !== null) expect(screen.getByRole('button', { name: t(other) })).toBeInTheDocument();
    // The status is read before the actions.
    const status = screen.getByRole('status', { name: t('config.hooks.status.label') });
    const action = screen.getByRole('button', { name: t(primary) });
    expect(status.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a broken install lists every problem with what to do', async () => {
    await open('hooks', { scenario: { hooks: 'broken' } });
    expect(
      await screen.findByText(t('config.hooks.issue.executable_hash_mismatch')),
    ).toBeInTheDocument();
    expect(screen.getByText(t('config.hooks.issue.disable_all_hooks'))).toBeInTheDocument();
  });

  it('always shows what the hooks do and the notice about the raw transcripts of Claude Code', async () => {
    await open('hooks');
    expect(await screen.findByText(t('config.hooks.what.observe'))).toBeInTheDocument();
    expect(screen.getByText(t('config.hooks.what.backup'))).toBeInTheDocument();
    expect(screen.getByText(t('config.hooks.raw-transcripts.title'))).toBeInTheDocument();
    expect(screen.getByText(t('config.hooks.raw-transcripts.body'))).toBeInTheDocument();
  });

  it('shows the version, or says it is unavailable, and "Verificar agora" stamps the time', async () => {
    await open('hooks', { scenario: { hooks: 'not_installed' } });
    expect(await screen.findByText(t('config.hooks.version.unavailable'))).toBeInTheDocument();
    mounted.pop()?.unmount();
    await open('hooks');
    expect(await screen.findByText(/Versão 1\.0\.0/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('config.hooks.check') }));
    expect(await screen.findByText(/verificado hoje, \d{2}:\d{2}/)).toBeInTheDocument();
  });

  it('installs through the Windows dialog (C5) and reports the backup', async () => {
    const { api } = await open('hooks', { scenario: { hooks: 'not_installed' } });
    await userEvent.click(await screen.findByRole('button', { name: t('config.hooks.install') }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(t('confirm.c5.message.install'))).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole('button', { name: t('confirm.c5.action.install') }),
    );
    expect(await screen.findByText(t('config.hooks.done.no-backup'))).toBeInTheDocument();
    expect(await screen.findByText(t('config.hooks.state.installed'))).toBeInTheDocument();
    const status = await api.getHooksStatus();
    expect(status.ok && status.data.state).toBe('installed');
    // The focus went to the button that took the place of the one clicked.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: t('config.hooks.uninstall') })).toHaveFocus();
    });
  });

  it('Cancelar in the Windows dialog changes nothing', async () => {
    const { api } = await open('hooks', { scenario: { hooks: 'outdated' } });
    const update = await screen.findByRole('button', { name: t('config.hooks.update') });
    await userEvent.click(update);
    const dialog = await screen.findByRole('dialog');
    expect(update).toHaveTextContent(t('config.hooks.confirming'));
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.cancel') }));
    expect(await screen.findByText(t('config.hooks.cancelled'))).toBeInTheDocument();
    const status = await api.getHooksStatus();
    expect(status.ok && status.data.state).toBe('outdated');
    expect(screen.getByRole('button', { name: t('config.hooks.update') })).toBeInTheDocument();
  });

  it('uninstalls through the Windows dialog (C6) and warns about active external sessions first', async () => {
    await open('hooks');
    expect(await screen.findByText(t('config.hooks.uninstall.active'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('config.hooks.uninstall') }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(t('confirm.c6.message'))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.c6.action') }));
    expect(await screen.findByText(t('config.hooks.done.uninstalled'))).toBeInTheDocument();
    expect(await screen.findByText(t('config.hooks.state.missing'))).toBeInTheDocument();
  });

  it('OPERATION_IN_PROGRESS says an operation is already running', async () => {
    const { api } = await open('hooks', { scenario: { hooks: 'not_installed' } });
    vi.spyOn(api, 'installHooks').mockResolvedValueOnce({
      ok: false,
      error: problem('OPERATION_IN_PROGRESS'),
    });
    await userEvent.click(await screen.findByRole('button', { name: t('config.hooks.install') }));
    expect(await screen.findByText(t('config.hooks.in-progress'))).toBeInTheDocument();
  });

  it('HOOKS_BINARIES_MISSING says the hook programs are missing and what to do, before any dialog, without the technical detail', async () => {
    const { api } = await open('hooks', { scenario: { hooks: 'not_installed' } });
    vi.spyOn(api, 'installHooks').mockResolvedValueOnce({
      ok: false,
      error: problem('HOOKS_BINARIES_MISSING', {
        detail: 'Na raiz do repositório rode: pnpm --filter @escritorio/hooks build:native; C:/repo/x.exe',
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: t('config.hooks.install') }));
    expect(await screen.findByText('Programas dos hooks não encontrados')).toBeInTheDocument();
    expect(await screen.findByText(t('errors.hooks-binaries-missing'))).toBeInTheDocument();
    // The native dialog never opened and the technical detail of the main is not on screen.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(/build:native/)).not.toBeInTheDocument();
    expect(screen.queryByText(/repo\/x\.exe/)).not.toBeInTheDocument();
  });

  it('a failure to read shows the strip with "Tentar de novo"', async () => {
    await open('hooks', {
      scenario: { failMethod: { getHooksStatus: { code: 'HOST_UNAVAILABLE', times: 1 } } },
    });
    expect(await screen.findByText(t('config.error.read'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('config.error.retry') }));
    expect(await screen.findByText(t('config.hooks.state.installed'))).toBeInTheDocument();
  });

  it('has no serious or critical axe violations', async () => {
    const view = await open('hooks', { scenario: { hooks: 'broken' } });
    await screen.findByText(t('config.hooks.state.broken'));
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe('Acesso: the API key', { timeout: 30_000 }, () => {
  const KEY = 'sk-ant-test-chave-de-exemplo-1234567890';
  const INPUT = { selector: 'input' };

  it('without a key: the field is open, empty and private, with the note about the login', async () => {
    await open('acesso');
    expect(await screen.findByText(t('config.access.none'))).toBeInTheDocument();
    expect(screen.getByText(t('config.access.login-note'))).toBeInTheDocument();
    const field = screen.getByLabelText(t('config.access.field'), INPUT);
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveAttribute('autocomplete', 'off');
    expect(field).toHaveAttribute('spellcheck', 'false');
    expect(field).toHaveValue('');
    const toggle = screen.getByRole('button', { name: t('config.access.field.show') });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(toggle);
    expect(field).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: t('config.access.field.hide') })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('validates the length and the spaces inline, tied to the field', async () => {
    await open('acesso');
    const field = await screen.findByLabelText(t('config.access.field'), INPUT);
    await userEvent.type(field, 'curta');
    await userEvent.tab();
    expect(await screen.findByText(t('config.access.invalid.length'))).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field.getAttribute('aria-describedby')).toContain(
      screen.getByText(t('config.access.invalid.length')).id,
    );
    await userEvent.clear(field);
    await userEvent.type(field, 'uma chave com espaco no meio 123456');
    expect(await screen.findByText(t('config.access.invalid.spaces'))).toBeInTheDocument();
    const { api } = mounted[0] ?? { api: null };
    const spy = api === null ? null : vi.spyOn(api, 'setApiKey');
    await userEvent.click(screen.getByRole('button', { name: t('config.access.save') }));
    expect(spy).not.toHaveBeenCalled();
  });

  it('saves through the Windows dialog (C10), empties the field and never shows the key again', async () => {
    const { api, container } = await open('acesso');
    const spy = vi.spyOn(api, 'setApiKey');
    const field = await screen.findByLabelText(t('config.access.field'), INPUT);
    await userEvent.click(field);
    await userEvent.paste(KEY);
    await userEvent.click(screen.getByRole('button', { name: t('config.access.save') }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(t('confirm.c10.message'))).toBeInTheDocument();
    // The simulated dialog never shows the key either.
    expect(dialog.textContent).not.toContain(KEY);
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.c10.action') }));
    expect(await screen.findByText(t('config.access.saved'))).toBeInTheDocument();
    expect(await screen.findByText(t('config.access.saved.title'))).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ apiKey: KEY });
    // After it is saved the key is nowhere in the page: not in a field, not in the text, not in an attribute.
    expect(screen.queryByLabelText(t('config.access.field'), INPUT)).toBeNull();
    expect(document.body.innerHTML).not.toContain(KEY);
    for (const input of container.querySelectorAll('input, textarea')) {
      expect((input as HTMLInputElement).value).not.toContain(KEY);
    }
    const status = await api.getApiKeyStatus();
    expect(status.ok && status.data).toEqual({ configured: true });
  });

  it('Cancelar in the dialog keeps what was typed and says the key did not change', async () => {
    const { api } = await open('acesso');
    const spy = vi.spyOn(api, 'setApiKey');
    const field = await screen.findByLabelText(t('config.access.field'), INPUT);
    await userEvent.click(field);
    await userEvent.paste(KEY);
    await userEvent.click(screen.getByRole('button', { name: t('config.access.save') }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.cancel') }));
    expect(await screen.findByText(t('config.access.cancelled'))).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);
    const status = await api.getApiKeyStatus();
    expect(status.ok && status.data.configured).toBe(false);
  });

  it('with a key saved: says so, never shows it, and offers to replace (C11) or remove (C12)', async () => {
    const { api } = await open('acesso', { scenario: { apiKeyConfigured: true } });
    expect(await screen.findByText(t('config.access.saved.title'))).toBeInTheDocument();
    expect(screen.getByText(t('config.access.saved.body'))).toBeInTheDocument();
    expect(screen.queryByLabelText(t('config.access.field'), INPUT)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: t('config.access.change') }));
    const field = await screen.findByLabelText(t('config.access.field.new'), INPUT);
    await userEvent.click(field);
    await userEvent.paste(KEY);
    await userEvent.click(screen.getByRole('button', { name: t('config.access.change') }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(t('confirm.c11.message'))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.c11.action') }));
    expect(await screen.findByText(t('config.access.changed'))).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(KEY);

    await userEvent.click(await screen.findByRole('button', { name: t('config.access.remove') }));
    const remove = await screen.findByRole('dialog');
    expect(within(remove).getByText(t('confirm.c12.message'))).toBeInTheDocument();
    await userEvent.click(within(remove).getByRole('button', { name: t('confirm.c12.action') }));
    expect(await screen.findByText(t('config.access.removed'))).toBeInTheDocument();
    const status = await api.getApiKeyStatus();
    expect(status.ok && status.data.configured).toBe(false);
  });

  it('removing with sessions still using the old key says how many keep it', async () => {
    const { api } = await open('acesso', { scenario: { apiKeyConfigured: true } });
    vi.spyOn(api, 'removeApiKey').mockResolvedValueOnce({
      ok: true,
      data: { outcome: 'removed', configured: false, sessionsUsingPreviousKey: 2 },
    });
    await userEvent.click(await screen.findByRole('button', { name: t('config.access.remove') }));
    expect(
      await screen.findByText(t('config.access.removed.in-use', { n: 2 })),
    ).toBeInTheDocument();
  });

  it('ENCRYPTION_UNAVAILABLE: nothing is saved and a danger strip says why', async () => {
    const { api } = await open('acesso');
    vi.spyOn(api, 'setApiKey').mockResolvedValueOnce({
      ok: false,
      error: problem('ENCRYPTION_UNAVAILABLE'),
    });
    const field = await screen.findByLabelText(t('config.access.field'), INPUT);
    await userEvent.click(field);
    await userEvent.paste(KEY);
    await userEvent.click(screen.getByRole('button', { name: t('config.access.save') }));
    expect(await screen.findByText(t('config.access.encryption-unavailable'))).toBeInTheDocument();
    const status = await api.getApiKeyStatus();
    expect(status.ok && status.data.configured).toBe(false);
  });

  it('has no serious or critical axe violations', async () => {
    const view = await open('acesso');
    await screen.findByLabelText(t('config.access.field'), INPUT);
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe('Sons e Aparência', { timeout: 30_000 }, () => {
  it('mute and volume are read from and written to the sound settings', async () => {
    const { api } = await open('sons');
    const mute = await screen.findByRole('switch', { name: t('config.sound.mute') });
    expect(mute).toHaveAttribute('aria-checked', 'false');
    const initial = await api.getSoundSettings();
    expect(initial.ok && initial.data.muted).toBe(false);
    await userEvent.click(mute);
    await waitFor(async () => {
      const now = await api.getSoundSettings();
      expect(now.ok && now.data.muted).toBe(true);
    });
    expect(await screen.findByText(t('config.sound.muted-note'))).toBeInTheDocument();
    const slider = screen.getByRole('slider', { name: t('config.sound.volume') });
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringMatching(/^\d+ %$/));
    slider.focus();
    await userEvent.keyboard('{ArrowLeft}');
    await waitFor(async () => {
      const now = await api.getSoundSettings();
      expect(now.ok && now.data.volume).toBeLessThan(initial.ok ? initial.data.volume : 0);
    });
    expect(screen.getByText(t('config.sound.note.replay'))).toBeInTheDocument();
  });

  it('appearance: motion, day/night and the interface size take effect through the preferences', async () => {
    await open('aparencia');
    const motion = await screen.findByRole('radiogroup', { name: t('config.appearance.motion') });
    await userEvent.click(
      within(motion).getByRole('radio', { name: t('config.appearance.motion.reduce') }),
    );
    expect(document.documentElement.dataset.motion).toBe('reduce');
    const dayNight = screen.getByRole('radiogroup', { name: t('config.appearance.daynight') });
    await userEvent.click(
      within(dayNight).getByRole('radio', { name: t('config.appearance.daynight.night') }),
    );
    expect(
      within(dayNight).getByRole('radio', { name: t('config.appearance.daynight.night') }),
    ).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(t('config.appearance.theme.only-dark'))).toBeInTheDocument();
  });

  it('the default zoom is automatic (0) or 1 to 4', async () => {
    await open('aparencia');
    const zoom = await screen.findByRole('combobox', { name: t('config.appearance.zoom') });
    expect(zoom).toHaveTextContent(t('config.appearance.zoom.auto'));
    await userEvent.click(zoom);
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      t('config.appearance.zoom.auto'),
      '1×',
      '2×',
      '3×',
      '4×',
    ]);
    await userEvent.click(options[2] ?? zoom);
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: t('config.appearance.zoom') })).toHaveTextContent(
        '2×',
      );
    });
  });

  it('has no serious or critical axe violations in Sons and Aparência', async () => {
    const view = await open('aparencia');
    await screen.findByText(t('config.appearance.theme.only-dark'));
    expect(await seriousViolations(view.container)).toEqual([]);
    mounted.pop()?.unmount();
    const sounds = await open('sons');
    await screen.findByRole('switch', { name: t('config.sound.mute') });
    expect(await seriousViolations(sounds.container)).toEqual([]);
  });
});
