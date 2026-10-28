// QA-221 (lead-frontend, O3-CORR-2): a click on a link must navigate inside the window, by the client router, in the real app.
//
// The bug: the `default` Trusted Types policy (SR-120) returned the chunk URL rewritten as absolute (`app://escritorio/_next/...`).
// The Turbopack runtime registers a chunk under `currentScript.getAttribute('src')` minus `/_next/`, so the chunks the router loads
// on navigation never registered, their loader waited forever, and every click kept the URL and the <main>, with no error and no
// CSP violation. `page.goto` worked (the first load uses the <script> tags of the HTML), which is why the measurement per screen
// missed it. This spec clicks every link of the navigation rail, the breadcrumb and a session card, and checks that:
//   - the URL and the <h1> change to the destination;
//   - it was a client-side navigation (a marker on `window` survives: no full reload threw the page away);
//   - no chunk <script> carries an absolute `app://` src (the root cause, checked directly).
import { sessionCardLink, waitForRuntime } from '../../helpers/app.ts';
import { createFeeder } from '../../helpers/feed.ts';
import { expect, test } from '../../helpers/fixtures.ts';
import { waitForHydration } from '../../helpers/launch.ts';
import type { Page } from '@playwright/test';

const APP = 'app://escritorio';

/** Rail items in their fixed order (nav-rail.tsx): label, href, <h1> of the destination. */
const RAIL = [
  { label: 'Histórico', href: '/historico/', heading: 'Histórico' },
  { label: 'Métricas', href: '/metricas/', heading: 'Métricas' },
  { label: 'Configurações', href: '/configuracoes/', heading: 'Configurações' },
  { label: 'Novo projeto', href: '/novo-projeto/', heading: 'Novo projeto' },
  { label: 'Prédio', href: '/', heading: 'Prédio' },
] as const;

async function markWindow(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __navMarker?: number }).__navMarker = 221;
  });
}

async function expectClientNavigation(page: Page, path: string, heading: string): Promise<void> {
  await expect(page).toHaveURL(`${APP}${path}`);
  await expect(
    page.getByRole('main').getByRole('heading', { level: 1, name: heading }),
  ).toBeVisible();
  const state = await page.evaluate(() => ({
    marker: (window as unknown as { __navMarker?: number }).__navMarker,
    absoluteChunks: Array.from(document.querySelectorAll('script[src]'))
      .map((s) => s.getAttribute('src') ?? '')
      .filter((src) => /^[a-z][a-z0-9+.-]*:/iu.test(src)),
  }));
  expect(state.marker, `${path}: the page was reloaded instead of navigated by the router`).toBe(
    221,
  );
  expect(state.absoluteChunks, 'chunk <script> with an absolute src (QA-221)').toEqual([]);
}

test.describe('navegação por clique (QA-221)', () => {
  test('cada link do trilho de navegação abre a sua tela sem recarregar a janela', async ({
    desktop,
  }) => {
    test.setTimeout(120_000);
    const { page } = desktop;
    // "Novo projeto" is a link only once the control server is up (before that it is a disabled button that says why).
    await waitForRuntime(page, { control: true });
    await waitForHydration(page);
    await markWindow(page);
    const rail = page.getByRole('navigation', { name: 'Principal' });
    for (const item of RAIL) {
      const link = rail.getByRole('link', { name: item.label, exact: true });
      await expect(link).toHaveAttribute('href', item.href);
      await link.click();
      await expectClientNavigation(page, item.href, item.heading);
      await expect(link).toHaveAttribute('aria-current', 'page');
    }
    // Back and forward go through the router as well.
    await page.goBack();
    await expectClientNavigation(page, '/novo-projeto/', 'Novo projeto');
    await page.goForward();
    await expectClientNavigation(page, '/', 'Prédio');
  });

  test('o cartão da sessão e o caminho "Você está em" também navegam', async ({ launch }) => {
    test.setTimeout(120_000);
    const desktop = await launch({
      beforeLaunch: async (sandbox) => {
        const feeder = createFeeder(sandbox, 'landing-pequena', { rebase: 'now' });
        await feeder.writeTranscripts();
        await feeder.playAll();
      },
    });
    const { page } = desktop;
    await waitForRuntime(page);
    await waitForHydration(page);
    await markWindow(page);
    const card = sessionCardLink(page, 'cafe-aurora');
    await expect(card).toBeVisible();
    const href = (await card.getAttribute('href')) ?? '';
    expect(href).toMatch(/^\/sessao\/\?id=/u);
    await card.click();
    await expect(page).toHaveURL(`${APP}${href}`);
    await expect(page.getByRole('group', { name: /^Escritório da sessão/u })).toBeVisible();
    await expectNoReload(page);
    await page
      .getByRole('navigation', { name: 'Você está em' })
      .getByRole('link', { name: 'Prédio', exact: true })
      .click();
    await expectClientNavigation(page, '/', 'Prédio');
  });
});

async function expectNoReload(page: Page): Promise<void> {
  const marker = await page.evaluate(
    () => (window as unknown as { __navMarker?: number }).__navMarker,
  );
  expect(marker, 'the page was reloaded instead of navigated by the router').toBe(221);
}
