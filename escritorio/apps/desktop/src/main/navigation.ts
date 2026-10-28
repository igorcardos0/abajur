// Navigation allowlist: the renderer may only navigate inside its own origin. Pure module.

function parse(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

/**
 * True when `target` has exactly the scheme, host and port of `allowedOrigin` (e.g. `app://escritorio` or
 * the dev origin in development). Compares the parts instead of `URL.origin`, which is the opaque `"null"` for
 * custom schemes such as `app:`. URLs with credentials are refused.
 */
export function isAllowedNavigation(target: string, allowedOrigin: string): boolean {
  const url = parse(target);
  const allowed = parse(allowedOrigin);
  if (url === undefined || allowed === undefined) return false;
  if (url.username !== '' || url.password !== '') return false;
  return url.protocol === allowed.protocol && url.host === allowed.host && url.host !== '';
}
