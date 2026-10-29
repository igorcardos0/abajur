import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mountWithFixtures, type Mounted } from '@/components/confirm/test-support';
import { setViewportWidth } from '@/components/shell/test-support';
import { t } from '@/lib/i18n';

import { NewProjectScreen } from './new-project-screen';
import type * as ArrivalModule from './session-arrival';

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace, back: nav.back }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/novo-projeto/',
}));
// The wait for the session is 20 s in the app; here it is 300 ms.
vi.mock('./session-arrival', async (importOriginal) => {
  const original = await importOriginal<typeof ArrivalModule>();
  return {
    ...original,
    watchSessionArrival: (api: Parameters<typeof original.watchSessionArrival>[0]) => {
      const watcher = original.watchSessionArrival(api);
      return { ...watcher, find: (id: string) => watcher.find(id, 300) };
    },
  };
});

const mounted: Mounted[] = [];
beforeEach(() => {
  nav.push.mockClear();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  setViewportWidth(1440);
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const item of mounted.splice(0)) item.api.fixture.dispose();
});

describe('Novo projeto: the session never shows up in time', { timeout: 30_000 }, () => {
  it('says it is still starting and goes to the building instead of opening a wrong console', async () => {
    // The session shows up 60 s after the call; the screen gives up after 300 ms.
    const view = await mountWithFixtures(<NewProjectScreen />, {
      scenario: { folderPicks: ['loja'], hostedSessionIdLag: 60_000 },
    });
    mounted.push(view);
    await userEvent.click(await screen.findByRole('radio', { name: t('novo.kind.site') }));
    await userEvent.click(await screen.findByRole('button', { name: t('novo.folder.pick') }));
    await screen.findByText('C:\\Users\\voce\\projetos\\loja');
    const field = screen.getByRole('textbox', { name: t('novo.description') });
    await userEvent.click(field);
    await userEvent.paste('Uma landing page para a loja');
    await userEvent.click(screen.getByRole('button', { name: t('novo.start') }));
    expect(await screen.findByText(t('novo.start.pending'))).toBeInTheDocument();
    await waitFor(() => {
      expect(nav.push).toHaveBeenCalledWith('/');
    });
    expect(nav.push).toHaveBeenCalledTimes(1);
  });
});
