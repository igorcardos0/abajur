// Visual regression of the placeholder page (the only screen that exists today).
//
// Baselines: specs/visual/placeholder.visual.spec.ts-snapshots/<name>-<platform>.png (one per platform).
// - Generate/update with `pnpm --filter @escritorio/e2e test:update-snapshots`, in the same environment as CI.
// - Look at every new or changed baseline before committing it; never accept a diff you did not read.
// - Tolerance: playwright.config.ts (maxDiffPixelRatio 0.001, animations disabled, caret hidden).
// - The window is resized to a fixed content size, so the image does not depend on the screen.
import { expect, test } from '../../helpers/fixtures.ts';
import { waitForHydration } from '../../helpers/launch.ts';
import { setContentSize } from '../../helpers/window.ts';

test.describe('visual: placeholder page', () => {
  test('full window matches the baseline', async ({ desktop }) => {
    const { app, page } = desktop;
    await setContentSize(app);
    await waitForHydration(page);
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await expect(page).toHaveScreenshot('placeholder.png', {
      // Nothing on this page is dynamic. When a clock, an avatar or a carousel appears, mask it here:
      // mask: [page.getByTestId('clock')],
      mask: [],
    });
  });
});
