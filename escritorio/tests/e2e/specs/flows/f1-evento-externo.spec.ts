// F1 (PLANO §13, fluxo 1): evento externo -> o personagem chega à mesa e mostra o balão.
import { feedFixture } from '../../helpers/feed.ts';
import { expect, test } from '../../helpers/fixtures.ts';

test.describe('F1: external event drives a character', () => {
  test.fixme(
    'F1 - evento externo -> personagem chega e mostra balão',
    {
      annotation: {
        type: 'fixme',
        description:
          'aguarda o adaptador de fixtures (O1-FE-01b) e o motor determinístico (O1-FE-01a)',
      },
    },
    async ({ desktop }) => {
      const { page } = desktop;
      // Steps:
      // 1. Launch the app with the office scene (deterministic mode on, fixed clock).
      // 2. Feed tests/fixtures/events/landing-pequena.jsonl through the fixture adapter, paused before the
      //    first tool_start of the front-end lead.
      await feedFixture(desktop, 'landing-pequena');
      // 3. Release the next event: a tool_start (Edit) of the agent "lead-frontend".
      // 4. The character of that agent walks from its spawn point to its desk (wait for the character state
      //    "typing", never for a time).
      await expect(page.getByTestId('agent-lead-frontend')).toHaveAttribute('data-state', 'typing');
      // 5. A speech bubble with the phrase mapped for the tool appears next to the character
      //    (docs/design: dicionário ferramenta -> frase do balão).
      await expect(page.getByTestId('agent-lead-frontend-bubble')).toBeVisible();
      // 6. The bubble disappears after the matching tool_end.
      await expect(page.getByTestId('agent-lead-frontend-bubble')).toBeHidden();
    },
  );
});
