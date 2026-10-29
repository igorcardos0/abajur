// USO-01 on the Hooks screen: one danger strip per failing hook (`getHooksStatus().failures`) under the status, the
// `hooks_dir_unsafe` issue, and without `failures` the section exactly as before.
import { screen, within } from '@testing-library/react';
import type { EscritorioApi } from '@escritorio/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetApiKeyChange } from '@/components/console/api-key-change';
import { mountWithFixtures, type Mounted } from '@/components/confirm/test-support';
import { setViewportWidth } from '@/components/shell/test-support';
import { t } from '@/lib/i18n';
import { HOOKS_TEXTS } from '@/lib/i18n/texts.hooks';
import { resetPrefsForTests } from '@/lib/prefs';

import { SettingsScreen } from './settings-screen';

const nav = vi.hoisted(() => ({ search: 'secao=hooks', push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace, back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
  usePathname: () => '/configuracoes/',
}));

const mounted: Mounted[] = [];
beforeEach(() => {
  resetPrefsForTests();
  resetApiKeyChange();
  setViewportWidth(1440);
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const item of mounted.splice(0)) item.api.fixture.dispose();
});

type Status = Awaited<ReturnType<EscritorioApi['getHooksStatus']>>;

async function open(status?: Status) {
  const overrides: Partial<EscritorioApi> | undefined =
    status === undefined ? undefined : { getHooksStatus: () => Promise.resolve(status) };
  const view = await mountWithFixtures(<SettingsScreen />, {}, overrides);
  mounted.push(view);
  return view;
}

const SINCE = '2026-10-27T18:03:00.000Z';
const LAST = '2026-10-28T21:00:01.123Z';

describe('Hooks: failures of the hooks (USO-01)', { timeout: 30_000 }, () => {
  it('one danger strip per hook, right under the status: title, reason and when (with the count)', async () => {
    await open({
      ok: true,
      data: {
        state: 'installed',
        version: '1.0.0',
        issues: [],
        failures: [
          { hook: 'observe', reason: 'spool_redirected', since: SINCE, lastAt: LAST, count: 37 },
          { hook: 'ctl', reason: 'key_mismatch', since: LAST, lastAt: LAST, count: 1 },
        ],
      },
    });
    const observeTitle = await screen.findByText(t('config.hooks.failure.title.observe'));
    const observe = observeTitle.closest('[data-tone]');
    expect(observe).toHaveAttribute('data-tone', 'danger');
    if (!(observe instanceof HTMLElement)) throw new Error('banner not found');
    expect(
      within(observe).getByText(t('config.hooks.failure.reason.spool_redirected')),
    ).toBeInTheDocument();
    expect(within(observe).getByText(/^Desde .+ · 37 falhas · última .+$/)).toBeInTheDocument();

    const ctl = screen.getByText(t('config.hooks.failure.title.ctl')).closest('[data-tone]');
    if (!(ctl instanceof HTMLElement)) throw new Error('banner not found');
    expect(
      within(ctl).getByText(t('config.hooks.failure.reason.key_mismatch')),
    ).toBeInTheDocument();
    expect(within(ctl).getByText(/· 1 falha ·/)).toBeInTheDocument();

    // Under the status, before the actions.
    const status = screen.getByRole('status', { name: t('config.hooks.status.label') });
    expect(status.compareDocumentPosition(observe) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText(/falhas? · última/)).toHaveLength(2);
  });

  it('every reason of the contract has its own text, with no absolute path', async () => {
    const reasons = [
      'config_missing',
      'config_invalid',
      'spool_redirected',
      'spool_unwritable',
      'spool_full',
      'key_mismatch',
      'key_unreadable',
      'server_refused',
      'internal',
    ] as const;
    for (const reason of reasons) {
      const key = `config.hooks.failure.reason.${reason}` as const;
      expect(t(key)).not.toBe(key);
      expect(t(key)).not.toMatch(/[A-Za-z]:\\|%[A-Z]+%/);
    }
    for (const value of Object.values(HOOKS_TEXTS)) expect(value).not.toMatch(/[A-Za-z]:\\/);
    await open({
      ok: true,
      data: {
        state: 'installed',
        version: '1.0.0',
        issues: [],
        failures: [
          { hook: 'observe', reason: 'config_missing', since: SINCE, lastAt: LAST, count: 2 },
        ],
      },
    });
    expect(
      await screen.findByText(t('config.hooks.failure.reason.config_missing')),
    ).toBeInTheDocument();
    expect(t('config.hooks.failure.reason.config_missing')).toContain('Abajur');
  });

  it('the hooks_dir_unsafe issue is listed with what to do', async () => {
    await open({
      ok: true,
      data: { state: 'broken', version: '1.0.0', issues: ['hooks_dir_unsafe'] },
    });
    expect(await screen.findByText(t('config.hooks.issue.hooks_dir_unsafe'))).toBeInTheDocument();
    expect(t('config.hooks.issue.hooks_dir_unsafe')).toContain('.abajur');
  });

  it('without failures (absent or empty) the section has no danger strip', async () => {
    await open();
    expect(await screen.findByText(t('config.hooks.state.installed'))).toBeInTheDocument();
    expect(document.querySelector('[data-tone="danger"]')).toBeNull();
    expect(screen.queryByText(t('config.hooks.failure.title.observe'))).toBeNull();
    const first = mounted.pop();
    first?.unmount();
    first?.api.fixture.dispose();
    await open({
      ok: true,
      data: { state: 'installed', version: '1.0.0', issues: [], failures: [] },
    });
    expect(await screen.findByText(t('config.hooks.state.installed'))).toBeInTheDocument();
    expect(document.querySelector('[data-tone="danger"]')).toBeNull();
  });
});
