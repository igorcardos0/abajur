import type { Scenario } from '../model.ts';
import { landingPequena } from './landing-pequena.ts';
import { produtoMedio } from './produto-medio.ts';
import { comErroECorrecao } from './com-erro-e-correcao.ts';

export const SCENARIOS: readonly Scenario[] = [landingPequena, produtoMedio, comErroECorrecao];

export function scenarioByName(name: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.name === name);
}
