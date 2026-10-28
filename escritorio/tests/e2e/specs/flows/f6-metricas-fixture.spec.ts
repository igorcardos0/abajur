// F6 (PLANO §13, fluxo 6): as métricas de uma fixture batem com o esperado.
import { feedFixture } from '../../helpers/feed.ts';
import { expect, test } from '../../helpers/fixtures.ts';

test.describe('F6: metrics of a fixture', () => {
  test.fixme(
    'F6 - métricas de fixture batem com o esperado',
    {
      annotation: {
        type: 'fixme',
        description:
          'aguarda a ingestão com banco (O1-DA-01 + O2-BE-03) e a tela de métricas (O2-FE-02)',
      },
    },
    async ({ desktop }) => {
      const { page } = desktop;
      // Steps:
      // 1. Ingest tests/fixtures/events/landing-pequena.jsonl completely.
      await feedFixture(desktop, 'landing-pequena');
      // 2. Open the metrics screen.
      await page.getByRole('link', { name: 'Métricas' }).click();
      // 3. Compare what the screen shows with tests/fixtures/events/landing-pequena.expected.json (the
      //    ground truth: events, tool calls, errors, agents, sessions). Read the expected file in the test
      //    and assert each aggregate by its accessible name; never hard-code numbers copied from the screen.
      await expect(page.getByRole('region', { name: 'Resumo' })).toBeVisible();
      // 4. Repeat with produto-medio and com-erro-e-correcao: the error count of the latter must be > 0.
    },
  );
});
