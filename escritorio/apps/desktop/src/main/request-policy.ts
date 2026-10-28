// Which requests the renderer session may make. Pure module.
import { APP_HOST, APP_SCHEME } from './app-protocol.ts';
import type { RendererTarget } from './env.ts';

function parse(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

/**
 * SR-085 / SEC-025: the filter of `webRequest` is `<all_urls>`, so this is the whole decision for any scheme. Allowed:
 * `app://escritorio/...` (our own protocol), `data:` (inline, nothing leaves the machine), `blob:` made from our own
 * origin, `devtools:` in development, plus what {@link isAllowedNetworkRequest} lets through. Everything else (http,
 * https, ws, wss, ftp, file, chrome-extension, filesystem...) is cancelled.
 */
export function isAllowedRequest(url: string, target: RendererTarget): boolean {
  const request = parse(url);
  if (request === undefined) return false;
  switch (request.protocol) {
    case `${APP_SCHEME}:`:
      return request.host === APP_HOST && request.username === '' && request.password === '';
    case 'data:':
      return true;
    case 'blob:':
      // `blob:app://escritorio/<uuid>`: the part after `blob:` must be an origin of ours.
      return url.startsWith(`blob:${target.origin}/`);
    case 'devtools:':
      return target.mode === 'development';
    default:
      return isAllowedNetworkRequest(url, target);
  }
}

/**
 * Production: none (everything comes from `app://`, which is not a network scheme).
 * Development: only the `next dev` origin, over http and its HMR WebSocket (ws).
 * `file:` is never allowed.
 */
export function isAllowedNetworkRequest(url: string, target: RendererTarget): boolean {
  if (target.mode === 'production') return false;
  const request = parse(url);
  const origin = parse(target.origin);
  if (request === undefined || origin === undefined) return false;
  if (request.username !== '' || request.password !== '') return false;
  const sameHost = request.host === origin.host;
  return sameHost && (request.protocol === 'http:' || request.protocol === 'ws:');
}
