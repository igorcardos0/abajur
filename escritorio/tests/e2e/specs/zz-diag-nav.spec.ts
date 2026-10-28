// TEMPORARY (lead-frontend, O3-CORR-2, QA-221): why a click on a nav link does not navigate. Deleted after the diagnosis.
import { writeFileSync } from 'node:fs';

import { waitForRuntime } from '../helpers/app.ts';
import { test } from '../helpers/fixtures.ts';
import { waitForHydration } from '../helpers/launch.ts';

test('diag nav click', async ({ desktop }) => {
  test.setTimeout(120_000);
  const { page } = desktop;
  const log: string[] = [];
  page.on('console', (m) => log.push(`console.${m.type()}: ${m.text().slice(0, 400)}`));
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}\n${e.stack ?? ''}`));
  await page.addInitScript(() => {
    const w = window as unknown as { __diag: string[] };
    w.__diag = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      w.__diag.push(`spv ${e.effectiveDirective} ${e.blockedURI} ${e.disposition} ${e.sample}`);
    });
    document.addEventListener(
      'click',
      (e) => {
        const a = (e.target as Element).closest('a');
        w.__diag.push(`click capture on ${a?.getAttribute('href') ?? 'no-anchor'} prevented=${String(e.defaultPrevented)}`);
        setTimeout(() => w.__diag.push(`click after dispatch prevented=${String(e.defaultPrevented)}`), 0);
      },
      true,
    );
    const ps = history.pushState.bind(history);
    history.pushState = (...args) => {
      w.__diag.push(`pushState ${String(args[2])}`);
      ps(...args);
    };
    const rs = history.replaceState.bind(history);
    history.replaceState = (...args) => {
      w.__diag.push(`replaceState ${String(args[2])}`);
      rs(...args);
    };
    window.addEventListener('error', (e) => w.__diag.push(`window.error ${e.message}`), true);
    window.addEventListener('unhandledrejection', (e) => {
      const r = e.reason as { stack?: string };
      w.__diag.push(`unhandled ${String(e.reason)} ${r.stack ?? ''}`);
    });
  });
  await page.reload({ waitUntil: 'load' });
  await waitForHydration(page);
  await waitForRuntime(page);
  const scriptsBefore = await page.evaluate(() => document.querySelectorAll('script[src]').length);
  log.push(`url before: ${page.url()} scripts=${String(scriptsBefore)}`);
  await page.locator('nav[data-region="nav"] a[href="/historico/"]').click();
  await page.waitForTimeout(3000);
  const scriptsAfter = await page.evaluate(() => document.querySelectorAll('script[src]').length);
  log.push(`url after click: ${page.url()} scripts=${String(scriptsAfter)} dom=${await page.evaluate(() => `title=${document.title} mainHTML=${(document.querySelector('main')?.innerHTML ?? 'NO MAIN').slice(0, 300)} h1count=${String(document.querySelectorAll('h1').length)}`)}`);
  // Router push directly.
  const pushResult = await page.evaluate(() => {
    const n = (window as unknown as { next: { router: { push: (h: string) => unknown } } }).next;
    try {
      const r = n.router.push('/metricas/');
      return `push returned ${String(r)}`;
    } catch (error) {
      return `push threw ${String(error)} ${(error as Error).stack ?? ''}`;
    }
  });
  log.push(pushResult);
  await page.waitForTimeout(3000);
  log.push(`url after push: ${page.url()} dom=${await page.evaluate(() => `title=${document.title} mainHTML=${(document.querySelector('main')?.innerHTML ?? 'NO MAIN').slice(0, 300)} h1count=${String(document.querySelectorAll('h1').length)}`)}`);
  const diag = await page.evaluate(() => (window as unknown as { __diag: string[] }).__diag);
  log.push(...diag.map((d) => `page: ${d}`));
  writeFileSync(process.env.DIAG_OUT ?? 'diag-nav.txt', log.join('\n'));
});
