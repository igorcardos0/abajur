// F5 (PLANO §13, fluxo 5): replay com seek.
import { feedFixture } from '../../helpers/feed.ts';
import { expect, test } from '../../helpers/fixtures.ts';

test.describe('F5: replay with seek', () => {
  test.fixme(
    'F5 - replay com seek',
    {
      annotation: {
        type: 'fixme',
        description:
          'aguarda o modo determinístico do motor (O1-FE-01a) e a tela de replay com fixtures (O1-FE-01b)',
      },
    },
    async ({ desktop }) => {
      const { page } = desktop;
      // Steps:
      // 1. Load a finished run (fixture com-erro-e-correcao) and open its replay.
      await feedFixture(desktop, 'com-erro-e-correcao');
      await page.getByRole('link', { name: 'Replay' }).click();
      // 2. Play at 1x, then at 4x: the scene advances (compare the elapsed-time label, not wall time).
      await page.getByRole('button', { name: 'Reproduzir' }).click();
      // 3. Pause, then click the first "erro" marker on the timeline: the scene seeks to that event and the
      //    agent that failed shows the error state.
      await page.getByRole('button', { name: 'Pausar' }).click();
      await page
        .getByRole('button', { name: /Marcador: erro/ })
        .first()
        .click();
      await expect(page.getByTestId('replay-elapsed')).not.toHaveText('00:00');
      // 4. Seeking back to the start restores the initial scene (same state as before playing).
      await page.getByRole('slider', { name: 'Linha do tempo' }).press('Home');
      await expect(page.getByTestId('replay-elapsed')).toHaveText('00:00');
    },
  );
});
