// Skeleton of the visual regression of the isometric office scene (PixiJS canvas) and of the panels.
// All tests are fixme until the engine has a deterministic mode (fixed clock, seeded randomness, frozen
// animations): without it, no two frames are equal and a baseline would only create noise.
import { expect, test } from '../../helpers/fixtures.ts';
import { feedFixture } from '../../helpers/feed.ts';
import { setContentSize } from '../../helpers/window.ts';

const AWAITS_DETERMINISTIC_MODE = {
  annotation: { type: 'fixme', description: 'aguarda modo determinístico do motor (O1-FE-01a)' },
} as const;

test.describe('visual: office scene', () => {
  test.fixme('empty office at a fixed clock', AWAITS_DETERMINISTIC_MODE, async ({ desktop }) => {
    const { app, page } = desktop;
    await setContentSize(app);
    // TODO(O1-FE-01a): enable the deterministic mode (fixed clock, seed, no ambient animation), e.g. through
    // an env var handed to launchApp({ env }) or a query parameter.
    await expect(page.getByTestId('office-canvas')).toHaveScreenshot('office-empty.png', {
      // Dynamic content is masked, never ignored: the clock and the day/night light follow the wall clock.
      mask: [page.getByTestId('office-clock')],
    });
  });

  test.fixme(
    'agent with a speech bubble after an external event',
    AWAITS_DETERMINISTIC_MODE,
    async ({ desktop }) => {
      const { app, page } = desktop;
      await setContentSize(app);
      await feedFixture(desktop, 'landing-pequena');
      await expect(page.getByTestId('office-canvas')).toHaveScreenshot('office-agent-bubble.png', {
        mask: [page.getByTestId('office-clock')],
      });
    },
  );

  test.fixme('agent panel open', AWAITS_DETERMINISTIC_MODE, async ({ desktop }) => {
    const { app, page } = desktop;
    await setContentSize(app);
    await feedFixture(desktop, 'produto-medio');
    await page.getByTestId('agent-front-end').click();
    await expect(page).toHaveScreenshot('agent-panel.png', {
      mask: [page.getByTestId('office-clock'), page.getByTestId('agent-panel-timestamps')],
    });
  });

  test.fixme('replay screen paused on a marker', AWAITS_DETERMINISTIC_MODE, async ({ desktop }) => {
    const { app, page } = desktop;
    await setContentSize(app);
    await feedFixture(desktop, 'com-erro-e-correcao');
    await expect(page).toHaveScreenshot('replay-paused.png', {
      mask: [page.getByTestId('replay-elapsed')],
    });
  });
});
