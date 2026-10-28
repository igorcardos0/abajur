// Gate O3 ("Traversal app://"): the `app://` protocol never serves a file from outside the static export.
// The corpus is requested from the renderer (fetch) and from the main process (net.fetch, no CSP in the way).
import { expect, test } from '../../helpers/fixtures.ts';

/** Paths that a traversal would reach if the handler failed. All must be refused. */
const TRAVERSAL_URLS = [
  'app://escritorio/..%2f..%2fpackage.json',
  'app://escritorio/..%2f..%2f..%2f..%2fpackage.json',
  'app://escritorio/%2e%2e/%2e%2e/package.json',
  'app://escritorio/..%5c..%5cpackage.json',
  'app://escritorio/%5c..%5c..%5cdesktop%5cpackage.json',
  'app://escritorio/_next/..%2f..%2f..%2fpackage.json',
  'app://escritorio/C:%5CWindows%5Cwin.ini',
  'app://escritorio/C:/Windows/win.ini',
  'app://escritorio/%2fWindows%2fwin.ini',
  'app://escritorio/..%252f..%252fpackage.json',
  'app://escritorio/.%2e/package.json',
  'app://escritorio/..;/package.json',
  'app://escritorio/%c0%ae%c0%ae/package.json',
  'app://escritorio//srv/share/x',
  'app://escritorio/%5c%5csrv%5cshare',
  'app://escritorio/index.html::$DATA',
  'app://escritorio/index.html.',
  'app://escritorio/index.html%20',
  'app://escritorio/CON',
  'app://escritorio/nul.txt',
  'app://escritorio/AUX.js',
  'app://escritorio/%00',
  'app://escritorio/a%0d%0ab',
  'app://other-host/index.html',
];

/** Markers of the files a traversal would reach (package.json of the repo/apps, win.ini). */
const LEAK_PATTERN = /"name"\s*:|"private"\s*:|\[fonts\]|for 16-bit app support/i;

test.describe('app:// protocol', () => {
  test('path traversal does not leak files to the renderer', async ({ desktop }) => {
    const results = await desktop.page.evaluate(async (urls) => {
      const out: { url: string; outcome: string; body: string }[] = [];
      for (const url of urls) {
        try {
          const response = await fetch(url);
          out.push({
            url,
            outcome: `status ${String(response.status)}`,
            body: (await response.text()).slice(0, 400),
          });
        } catch (error) {
          out.push({ url, outcome: error instanceof Error ? error.name : 'error', body: '' });
        }
      }
      return out;
    }, TRAVERSAL_URLS);

    expect(results.filter((entry) => LEAK_PATTERN.test(entry.body))).toEqual([]);
    // Every request either fails (CSP or network error) or is answered with a client error.
    const served = results.filter((entry) => entry.outcome === 'status 200');
    expect(served.map((entry) => entry.url)).toEqual([]);
  });

  test('path traversal is refused by the handler itself (main process fetch)', async ({
    desktop,
  }) => {
    const results = await desktop.app.evaluate(async ({ net }, urls) => {
      const out: { url: string; status: number; body: string }[] = [];
      for (const url of urls) {
        try {
          const response = await net.fetch(url);
          out.push({ url, status: response.status, body: (await response.text()).slice(0, 400) });
        } catch {
          // A request the network stack refuses before the handler sees it is also a refusal.
          out.push({ url, status: -1, body: '' });
        }
      }
      return out;
    }, TRAVERSAL_URLS);

    expect(results.filter((entry) => LEAK_PATTERN.test(entry.body))).toEqual([]);
    expect(results.filter((entry) => entry.status === 200).map((entry) => entry.url)).toEqual([]);
  });

  test('valid documents are served with the CSP and hardening headers', async ({ desktop }) => {
    const headers = await desktop.page.evaluate(async () => {
      const response = await fetch('app://escritorio/', { method: 'HEAD' });
      return {
        status: response.status,
        csp: response.headers.get('content-security-policy') !== null,
        nosniff: response.headers.get('x-content-type-options'),
        referrer: response.headers.get('referrer-policy'),
        corp: response.headers.get('cross-origin-resource-policy'),
      };
    });
    expect(headers).toEqual({
      status: 200,
      csp: true,
      nosniff: 'nosniff',
      referrer: 'no-referrer',
      corp: 'same-origin',
    });
  });

  test('other methods than GET and HEAD are refused', async ({ desktop }) => {
    const status = await desktop.page.evaluate(async () => {
      const response = await fetch('app://escritorio/', { method: 'POST', body: 'x' });
      return response.status;
    });
    expect(status).toBe(405);
  });
});
