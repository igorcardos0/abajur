// Structure of the building screen (the first screen): axe-core (WCAG 2.2 A/AA) plus the basics axe cannot judge alone
// (language, title, landmarks, keyboard order). One test per screen and state lives in screens.spec.ts and keyboard.spec.ts.
import { expectNoSeriousViolations, scanWithAxe } from '../../helpers/a11y.ts';
import { expect, test } from '../../helpers/fixtures.ts';

test.describe('a11y: structure of the building screen', () => {
  test('axe finds no serious or critical violation (WCAG 2.2 AA)', async ({
    desktop,
  }, testInfo) => {
    const violations = await expectNoSeriousViolations(desktop.page);
    // Minor/moderate findings do not fail the run, but they are kept in the report.
    await testInfo.attach('axe-lesser-violations.json', {
      body: JSON.stringify(violations, null, 2),
      contentType: 'application/json',
    });
  });

  test('axe really runs: it flags a button without an accessible name', async ({ desktop }) => {
    const { page } = desktop;
    // Guards against a vacuous green: if axe silently stopped analysing, this would find nothing.
    await page.evaluate(() => {
      const button = document.createElement('button');
      button.id = 'nameless';
      document.body.append(button);
    });
    const violations = await scanWithAxe(page, { include: ['#nameless'] });
    expect(violations.map((violation) => violation.id)).toContain('button-name');
    await expect(expectNoSeriousViolations(page, { include: ['#nameless'] })).rejects.toThrow(
      /button-name/,
    );
  });

  test('axe can be scoped with include/exclude', async ({ desktop }) => {
    await expectNoSeriousViolations(desktop.page, { include: ['main'] });
    await expectNoSeriousViolations(desktop.page, { exclude: ['p'] });
  });

  test('language, title and landmarks are present', async ({ desktop }) => {
    const { page } = desktop;
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
    await expect(page).toHaveTitle('Abajur');
    await expect(page.getByRole('banner')).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: 'Principal' })).toHaveCount(1);
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });

  test('keyboard: Tab starts at the skip link, never gets trapped and Shift+Tab walks back', async ({
    desktop,
  }) => {
    const { page } = desktop;
    await expect(page.getByRole('heading', { level: 1, name: 'Prédio' })).toBeVisible();
    const focusedName = (): Promise<string> =>
      page.evaluate(() => {
        const element = document.activeElement;
        return element === null || element === document.body
          ? '(body)'
          : (element.getAttribute('aria-label') ?? element.textContent.trim().slice(0, 40));
      });
    await page.keyboard.press('Tab');
    expect(await focusedName()).toBe('Ir para o conteúdo');
    const forward = new Set<string>();
    for (let step = 0; step < 30; step += 1) {
      await page.keyboard.press('Tab');
      forward.add(await focusedName());
    }
    // Many distinct stops (a trap would repeat one element) and focus never falls back to the body.
    expect(forward.size).toBeGreaterThan(5);
    expect(forward.has('(body)')).toBe(false);
    for (let step = 0; step < 3; step += 1) await page.keyboard.press('Shift+Tab');
    expect(await focusedName()).not.toBe('(body)');
  });
});
