// Which network requests (http/https/ws/wss/file) the renderer session may make. Pure module.
import type { RendererTarget } from './env.ts';

function parse(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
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
