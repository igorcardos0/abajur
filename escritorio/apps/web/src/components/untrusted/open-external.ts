// Opens an `https:` link from untrusted text in the system browser (SR-081, L-21). The window never navigates and opens no
// window of its own: it asks the main with `openExternal({ url })`, which validates the URL again, shows the native
// confirmation with the normalized address and opens the browser only if the user agrees.
//
// Outcomes: `opened` and `cancelled` change nothing on screen (a cancelled dialog is not an error); a host outside the
// main's allowlist (`VALIDATION_FAILED` + `HOST_NOT_ALLOWED`) offers "Copiar link"; any other failure is a toast.
import { normalizeExternalUrl, type EscritorioApi, type Problem } from '@escritorio/contracts';

import { safeHttpsLink } from './markdown-parse';

export type OpenExternalOutcome =
  | { readonly kind: 'opened' }
  | { readonly kind: 'cancelled' }
  /** Not an `https:` link the main would accept: nothing was sent. */
  | { readonly kind: 'invalid' }
  | { readonly kind: 'host-not-allowed'; readonly url: string }
  | { readonly kind: 'failed'; readonly problem: Problem };

/** True for the `VALIDATION_FAILED` the main answers when the host is outside its allowlist. */
export function isHostNotAllowed(problem: Problem): boolean {
  return (
    problem.code === 'VALIDATION_FAILED' &&
    (problem.errors ?? []).some((error) => error.code === 'HOST_NOT_ALLOWED')
  );
}

/** Asks the main to open `raw`. Never throws: every answer is an outcome. */
export async function requestOpenExternal(
  api: Pick<EscritorioApi, 'openExternal'>,
  raw: string,
): Promise<OpenExternalOutcome> {
  const link = safeHttpsLink(raw);
  const url = link ? normalizeExternalUrl(link.href) : null;
  if (url === null) return { kind: 'invalid' };
  const result = await api.openExternal({ url });
  if (!result.ok) {
    return isHostNotAllowed(result.error)
      ? { kind: 'host-not-allowed', url }
      : { kind: 'failed', problem: result.error };
  }
  return result.data.outcome === 'opened' ? { kind: 'opened' } : { kind: 'cancelled' };
}

// The opener registered by <ExternalLinkProvider/> (it holds the API and the toasts). `openExternal` below keeps the
// old signature so the components that pass it as `onOpenExternal` keep working.
type Opener = (url: string) => void;
let registered: Opener | null = null;

/** Called by <ExternalLinkProvider/> only. */
export function registerExternalOpener(opener: Opener | null): void {
  registered = opener;
}

/** Opens a link through the registered opener; `false` when the link is not a valid `https:` link or nobody is registered. */
export function openExternal(url: string): boolean {
  if (registered === null || safeHttpsLink(url) === null) return false;
  registered(url);
  return true;
}
