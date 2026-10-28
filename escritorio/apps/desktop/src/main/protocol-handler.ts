// Handler of `protocol.handle('app', ...)`: serves the static export from disk. It does not import `electron`
// (it only uses the standard Request/Response), so it is tested with Vitest against a temporary directory.
//
// Every response carries the CSP. An HTML document gets the hashes of its inline scripts and styles from the
// CSP manifest generated at build time (ADR-009 REC-16, csp-manifest.ts); a document missing from the
// manifest gets the base policy (inline code blocked). The handler also hashes the HTML it serves, only to
// warn when the manifest is stale ("run pnpm build"); that never allows anything.
// (Electron 45: `webRequest.onHeadersReceived` also sees app:// responses, but the header is produced here,
// next to the document, so the policy is decided in one place.)
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { APP_HOST, APP_SCHEME } from './app-protocol.ts';
import { buildProductionCsp, TRUSTED_TYPES_REPORT_ONLY } from './csp.ts';
import { documentKey, sameHashes, type CspManifest } from './csp-manifest.ts';
import { collectInlineHashes } from './inline-hashes.ts';
import { contentTypeFor } from './mime.ts';
import { resolveAppPath } from './resolve-app-path.ts';

export interface AppProtocolHandlerOptions {
  /** Root of the static export (apps/web/out, or resources/renderer when packaged). */
  readonly rootDir: string;
  /** Hashes of the inline code of each HTML document, generated at build time. */
  readonly cspManifest: CspManifest;
  /** Only host served. Defaults to APP_HOST. */
  readonly host?: string;
  /** Called once per document whose content no longer matches the manifest. Defaults to console.warn. */
  readonly onStaleManifest?: (documentKey: string) => void;
}

export type AppProtocolHandler = (request: Request) => Promise<Response>;

const NOT_FOUND_PAGE = '404.html';
const ALLOWED_METHODS = 'GET, HEAD';

/** Headers sent with every response, besides Content-Type and the CSP. */
const COMMON_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  // Local files: always revalidate, so a rebuilt export is picked up on reload.
  'Cache-Control': 'no-cache',
  // Trusted Types in report-only (ADR-009 REC-16): violations show in the console, nothing is blocked.
  'Content-Security-Policy-Report-Only': TRUSTED_TYPES_REPORT_ONLY,
};

const BASE_CSP = buildProductionCsp();

interface CheckedDocument {
  readonly mtimeMs: number;
  readonly size: number;
}

function isHtml(filePath: string): boolean {
  return path.extname(filePath).toLowerCase() === '.html';
}

function textResponse(status: number, body: string, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      ...COMMON_HEADERS,
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Security-Policy': BASE_CSP,
      ...extra,
    },
  });
}

/**
 * SR-083 (`initiatorOrigin`): the handler only answers the page itself. Electron's `protocol.handle` gives a standard
 * Request, so the initiator is read from the fetch metadata Chromium adds: `Sec-Fetch-Site` other than same-origin/none
 * (cross-site, same-site) or an `Origin` that is not `app://<host>` (including `null`, an opaque origin) is refused.
 * Top-level loads by the main process carry `Sec-Fetch-Site: none` or nothing.
 */
function isForeignInitiator(request: Request, host: string): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin' && site !== 'none') return true;
  const origin = request.headers.get('origin');
  return origin !== null && origin !== `${APP_SCHEME}://${host}`;
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

export function createAppProtocolHandler(options: AppProtocolHandlerOptions): AppProtocolHandler {
  const host = options.host ?? APP_HOST;
  const rootDir = path.resolve(options.rootDir);
  const onStaleManifest =
    options.onStaleManifest ??
    ((key: string) => {
      console.warn(
        `[csp] ${key} differs from the CSP manifest (inline code blocked). Run "pnpm build".`,
      );
    });
  const checked = new Map<string, CheckedDocument>();
  const cspByDocument = new Map(
    Object.entries(options.cspManifest.documents).map(([key, hashes]) => [
      key,
      { hashes, csp: buildProductionCsp(hashes) },
    ]),
  );
  let realRoot: Promise<string> | undefined;

  /** Existing regular file inside the real root (symlinks/junctions pointing outside are refused). */
  async function readableFile(
    filePath: string,
  ): Promise<{ size: number; mtimeMs: number } | undefined> {
    try {
      const info = await stat(filePath);
      if (!info.isFile()) return undefined;
      realRoot ??= realpath(rootDir);
      const [root, real] = await Promise.all([realRoot, realpath(filePath)]);
      return isInside(root, real) ? { size: info.size, mtimeMs: info.mtimeMs } : undefined;
    } catch {
      return undefined;
    }
  }

  function cspFor(filePath: string, body: Buffer, info: { size: number; mtimeMs: number }): string {
    if (!isHtml(filePath)) return BASE_CSP;
    const key = documentKey(rootDir, filePath);
    const entry = cspByDocument.get(key);
    const previous = checked.get(filePath);
    if (previous?.mtimeMs !== info.mtimeMs || previous.size !== info.size) {
      checked.set(filePath, { mtimeMs: info.mtimeMs, size: info.size });
      const current = collectInlineHashes(body.toString('utf8'));
      if (entry === undefined || !sameHashes(entry.hashes, current)) onStaleManifest(key);
    }
    return entry?.csp ?? BASE_CSP;
  }

  async function fileResponse(
    filePath: string,
    status: number,
    method: string,
  ): Promise<Response | undefined> {
    const info = await readableFile(filePath);
    if (info === undefined) return undefined;
    const body = await readFile(filePath);
    return new Response(method === 'HEAD' ? null : new Uint8Array(body), {
      status,
      headers: {
        ...COMMON_HEADERS,
        'Content-Type': contentTypeFor(filePath),
        'Content-Length': String(body.byteLength),
        'Content-Security-Policy': cspFor(filePath, body, info),
      },
    });
  }

  return async function handleAppRequest(request: Request): Promise<Response> {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return textResponse(400, 'Bad Request');
    }
    if (url.protocol !== `${APP_SCHEME}:` || url.host !== host)
      return textResponse(404, 'Not Found');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return textResponse(405, 'Method Not Allowed', { Allow: ALLOWED_METHODS });
    }

    if (isForeignInitiator(request, host)) return textResponse(403, 'Forbidden');

    const resolved = resolveAppPath(rootDir, url.pathname);
    if (resolved.kind === 'invalid') return textResponse(400, 'Bad Request');

    const found = await fileResponse(resolved.filePath, 200, request.method);
    if (found !== undefined) return found;

    const notFoundPage = await fileResponse(
      path.join(rootDir, NOT_FOUND_PAGE),
      404,
      request.method,
    );
    return notFoundPage ?? textResponse(404, 'Not Found');
  };
}
