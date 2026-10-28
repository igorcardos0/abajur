// axe-core helper for component tests (RNF-10, "axe sem violações serious/critical nos painéis").
import axe from 'axe-core';

export interface AxeSummary {
  readonly id: string;
  readonly impact: string | null | undefined;
  readonly help: string;
  readonly nodes: readonly string[];
}

/**
 * Runs axe on a rendered container and returns the serious/critical violations (empty = pass).
 * jsdom has no layout, so `color-contrast` cannot be computed: contrast is covered by the token pairs
 * (packages/design-tokens `contrast-pairs.json`) and by the E2E suite in a real browser.
 */
export async function seriousViolations(container: Element): Promise<AxeSummary[]> {
  const results = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false } },
    resultTypes: ['violations'],
  });
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => n.html),
    }));
}
