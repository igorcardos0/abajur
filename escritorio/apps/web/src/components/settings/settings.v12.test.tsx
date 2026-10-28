// Settings over the contract v1.2: the name of the backup of the hooks (L-05), the three sound buses (L-04) and the read-only
// mode when the window lost contact with the app. The answers the fixtures do not give are put in with `overrideApi`.
import type { IpcOutput } from '@escritorio/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetApiKeyChange } from '@/components/console/api-key-change';
import {
  createRealtimeApi,
  overrideApi,
  renderTree,
  type Mounted,
} from '@/components/confirm/test-support';
import { setViewportWidth } from '@/components/shell/test-support';
import type { FixtureApi, FixtureApiOptions } from '@/lib/fixtures';
import type * as IpcModule from '@/lib/ipc';
import { t } from '@/lib/i18n';
import { resetPrefsForTests } from '@/lib/prefs';
import { seriousViolations } from '@/test/axe';

import { SettingsScreen } from './settings-screen';

const nav = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
  usePathname: () => '/configuracoes/',
}));
const link = vi.hoisted(
  (): { value: 'connected' | 'reconnecting' | 'unavailable' } => ({ value: 'connected' }),
);
vi.mock('@/lib/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof IpcModule>()),
  useIpcLink: () => link.value,
}));

type Sounds = IpcOutput<'getSoundSettings'>;

const apis: FixtureApi[] = [];
beforeEach(() => {
  link.value = 'connected';
  resetPrefsForTests();
  resetApiKeyChange();
  setViewportWidth(1440);
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const api of apis.splice(0)) api.fixture.dispose();
});

async function open(
  section: string,
  overrides: Parameters<typeof overrideApi>[1] = {},
  options: FixtureApiOptions = {},
): Promise<Mounted & { readonly real: FixtureApi }> {
  nav.search = `secao=${section}`;
  const real = createRealtimeApi(options);
  apis.push(real);
  await real.fixture.ready();
  const api = overrideApi(real, overrides);
  const view = renderTree(api, <SettingsScreen />);
  return Object.assign(view, { real });
}

describe('Hooks: the backup file (L-05)', { timeout: 30_000 }, () => {
  it('installing says the NAME of the backup file in the toast, and nothing that looks like a path', async () => {
    const installed = { outcome: 'installed', backupCreated: true, backupFileName: 'settings.json.bak-2026-10-28T10-00' } as const;
    await open(
      'hooks',
      { installHooks: vi.fn(() => Promise.resolve({ ok: true as const, data: installed })) },
      { scenario: { hooks: 'not_installed' } },
    );
    await userEvent.click(await screen.findByRole('button', { name: t('config.hooks.install') }));
    expect(await screen.findByText(t('config.hooks.done.installed'))).toBeInTheDocument();
    const description = await screen.findByText(
      t('config.hooks.backup-name', { arquivo: 'settings.json.bak-2026-10-28T10-00' }),
    );
    expect(description.textContent).not.toMatch(/[\\/]/);
  });

  it('uninstalling reports the backup name too', async () => {
    const removed = { outcome: 'uninstalled', backupCreated: true, backupFileName: 'settings.json.bak-1' } as const;
    await open('hooks', {
      uninstallHooks: vi.fn(() => Promise.resolve({ ok: true as const, data: removed })),
    });
    await userEvent.click(await screen.findByRole('button', { name: t('config.hooks.uninstall') }));
    expect(await screen.findByText(t('config.hooks.done.uninstalled'))).toBeInTheDocument();
    expect(
      await screen.findByText(t('config.hooks.backup-name', { arquivo: 'settings.json.bak-1' })),
    ).toBeInTheDocument();
  });

  it('without a backup file name the toast has only the title', async () => {
    const installed = { outcome: 'installed', backupCreated: true } as const;
    await open(
      'hooks',
      { installHooks: vi.fn(() => Promise.resolve({ ok: true as const, data: installed })) },
      { scenario: { hooks: 'not_installed' } },
    );
    await userEvent.click(await screen.findByRole('button', { name: t('config.hooks.install') }));
    expect(await screen.findByText(t('config.hooks.done.installed'))).toBeInTheDocument();
    expect(screen.queryByText(/^Arquivo do backup:/)).toBeNull();
  });

  it('"Reparar hooks" is the same call as installing, and the dialog says it is a repair', async () => {
    const view = await open('hooks', {}, { scenario: { hooks: 'broken' } });
    const install = vi.spyOn(view.real, 'installHooks');
    await userEvent.click(await screen.findByRole('button', { name: t('config.hooks.repair') }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(t('confirm.c5.message.repair'))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('confirm.cancel') }));
    expect(install).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(t('config.hooks.cancelled'))).toBeInTheDocument();
  });
});

