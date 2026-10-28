// F2 (PLANO §13, fluxo 2): mensagem a um agente externo é entregue.
import { feedFixture } from '../../helpers/feed.ts';
import { expect, test } from '../../helpers/fixtures.ts';

test.describe('F2: message to an external agent', () => {
  test.fixme(
    'F2 - mensagem a agente externo entregue',
    {
      annotation: {
        type: 'fixme',
        description:
          'aguarda o servidor de controle e a mailbox (O2-BE-03) e a UI de mensagem (O2-FE-02)',
      },
    },
    async ({ desktop }) => {
      const { page } = desktop;
      // Steps:
      // 1. App running with an external session in progress (fixture produto-medio, live position at an
      //    agent_start of "lead-backend").
      await feedFixture(desktop, 'produto-medio');
      // 2. Open the agent panel of "lead-backend" and type a message in the composer.
      await page.getByTestId('agent-lead-backend').click();
      await page.getByRole('textbox', { name: 'Mensagem' }).fill('Prioriza o endpoint de pedidos.');
      await page.getByRole('button', { name: 'Enviar' }).click();
      // 3. The message shows as "na fila" (mailbox of the control server).
      await expect(page.getByTestId('message-status')).toHaveText('Na fila');
      // 4. The hook of the next PreToolUse of that agent consumes the mailbox: the status becomes "Entregue"
      //    and the user_action event "message_delivered" appears in the agent timeline.
      await expect(page.getByTestId('message-status')).toHaveText('Entregue');
    },
  );
});
