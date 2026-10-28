// F3 (PLANO §13, fluxo 3): pausar, retomar e parar um agente.
import { feedFixture } from '../../helpers/feed.ts';
import { expect, test } from '../../helpers/fixtures.ts';

test.describe('F3: pause, resume and stop', () => {
  test.fixme(
    'F3 - pausar, retomar e parar',
    {
      annotation: {
        type: 'fixme',
        description:
          'aguarda o servidor de controle (pausa com timeout, parada) em O2-BE-03 e a UI em O2-FE-02',
      },
    },
    async ({ desktop }) => {
      const { page } = desktop;
      // Steps:
      // 1. App running with an agent working (fixture com-erro-e-correcao).
      await feedFixture(desktop, 'com-erro-e-correcao');
      await page.getByTestId('agent-lead-qa').click();
      // 2. Pause: the character stops and the panel shows "Pausado"; the control server holds the next hook
      //    call (with the timeout warning described in the UX spec).
      await page.getByRole('button', { name: 'Pausar' }).click();
      await expect(page.getByTestId('agent-lead-qa')).toHaveAttribute('data-state', 'paused');
      // 3. Resume: the held hook is released, the character goes back to work.
      await page.getByRole('button', { name: 'Retomar' }).click();
      await expect(page.getByTestId('agent-lead-qa')).not.toHaveAttribute('data-state', 'paused');
      // 4. Stop: the confirmation dialog appears (focus trapped, Esc cancels); confirming stops the agent
      //    and the state becomes "Parado" (event stop_agent).
      await page.getByRole('button', { name: 'Parar' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();
      await expect(page.getByTestId('agent-lead-qa')).toHaveAttribute('data-state', 'stopped');
    },
  );
});