describe('Sons: the three buses (L-04)', { timeout: 30_000 }, () => {
  function soundStore(initial: Sounds) {
    let current = initial;
    const set = vi.fn((next: Sounds) => {
      current = next;
      return Promise.resolve({ ok: true as const, data: next });
    });
    return {
      set,
      get: vi.fn(() => Promise.resolve({ ok: true as const, data: current })),
      last: () => current,
    };
  }

  it('shows each bus with its on/off and volume, and writes them with setSoundSettings', async () => {
    const store = soundStore({
      muted: false,
      volume: 0.6,
      buses: {
        ui: { enabled: true, volume: 1 },
        cena: { enabled: true, volume: 0.5 },
        ambiente: { enabled: false, volume: 1 },
      },
    });
    await open('sons', { getSoundSettings: store.get, setSoundSettings: store.set });
    const ambient = await screen.findByRole('switch', { name: t('config.sound.bus.ambient') });
    expect(ambient).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: t('config.sound.bus.ui') })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByText(t('config.sound.bus.ambient.help'))).toBeInTheDocument();
    // The volume of the scene bus reads 50 %.
    const scene = screen.getByRole('slider', {
      name: t('config.sound.bus.volume', { barramento: t('config.sound.bus.scene') }),
    });
    expect(scene).toHaveAttribute('aria-valuetext', '50 %');
    // There is no "Ouvir": it needs the engine, which lives on the scene screen.
    expect(screen.queryByRole('button', { name: t('config.sound.preview') })).toBeNull();

    await userEvent.click(ambient);
    await waitFor(() => {
      expect(store.set).toHaveBeenCalledTimes(1);
    });
    expect(store.last()).toEqual({
      muted: false,
      volume: 0.6,
      buses: {
        ui: { enabled: true, volume: 1 },
        cena: { enabled: true, volume: 0.5 },
        ambiente: { enabled: true, volume: 1 },
      },
    });

    scene.focus();
    await userEvent.keyboard('{ArrowLeft}');
    await waitFor(() => {
      expect(store.set).toHaveBeenCalledTimes(2);
    });
    expect(store.last().buses?.cena.volume).toBeCloseTo(0.49, 2);
    // The other buses stayed as they were.
    expect(store.last().buses?.ui).toEqual({ enabled: true, volume: 1 });
  });

  it('a bus that is off has its volume disabled; the general mute keeps the buses visible with a note', async () => {
    const store = soundStore({
      muted: true,
      volume: 0.6,
      buses: {
        ui: { enabled: true, volume: 1 },
        cena: { enabled: true, volume: 1 },
        ambiente: { enabled: false, volume: 1 },
      },
    });
    await open('sons', { getSoundSettings: store.get, setSoundSettings: store.set });
    const ambientVolume = await screen.findByRole('slider', {
      name: t('config.sound.bus.volume', { barramento: t('config.sound.bus.ambient') }),
    });
    expect(ambientVolume).toHaveAttribute('data-disabled');
    expect(screen.getByText(t('config.sound.muted-note'))).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: t('config.sound.bus.ui') })).toBeInTheDocument();
  });

  it('settings without buses show the defaults (alerts and scene on, ambience off) and mute does not invent them', async () => {
    const store = soundStore({ muted: false, volume: 0.6 });
    await open('sons', { getSoundSettings: store.get, setSoundSettings: store.set });
    expect(
      await screen.findByRole('switch', { name: t('config.sound.bus.ambient') }),
    ).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: t('config.sound.bus.scene') })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await userEvent.click(screen.getByRole('switch', { name: t('config.sound.mute') }));
    await waitFor(() => {
      expect(store.set).toHaveBeenCalledTimes(1);
    });
    expect(store.last()).toEqual({ muted: true, volume: 0.6 });
  });

  it('a refused save puts the control back and shows the error', async () => {
    const store = soundStore({
      muted: false,
      volume: 0.6,
      buses: {
        ui: { enabled: true, volume: 1 },
        cena: { enabled: true, volume: 1 },
        ambiente: { enabled: false, volume: 1 },
      },
    });
    const refuse = vi.fn(() =>
      Promise.resolve({
        ok: false as const,
        error: {
          type: 'urn:escritorio:problem:validation-failed' as const,
          title: 'Entrada inválida',
          status: 400,
          code: 'VALIDATION_FAILED' as const,
        },
      }),
    );
    await open('sons', { getSoundSettings: store.get, setSoundSettings: refuse });
    const ambient = await screen.findByRole('switch', { name: t('config.sound.bus.ambient') });
    await userEvent.click(ambient);
    expect(await screen.findByText(t('errors.validation-failed'))).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: t('config.sound.bus.ambient') })).toHaveAttribute(
        'aria-checked',
        'false',
      );
    });
  });

  it('has no serious or critical axe violations with the buses', async () => {
    const store = soundStore({ muted: false, volume: 0.6 });
    const view = await open('sons', { getSoundSettings: store.get, setSoundSettings: store.set });
    await screen.findByRole('switch', { name: t('config.sound.bus.ui') });
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe('Read-only without contact with the app', { timeout: 30_000 }, () => {
  it.each([
    ['reconnecting', 'ipc.readonly.reconnecting'],
    ['unavailable', 'ipc.readonly.unavailable'],
  ] as const)('%s: hooks actions are disabled, say why, and call nothing', async (state, text) => {
    link.value = state;
    const view = await open('hooks', {}, { scenario: { hooks: 'outdated' } });
    const install = vi.spyOn(view.real, 'installHooks');
    const uninstall = vi.spyOn(view.real, 'uninstallHooks');
    const reason = await screen.findByText(t(text));
    for (const name of [t('config.hooks.update'), t('config.hooks.uninstall'), t('config.hooks.check')]) {
      const button = screen.getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button.getAttribute('aria-describedby')).toBe(reason.id);
      await userEvent.click(button);
    }
    expect(install).not.toHaveBeenCalled();
    expect(uninstall).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the API key form cannot save or remove, and still never shows a saved key', async () => {
    link.value = 'reconnecting';
    const view = await open('acesso', {}, { scenario: { apiKeyConfigured: true } });
    const remove = vi.spyOn(view.real, 'removeApiKey');
    const reason = await screen.findByText(t('ipc.readonly.reconnecting'));
    const removeButton = screen.getByRole('button', { name: t('config.access.remove') });
    const changeButton = screen.getByRole('button', { name: t('config.access.change') });
    for (const button of [removeButton, changeButton]) {
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button.getAttribute('aria-describedby')).toBe(reason.id);
    }
    await userEvent.click(removeButton);
    await userEvent.click(changeButton);
    expect(remove).not.toHaveBeenCalled();
    // Replacing did not open the field.
    expect(screen.queryByLabelText(t('config.access.field.new'), { selector: 'input' })).toBeNull();
  });

  it('the first key cannot be saved: the save button is disabled and nothing is sent', async () => {
    link.value = 'unavailable';
    const view = await open('acesso');
    const set = vi.spyOn(view.real, 'setApiKey');
    const field = await screen.findByLabelText(t('config.access.field'), { selector: 'input' });
    await userEvent.click(field);
    await userEvent.paste('sk-ant-test-chave-de-exemplo-1234567890');
    const save = screen.getByRole('button', { name: t('config.access.save') });
    expect(save).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(save);
    expect(set).not.toHaveBeenCalled();
  });

  it('the sound controls are disabled; the appearance stays free (it is local)', async () => {
    link.value = 'reconnecting';
    const view = await open('sons');
    const set = vi.spyOn(view.real, 'setSoundSettings');
    const mute = await screen.findByRole('switch', { name: t('config.sound.mute') });
    expect(mute).toBeDisabled();
    expect(screen.getByText(t('ipc.readonly.reconnecting'))).toBeInTheDocument();
    await userEvent.click(mute);
    expect(set).not.toHaveBeenCalled();
    expect(await seriousViolations(view.container)).toEqual([]);

    view.unmount();
    await open('aparencia');
    const motion = await screen.findByRole('radiogroup', { name: t('config.appearance.motion') });
    await userEvent.click(
      within(motion).getByRole('radio', { name: t('config.appearance.motion.reduce') }),
    );
    expect(document.documentElement.dataset.motion).toBe('reduce');
  });

  it('back to connected, the actions work again', async () => {
    link.value = 'connected';
    const view = await open('hooks', {}, { scenario: { hooks: 'outdated' } });
    await screen.findByRole('button', { name: t('config.hooks.update') });
    expect(screen.getByRole('button', { name: t('config.hooks.update') })).not.toHaveAttribute(
      'aria-disabled',
    );
    expect(view.real).toBeDefined();
  });
});
