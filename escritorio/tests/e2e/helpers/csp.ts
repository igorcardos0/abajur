// Recording and assertion of Content-Security-Policy violations seen by the renderer.
import { expect, type Page } from '@playwright/test';

export interface CspViolation {
  readonly directive: string;
  readonly blocked: string;
  readonly sample: string;
}

declare global {
  interface Window {
    /** Enforced CSP violations (something was blocked). */
    __cspViolations?: CspViolation[];
    /** Report-only violations (Trusted Types): informative, nothing was blocked. */
    __cspReports?: CspViolation[];
  }
}

/**
 * Records `securitypolicyviolation` events from the very first byte of every document of the page, enforced
 * and report-only apart. Reload the page afterwards to observe a full load (`launchApp` does).
 */
export async function installCspRecorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    window.__cspReports = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      const entry = {
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        sample: event.sample,
      };
      if (event.disposition === 'report') window.__cspReports?.push(entry);
      else window.__cspViolations?.push(entry);
    });
  });
}

/** Enforced violations recorded in the current document. */
export async function readCspViolations(page: Page): Promise<CspViolation[]> {
  return page.evaluate(() => window.__cspViolations ?? []);
}

/** Report-only violations (Trusted Types) recorded in the current document. */
export async function readCspReports(page: Page): Promise<CspViolation[]> {
  return page.evaluate(() => window.__cspReports ?? []);
}

/**
 * Fails when the CSP blocked something in the current document, or when the console shows an enforced CSP
 * error (report-only lines are ignored: they block nothing). Pass the console lines collected by the
 * fixture (`AppHandle.consoleLines`).
 */
export async function expectNoCspViolations(
  page: Page,
  consoleLines: readonly string[] = [],
): Promise<void> {
  expect(await readCspViolations(page), 'enforced CSP violations').toEqual([]);
  const consoleErrors = consoleLines.filter(
    (line) => /content security policy/i.test(line) && !line.includes('[Report Only]'),
  );
  expect(consoleErrors, 'enforced CSP errors in the console').toEqual([]);
}
