import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildCspManifest } from './csp-manifest.ts';
import { sha256Source } from './inline-hashes.ts';
import { createAppProtocolHandler, type AppProtocolHandler } from './protocol-handler.ts';

const INLINE_SCRIPT = 'self.__next_f.push([0])';
const INDEX_HTML = `<!doctype html><html lang="pt-BR"><head><title>Escritório</title></head><body><h1>Escritório</h1><script>${INLINE_SCRIPT}</script></body></html>`;
const NOT_FOUND_HTML = '<!doctype html><title>404</title><h1 style="display:inline-block">404</h1>';
const SECRET = '{"name":"secret-package","private":true}';

let workspace: string;
let handle: AppProtocolHandler;
const staleDocuments: string[] = [];

function request(url: string, method = 'GET'): Promise<Response> {
  return handle(new Request(url, { method }));
}

beforeAll(async () => {
  // workspace/
  //   package.json   <- must never be reachable
  //   out/           <- root of the export
  workspace = await mkdtemp(path.join(tmpdir(), 'escritorio-protocol-'));
  const root = path.join(workspace, 'out');
  await mkdir(path.join(root, 'agentes'), { recursive: true });
  await mkdir(path.join(root, '_next', 'static'), { recursive: true });
  await writeFile(path.join(workspace, 'package.json'), SECRET);
  await writeFile(path.join(root, 'index.html'), INDEX_HTML);
  await writeFile(path.join(root, 'agentes', 'index.html'), '<!doctype html><h1>Agentes</h1>');
  await writeFile(path.join(root, '404.html'), NOT_FOUND_HTML);
  await writeFile(path.join(root, '_next', 'static', 'app.js'), 'console.log(1)');
  // The manifest is built from the export, as `pnpm build` does (scripts/csp-manifest.ts).
  const cspManifest = await buildCspManifest(root);
  handle = createAppProtocolHandler({
    rootDir: root,
    cspManifest,
    onStaleManifest: (key) => staleDocuments.push(key),
  });
});

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true });
});

describe('createAppProtocolHandler', () => {
  it('serves / as index.html with the CSP holding the hash of its inline script', async () => {
    const response = await request('app://escritorio/');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await response.text()).toBe(INDEX_HTML);
    const csp = response.headers.get('content-security-policy') ?? '';
    expect(csp).toContain(`script-src 'self' ${sha256Source(INLINE_SCRIPT)}`);
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('maps /route/ and /route to route/index.html', async () => {
    for (const url of ['app://escritorio/agentes/', 'app://escritorio/agentes']) {
      const response = await request(url);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('Agentes');
    }
  });

  it('serves assets with their content type and the base CSP', async () => {
    const response = await request('app://escritorio/_next/static/app.js');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self';");
  });

  it('answers HEAD without a body', async () => {
    const response = await request('app://escritorio/', 'HEAD');
    expect(response.status).toBe(200);
    expect(response.body).toBeNull();
    expect(response.headers.get('content-length')).toBe(String(Buffer.byteLength(INDEX_HTML)));
  });

  it('answers 404 with the export 404 page, its style attribute allowed by hash', async () => {
    const response = await request('app://escritorio/nao-existe/');
    expect(response.status).toBe(404);
    expect(await response.text()).toBe(NOT_FOUND_HTML);
    expect(response.headers.get('content-security-policy')).toContain(
      `style-src-attr 'unsafe-hashes' ${sha256Source('display:inline-block')}`,
    );
  });

  it.each([
    'app://escritorio/..%2fpackage.json',
    'app://escritorio/..%2f..%2fpackage.json',
    'app://escritorio/%2e%2e/package.json',
    'app://escritorio/..%5cpackage.json',
    'app://escritorio/%5c..%5cpackage.json',
    'app://escritorio/_next/..%2f..%2f..%2fpackage.json',
    'app://escritorio/C:%5CWindows%5Cwin.ini',
    'app://escritorio/%2fetc%2fpasswd',
  ])('does not leak files outside the root: %s', async (url) => {
    const response = await request(url);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await response.text()).not.toContain('secret-package');
  });

  it.each([
    'app://escritorio/index.exe',
    'app://escritorio/.env',
    'app://escritorio/dados.db',
    'app://escritorio/_next/static/app.js.map',
    'app://escritorio/%252e%252e/package.json',
  ])('SEC-026: serves nothing outside the MIME allowlist: %s', async (url) => {
    await writeFile(path.join(workspace, 'out', 'index.exe'), 'MZ-secret-package');
    await writeFile(path.join(workspace, 'out', '.env'), 'TOKEN=secret-package');
    await writeFile(path.join(workspace, 'out', 'dados.db'), 'secret-package');
    await writeFile(path.join(workspace, 'out', '_next', 'static', 'app.js.map'), 'secret-package');
    const response = await request(url);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await response.text()).not.toContain('secret-package');
  });

  it('SR-083: refuses a foreign initiator, answers the page itself and top-level loads', async () => {
    const withHeaders = (headers: Record<string, string>) =>
      handle(new Request('app://escritorio/', { headers }));
    for (const headers of [
      { 'Sec-Fetch-Site': 'cross-site' },
      { 'Sec-Fetch-Site': 'same-site' },
      { Origin: 'https://example.com' },
      { Origin: 'null' },
    ]) {
      expect((await withHeaders(headers)).status).toBe(403);
    }
    for (const headers of [
      {},
      { 'Sec-Fetch-Site': 'same-origin' },
      { 'Sec-Fetch-Site': 'none' },
      { Origin: 'app://escritorio' },
    ]) {
      expect((await withHeaders(headers)).status).toBe(200);
    }
  });

  it('rejects other hosts and other schemes', async () => {
    expect((await request('app://other/index.html')).status).toBe(404);
    expect((await request('https://escritorio/index.html')).status).toBe(404);
  });

  it('rejects methods other than GET and HEAD', async () => {
    const response = await request('app://escritorio/', 'POST');
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
  });

  it('sends Trusted Types in report-only on every response', async () => {
    const response = await request('app://escritorio/');
    expect(response.headers.get('content-security-policy-report-only')).toBe(
      "require-trusted-types-for 'script'",
    );
  });

  it('never allows inline code added after the build; it reports the stale manifest', async () => {
    expect(staleDocuments).toEqual([]);
    const root = path.join(workspace, 'out');
    await writeFile(
      path.join(root, 'agentes', 'index.html'),
      '<!doctype html><script>injected()</script>',
    );
    const response = await request('app://escritorio/agentes/');
    const csp = response.headers.get('content-security-policy') ?? '';
    expect(csp).not.toContain(sha256Source('injected()'));
    expect(csp).toContain("script-src 'self';");
    expect(staleDocuments).toEqual(['agentes/index.html']);
    // Reported once per change, not on every request.
    await request('app://escritorio/agentes/');
    expect(staleDocuments).toHaveLength(1);
  });

  it('gives an HTML file missing from the manifest the base policy', async () => {
    const root = path.join(workspace, 'out');
    await writeFile(path.join(root, 'novo.html'), '<!doctype html><script>x()</script>');
    const response = await request('app://escritorio/novo.html');
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self';");
    expect(staleDocuments).toContain('novo.html');
  });
});
