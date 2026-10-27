// Hardening of the session and of every WebContents (Electron "Security" checklist).
// Electron glue only: the decisions live in pure modules (navigation.ts, csp.ts, request-policy.ts).
import type { Session, WebContents } from 'electron';

import { buildDevelopmentCsp, TRUSTED_TYPES_REPORT_ONLY } from './csp.ts';
import { isAllowedNavigation } from './navigation.ts';
import { isAllowedNetworkRequest } from './request-policy.ts';
import type { RendererTarget } from './env.ts';

/** Network schemes inspected by webRequest. `app:` is served by our handler and is not on this list. */
const NETWORK_URL_PATTERNS = ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'file:///*'];

function warnBlocked(kind: string, url: string): void {
  console.warn(`[security] blocked ${kind}: ${url}`);
}

/**
 * Session level:
 * - every permission request/check is denied (camera, mic, notifications, clipboard-read, geolocation, HID,
 *   serial, USB, display capture...). Features that need one get an explicit allowlist later (lead-backend);
 * - network requests outside the renderer origin are cancelled (defence in depth on top of the CSP);
 * - in development only, the CSP of `next dev` responses is replaced by the dev policy.
 */
export function hardenSession(session: Session, target: RendererTarget): void {
  session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
  session.setDisplayMediaRequestHandler((_request, callback) => {
    callback(null);
  });

  session.webRequest.onBeforeRequest({ urls: NETWORK_URL_PATTERNS }, (details, callback) => {
    const allowed = isAllowedNetworkRequest(details.url, target);
    if (!allowed) warnBlocked('request', details.url);
    callback({ cancel: !allowed });
  });

  if (target.mode === 'development') {
    const devCsp = buildDevelopmentCsp(target.origin);
    session.webRequest.onHeadersReceived({ urls: [`${target.origin}/*`] }, (details, callback) => {
      const replaced = new Set(['content-security-policy', 'content-security-policy-report-only']);
      const headers = Object.fromEntries(
        Object.entries(details.responseHeaders ?? {}).filter(
          ([name]) => !replaced.has(name.toLowerCase()),
        ),
      );
      callback({
        responseHeaders: {
          ...headers,
          'Content-Security-Policy': [devCsp],
          'Content-Security-Policy-Report-Only': [TRUSTED_TYPES_REPORT_ONLY],
        },
      });
    });
  }
}

/**
 * WebContents level, applied to every WebContents through `app.on('web-contents-created')`:
 * - navigation and redirects (main frame and subframes) only inside the renderer origin;
 * - `window.open`/`target=_blank` denied (no new windows; external links come later with an allowlist);
 * - `<webview>` never attaches (also disabled by `webviewTag: false`).
 */
export function hardenWebContents(contents: WebContents, target: RendererTarget): void {
  const guard = (kind: string) => (event: { url: string; preventDefault: () => void }) => {
    if (isAllowedNavigation(event.url, target.origin)) return;
    event.preventDefault();
    warnBlocked(kind, event.url);
  };
  contents.on('will-navigate', guard('navigation'));
  contents.on('will-frame-navigate', guard('frame navigation'));
  contents.on('will-redirect', guard('redirect'));
  contents.setWindowOpenHandler(({ url }) => {
    warnBlocked('window.open', url);
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
    warnBlocked('webview', '<webview>');
  });
}
