// SR-081 / EL-05: which hosts `openExternal` may send to the system browser. The check is fail-closed: an empty list
// denies everything, a host that is not plainly ASCII DNS never matches, an IP literal never matches, and an
// internationalized host (`xn--`) matches only an identical `xn--` entry (no homograph by subdomain of a trusted name).
// The URL shape itself (https only, no credentials, <= 2,048 characters) is `normalizeExternalUrl` of the contract; this
// module adds the host and the port. Pure functions, no I/O.

/**
 * Hosts the product links to. The UI has no link of its own: the only `https:` links that reach `openExternal` are the
 * ones inside Markdown rendered from agent output (apps/web `untrusted/open-external.ts`), and the documentation the
 * product itself cites (hooks, settings, env vars and Agent SDK pages) lives on `code.claude.com`. A link to any other
 * host is answered with `HOST_NOT_ALLOWED` and the UI offers "Copiar link". Subdomains of an entry match too; widen
 * this list only by an explicit decision (it is the only thing between agent-written text and the browser).
 */
export const DEFAULT_EXTERNAL_HOSTS: readonly string[] = ['code.claude.com'];

const MAX_HOST_LENGTH = 253;
const MAX_LABEL_LENGTH = 63;

function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}

function isIdnaLabel(label: string): boolean {
  return label.startsWith('xn--');
}

/** Letters, digits and inner hyphens only (LDH); every label 1..63 characters. */
function isPlainDnsName(name: string): boolean {
  if (name.length === 0 || name.length > MAX_HOST_LENGTH) return false;
  return name.split('.').every((label) => {
    return (
      label.length >= 1 &&
      label.length <= MAX_LABEL_LENGTH &&
      /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label)
    );
  });
}

/**
 * True for what the WHATWG URL parser (or a browser) would read as an IP address: anything with a colon (IPv6, also
 * bracketed) and any name whose last label is a number (`127.0.0.1`, `2130706433`, `0x7f.1`, `0177.0.0.1`).
 */
function looksLikeIpLiteral(host: string): boolean {
  if (host.includes(':') || host.startsWith('[')) return true;
  const last = host.slice(host.lastIndexOf('.') + 1);
  return /^[0-9]+$/.test(last) || /^0x[0-9a-f]*$/.test(last);
}

/** An allowlist entry that can be used: plain lowercase DNS name, not an IP, no wildcard, no leading/trailing dot. */
function usableEntry(entry: string): string | null {
  const e = asciiLower(entry);
  if (!isPlainDnsName(e) || looksLikeIpLiteral(e)) return null;
  return e;
}

/**
 * Is `host` one of `allowlist` or a subdomain of one? ASCII comparison, lowercase. An empty list (or one without a
 * usable entry) denies everything.
 */
export function isExternalHostAllowed(host: string, allowlist: readonly string[]): boolean {
  if (typeof host !== 'string') return false;
  const h = asciiLower(host);
  if (!isPlainDnsName(h) || looksLikeIpLiteral(h)) return false;
  const entries: string[] = [];
  for (const raw of allowlist) {
    const entry = usableEntry(raw);
    if (entry !== null) entries.push(entry);
  }
  if (entries.length === 0) return false;
  if (h.split('.').some(isIdnaLabel)) {
    // Homograph guard: a punycode host is allowed only when the list names that very punycode host.
    return entries.some((entry) => entry === h && entry.split('.').some(isIdnaLabel));
  }
  return entries.some((entry) => h === entry || h.endsWith(`.${entry}`));
}

/**
 * Host and port check of a URL already normalized by `normalizeExternalUrl` (https, no credentials). Only the default
 * port (the URL parser drops `:443`, so `port === ''`) may be opened; any other port is an unusual service.
 */
export function isExternalUrlAllowed(href: string, allowlist: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '') return false;
  return isExternalHostAllowed(url.hostname, allowlist);
}
