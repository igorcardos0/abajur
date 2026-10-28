// F4 (PLANO §13, fluxo 4): novo projeto hospedado -> pergunta respondida no app -> permissão aprovada.
import { expect, test } from '../../helpers/fixtures.ts';

test.describe('F4: hosted project, question and permission', () => {
  test.fixme(
    'F4 - novo projeto hospedado -> pergunta -> permissão',
    {
      annotation: {
        type: 'fixme',
        description:
          'aguarda o host de sessões do Agent SDK (O2-BE-03, SDK mockado) e a UI do console (O2-FE-02)',
      },
    },
    async ({ desktop }) => {
      const { page } = desktop;
      // Steps (Agent SDK mocked in the session host; temporary folder as the project directory):
      // 1. "Novo projeto": choose a temporary folder, access level and permission mode, write the prompt.
      await page.getByRole('button', { name: 'Novo projeto' }).click();
      // 2. The hosted session starts; its events feed the same pipeline as external sessions.
      await expect(page.getByTestId('session-console')).toBeVisible();
      // 3. The mocked SDK asks a question (canUseTool -> AskUserQuestion): the console shows it; answer it.
      await page.getByRole('radio', { name: 'Opção A' }).check();
      await page.getByRole('button', { name: 'Responder' }).click();
      // 4. The mocked SDK requests a permission (Bash): the console shows the command; approve it.
      await page.getByRole('button', { name: 'Aprovar' }).click();
      // 5. The session proceeds and the console shows the result of the approved tool.
      await expect(page.getByTestId('session-console')).toContainText('Concluído');
    },
  );
});
