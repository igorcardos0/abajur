// Accessibility of the current placeholder page: axe-core (WCAG 2.2 A/AA) plus the structural basics that
// axe cannot judge alone (language, title, landmarks, keyboard order). Extend with one test per screen/state
// as the real UI arrives (ondas 3 e 4).
import { expectNoSeriousViolations, scanWithAxe } from '../../helpers/a11y.ts';
import { expect, test } from '../../helpers/fixtures.ts';

test.describe('a11y: placeholder page', () => {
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
    await expect(page).toHaveTitle('Escritório');
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });

  test('keyboard: the page has no trap and no focusable element it should not have', async ({
    desktop,
  }) => {
    const { page } = desktop;
    // The placeholder has nothing interactive: Tab must leave the document without ever landing on a
    // non-interactive element, and Shift+Tab must come back the same way.
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => document.activeElement?.tagName ?? null);
    expect(['BODY', 'HTML', null]).toContain(focused);
    await page.keyboard.press('Shift+Tab');
    const back = await page.evaluate(() => document.activeElement?.tagName ?? null);
    expect(['BODY', 'HTML', null]).toContain(back);
  });
});
