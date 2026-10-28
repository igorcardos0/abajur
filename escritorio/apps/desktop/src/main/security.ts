// Hardening of the session and of every WebContents (Electron "Security" checklist).
// Electron glue only: the decisions live in pure modules (navigation.ts, csp.ts, request-policy.ts).
import type { Session, WebContents } from 'electron';

import { DEV_BUILD } from './build-mode.ts';
import { buildDevelopmentCsp, TRUSTED_TYPES_REPORT_ONLY } from './csp.ts';
import { isAllowedNavigation } from './navigation.ts';
import { isAllowedRequest } from './request-policy.ts';
import type { RendererTarget } from './env.ts';

/** Every scheme goes through the request policy (SEC-025): a scheme left off a list would be a hole. */
const ALL_URLS = ['<all_urls>'];

/** Sessions already hardened: `session-created` and the explicit call for the default session may both arrive. */
const hardened = new WeakSet<Session>();

function warnBlocked(kind: string, url: string): void {
  console.warn(`[security] blocked ${kind}: ${url}`);
}

/**
 * Session level (called for the default session and for every session created later, `app.on('session-created')`;
 * the app has one window and no partition today, but a future one must not start unguarded; SEC-025):
 * - every permission request/check is denied (camera, mic, notifications, clipboard-read, geolocation, HID,
 *   serial, USB, display capture, Bluetooth pairing...). Features that need one get an explicit allowlist later;
 * - the device choosers (HID, serial, USB) are cancelled and the spell checker is off (SR-085: it would send text to
 *   a remote service on some platforms);
 * - requests of any scheme outside the renderer origin are cancelled (defence in depth on top of the CSP);
 * - in development only, the CSP of `next dev` responses is replaced by the dev policy.
 */
export function hardenSession(session: Session, target: RendererTarget): void {
  if (hardened.has(session)) return;
  hardened.add(session);
  session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
  session.setDisplayMediaRequestHandler((_request, callback) => {
    callback(null);
  });

  session.setBluetoothPairingHandler((_details, callback) => {
    callback({ confirmed: false });
  });
  session.on('select-hid-device', (event, _details, callback) => {
    event.preventDefault();
    callback(null);
  });
  session.on('select-serial-port', (event, _ports, _contents, callback) => {
    event.preventDefault();
    callback('');
  });
  session.on('select-usb-device', (event, _details, callback) => {
    event.preventDefault();
    callback();
  });
  session.setSpellCheckerEnabled(false);

  session.webRequest.onBeforeRequest({ urls: ALL_URLS }, (details, callback) => {
    const allowed = isAllowedRequest(details.url, target);
    if (!allowed) warnBlocked('request', details.url);
    callback({ cancel: !allowed });
  });

  if (DEV_BUILD && target.mode === 'development') {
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
 * - `<webview>` never attaches (also disabled by `webviewTag: false`);
 * - Bluetooth device choosers are cancelled.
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
  contents.on('select-bluetooth-device', (event, _devices, callback) => {
    event.preventDefault();
    callback('');
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
    warnBlocked('webview', '<webview>');
  });
}
