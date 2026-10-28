// QA-105 (O3-CORR ciclo 2): CPU/time budgets of the core tests (ReDoS SR-062/SR-071, cardinality SEC-006).
// The exact budgets are a MEASUREMENT: they run in `pnpm --filter @escritorio/core test:budget` (vitest `--mode
// budget`, CORE_BUDGET_RUN=1), on a quiet machine (the test window), and that number is the one recorded. The
// ordinary `pnpm test` runs the same work and only fails on a catastrophic regression (10x the budget: a quadratic or
// worse blow-up is 100x+), because on a loaded machine the same code measured 125 ms and 203 ms in a row against a
// 200 ms budget (QA-105). Every measured value is printed in both modes.
import { expect } from 'vitest';

/** `true` under `vitest run --mode budget` (vitest.config.ts sets CORE_BUDGET_RUN). */
export const BUDGET_RUN = process.env.CORE_BUDGET_RUN === '1';

/** Factor of the sentinel of the ordinary run. */
export const SENTINEL_FACTOR = 10;

/** Asserts `ms <= budgetMs` in the budget run, `ms <= 10 * budgetMs` otherwise. */
export function expectWithinBudget(ms: number, budgetMs: number, label: string): void {
  const limit = BUDGET_RUN ? budgetMs : budgetMs * SENTINEL_FACTOR;
  if (!BUDGET_RUN && ms > budgetMs) {
    process.stdout.write(
      `[orçamento] ${label}: ${ms.toFixed(1)} ms acima de ${String(budgetMs)} ms (só a janela de medição reprova; sentinela ${String(limit)} ms)\n`,
    );
  }
  expect(ms, `${label} (${BUDGET_RUN ? 'orçamento' : 'sentinela'} ${String(limit)} ms)`).toBeLessThanOrEqual(limit);
}
