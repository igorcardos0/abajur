// Gate O3 (docs/seguranca/gate-o3.md, "CSP efetiva"): the Content-Security-Policy of the production renderer is
// really enforced. Eval, injected inline code, inline handlers and remote resources are blocked; the app's own
// scripts and styles load without a single violation.
import { expectNoCspViolations, readCspReports, readCspViolations } from '../../helpers/csp.ts';
import { expect, test } from '../../helpers/fixtures.ts';
import { waitForHydration } from '../../helpers/launch.ts';

/** Directive name -> sources, from a serialized policy. */
function parsePolicy(policy: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name !== undefined && name !== '') directives.set(name, sources);
  }
  return directives;
}

test.describe('CSP', () => {
  test('the document header: no unsafe-eval/unsafe-inline, scripts allowed by sha256, closed directives', async ({
    desktop,
  }) => {
    const header = await desktop.page.evaluate(async () => {
      const response = await fetch(location.href, { method: 'HEAD' });
      return response.headers.get('content-security-policy') ?? '';
    });
    expect(header).not.toBe('');
    expect(header).not.toContain("'unsafe-eval'");

    const policy = parsePolicy(header);
    const scriptSrc = policy.get('script-src') ?? [];
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc.some((source) => source.startsWith("'sha256-"))).toBe(true);
    expect(policy.get('style-src') ?? []).not.toContain("'unsafe-inline'");

    expect(policy.get('default-src')).toEqual(["'self'"]);
    expect(policy.get('connect-src')).toEqual(["'self'"]);
    expect(policy.get('object-src')).toEqual(["'none'"]);
    expect(policy.get('base-uri')).toEqual(["'none'"]);
    expect(policy.get('form-action')).toEqual(["'none'"]);
    expect(policy.get('frame-src')).toEqual(["'none'"]);
    expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
    expect(policy.get('script-src-attr')).toEqual(["'none'"]);
  });

  test('Trusted Types run in report-only mode (header present, nothing blocked)', async ({
    desktop,
  }) => {
    const reportOnly = await desktop.page.evaluate(async () => {
      const response = await fetch(location.href, { method: 'HEAD' });
      return response.headers.get('content-security-policy-report-only') ?? '';
    });
    expect(reportOnly).toBe("require-trusted-types-for 'script'");
  });

  test('the app loads with zero enforced CSP violations', async ({ desktop }) => {
    await waitForHydration(desktop.page);
    await expectNoCspViolations(desktop.page, desktop.consoleLines);
  });

  test('eval() and new Function() throw EvalError and raise a violation', async ({ desktop }) => {
    const { page } = desktop;
    // Run in a later task (setTimeout): code evaluated through the DevTools protocol, which is how
    // page.evaluate works, is exempt from the CSP eval check while the evaluation lasts.
    const outcome = await page.evaluate(
      () =>
        new Promise<{ eval: string; fn: string }>((resolve) => {
          setTimeout(() => {
            const describe = (error: unknown): string =>
              error instanceof Error ? error.name : String(error);
            let evalResult = '';
            let fnResult = '';
            try {
              evalResult = `executed: ${String(eval('1'))}`;
            } catch (error) {
              evalResult = describe(error);
            }
            try {
              // Deliberate: the CSP must stop the Function constructor, a constant string is evaluated.
              // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call
              fnResult = `executed: ${String(new Function('return 1')())}`;
            } catch (error) {
              fnResult = describe(error);
            }
            resolve({ eval: evalResult, fn: fnResult });
          }, 0);
        }),
    );
    expect(outcome).toEqual({ eval: 'EvalError', fn: 'EvalError' });

    const violations = await readCspViolations(page);
    expect(violations.some((violation) => violation.blocked === 'eval')).toBe(true);
  });

  test('an injected inline <script> does not run and raises a violation', async ({ desktop }) => {
    const { page } = desktop;
    await page.evaluate(() => {
      const script = document.createElement('script');
      script.textContent = 'window.__inlineScriptRan = true;';
      document.head.append(script);
    });
    await expect
      .poll(async () => (await readCspViolations(page)).map((violation) => violation.directive))
      .toContain('script-src-elem');
    expect(await page.evaluate(() => window.__inlineScriptRan === true)).toBe(false);
  });

  test('an inline event handler attribute does not run (script-src-attr none)', async ({
    desktop,
  }) => {
    const { page } = desktop;
    await page.evaluate(() => {
      const holder = document.createElement('div');
      // Parsed by the HTML parser, as an XSS payload would be. Trusted Types is report-only: it only reports.
      holder.innerHTML = '<button id="xss" onclick="window.__handlerRan = true">x</button>';
      document.body.append(holder);
    });
    await page.locator('#xss').click();
    await expect
      .poll(async () => (await readCspViolations(page)).map((violation) => violation.directive))
      .toContain('script-src-attr');
    expect(await page.evaluate(() => window.__handlerRan === true)).toBe(false);
  });

  test('a remote image is blocked and raises a violation', async ({ desktop }) => {
    const { page } = desktop;
    await page.evaluate(() => {
      const image = document.createElement('img');
      image.src = 'https://example.com/tracking.png';
      document.body.append(image);
    });
    await expect
      .poll(async () =>
        (await readCspViolations(page)).some(
          (violation) =>
            violation.directive === 'img-src' &&
            violation.blocked.startsWith('https://example.com'),
        ),
      )
      .toBe(true);
  });

  test('fetch to a remote host is blocked', async ({ desktop }) => {
    const outcome = await desktop.page.evaluate(async () => {
      try {
        const response = await fetch('https://example.com/');
        return `status ${String(response.status)}`;
      } catch (error) {
        return error instanceof Error ? error.name : String(error);
      }
    });
    expect(outcome).toBe('TypeError');
    await expect
      .poll(async () =>
        (await readCspViolations(desktop.page)).some(
          (violation) => violation.directive === 'connect-src',
        ),
      )
      .toBe(true);
  });

  test('Trusted Types reports are informative only (a sink is reported, not blocked)', async ({
    desktop,
  }) => {
    const { page } = desktop;
    const rendered = await page.evaluate(() => {
      const holder = document.createElement('div');
      holder.innerHTML = '<b id="tt">ok</b>';
      document.body.append(holder);
      return holder.querySelector('#tt')?.textContent ?? null;
    });
    expect(rendered).toBe('ok');
    await expect
      .poll(async () => (await readCspReports(page)).map((report) => report.directive))
      .toContain('require-trusted-types-for');
  });

  test('the 404 page loads its inline styles through hashes, without violations', async ({
    desktop,
  }) => {
    const { page } = desktop;
    await page.goto('app://escritorio/nao-existe/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Não encontrado');
    expect(await readCspViolations(page)).toEqual([]);
    // Os estilos foram aplicados (por hash, sem violação): o título saiu do estilo padrão do navegador (32 px, serifa).
    const style = await page.getByRole('heading', { level: 1 }).evaluate((heading) => ({
      fontSize: getComputedStyle(heading).fontSize,
      fontFamily: getComputedStyle(heading).fontFamily,
    }));
    expect(style.fontFamily).not.toMatch(/^"?Times New Roman"?$/);
    expect(style.fontSize).not.toBe('32px');
  });
});
