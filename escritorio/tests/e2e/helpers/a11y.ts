// Accessibility checks with axe-core, injected into the Electron renderer by @axe-core/playwright.
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** WCAG 2.2 level A and AA rules (axe-core 4.14 ships the 2.2 AA rules under these tags). */
export const WCAG_22_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;

/** Impacts that fail a test. minor/moderate violations are reported but do not fail (policy of the plan). */
const BLOCKING_IMPACTS = new Set(['serious', 'critical']);

export interface AxeScope {
  /** CSS selectors the scan is limited to (default: the whole document). */
  readonly include?: readonly string[];
  /** CSS selectors left out of the scan (document why next to the call). */
  readonly exclude?: readonly string[];
  /** Rule ids to disable (document why next to the call; prefer `exclude`). */
  readonly disableRules?: readonly string[];
}

export interface AxeViolationSummary {
  readonly id: string;
  readonly impact: string;
  readonly help: string;
  readonly helpUrl: string;
  readonly nodes: readonly string[];
}

/** Runs axe with the WCAG 2.2 AA tags and returns every violation (any impact), summarised. */
export async function scanWithAxe(
  page: Page,
  scope: AxeScope = {},
): Promise<AxeViolationSummary[]> {
  // Legacy mode (axe.run in the page, same-origin frames only): the default mode finishes the run in a blank
  // page opened with context.newPage(), which Electron does not support (Target.createTarget: Not supported).
  // The app has no cross-origin frames (CSP frame-src 'none'), so nothing is lost.
  // Wait (by state, never by time) for the finite CSS transitions/animations to settle: a panel that is still fading in
  // blends its colours with the background and axe reports a contrast that no user sees in the steady state (seen once
  // on `.bg-button-danger-bg` right after the agent panel opened). Looping animations are ignored.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          animation.playState !== 'running' ||
          animation.effect?.getComputedTiming().iterations === Infinity,
      ),
  );
  let builder = new AxeBuilder({ page }).setLegacyMode().withTags([...WCAG_22_AA_TAGS]);
  for (const selector of scope.include ?? []) builder = builder.include(selector);
  for (const selector of scope.exclude ?? []) builder = builder.exclude(selector);
  if (scope.disableRules !== undefined && scope.disableRules.length > 0) {
    builder = builder.disableRules([...scope.disableRules]);
  }
  const results = await builder.analyze();
  return results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact ?? 'unknown',
    help: violation.help,
    helpUrl: violation.helpUrl,
    nodes: violation.nodes.map((node) => node.target.join(' ')),
  }));
}

/**
 * Fails when axe finds a serious or critical violation (WCAG 2.2 A/AA). Lesser violations are returned so
 * the caller can attach them to the report.
 */
export async function expectNoSeriousViolations(
  page: Page,
  scope: AxeScope = {},
): Promise<AxeViolationSummary[]> {
  const violations = await scanWithAxe(page, scope);
  const blocking = violations.filter((violation) => BLOCKING_IMPACTS.has(violation.impact));
  expect(
    blocking,
    `serious/critical accessibility violations:\n${JSON.stringify(blocking, null, 2)}`,
  ).toEqual([]);
  return violations;
}
