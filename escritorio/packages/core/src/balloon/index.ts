// Public API of src/balloon (O1-BE-02a.3): phase + tool + target -> balloon phrase of docs/design/ux/baloes.json.
import type { BalloonBudget, BalloonInput, BalloonOutput } from '../ports.ts';
import { balloonDictionary } from './dictionary.ts';
import { createBalloonMapper } from './mapper.ts';

export { BALLOONS_VERSION } from './dictionary.ts';
export type { BalloonDictionary } from './dictionary.ts';

const mapper = createBalloonMapper(balloonDictionary);

/**
 * Turns what an agent is doing into the balloon of the scene (budget 28 code points, default) or of the accessible
 * list and the agent panel (budget 60). Deterministic, pure and total: it never throws for a valid phase, never
 * exceeds the budget and never shows command arguments, search text, questions, URL paths/queries, names outside the
 * team catalog or anything carrying a `[REDACTED:` marker (baloes.md §2).
 */
export function balloonFor(input: BalloonInput, budget: BalloonBudget = 28): BalloonOutput {
  return mapper(input, budget);
}
