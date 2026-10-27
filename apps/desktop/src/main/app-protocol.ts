// Identity of the custom protocol that serves the renderer (the static export of apps/web) in production.
// This module only holds constants: it must not import `electron`, so tests and scripts can use it.

/** Scheme of the renderer in production. */
export const APP_SCHEME = 'app';

/**
 * Fixed host. Every other host is rejected by the handler. The origin (`app://escritorio`) is also the key of
 * the renderer's storage (localStorage, IndexedDB), so it must never change.
 */
export const APP_HOST = 'escritorio';

/** Origin of the renderer in production, as used by the navigation allowlist. */
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/** First URL loaded in production. */
export const APP_ENTRY_URL = `${APP_ORIGIN}/`;

/**
 * Privileges for `protocol.registerSchemesAsPrivileged` (must run before `app` is ready). Only what the
 * renderer needs; every other privilege keeps its default (false):
 * - `standard`: RFC 3986 URLs (host + path), so `/_next/...` resolves against `app://escritorio/`, the origin
 *   is stable and storage works. Without it the scheme behaves like `file:`.
 * - `secure`: secure context (same treatment as https), required by APIs such as `crypto.subtle` and
 *   `crypto.randomUUID`, and avoids mixed-content rules.
 * - `supportFetchAPI`: the App Router fetches the RSC payload (`*.txt`) with `fetch()` on client navigation.
 * Deliberately left off: `bypassCSP` (the CSP must apply), `allowServiceWorkers`, `corsEnabled` (no
 * cross-origin requests), `stream` (no media streaming yet), `codeCache`, `allowExtensions`.
 */
export const APP_SCHEME_PRIVILEGES = {
  standard: true,
  secure: true,
  supportFetchAPI: true,
} as const;
