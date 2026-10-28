// Opens an `https:` link in the system browser. The contract has no `openExternal` method yet (lacuna L-21, pedido em
// docs/techlead/pedidos/O1-FE-01b.md); until the preload exposes one, the window-open handler of the main process
// (deny + shell.openExternal) is the path: `window.open` with `noopener,noreferrer`. Only validated https links pass.
import { safeHttpsLink } from './markdown-parse';

// TODO(contrato): L-21 replace by `window.escritorio.openExternal(url)` when the preload has it.
export function openExternal(url: string): boolean {
  const link = safeHttpsLink(url);
  if (!link) return false;
  window.open(link.href, '_blank', 'noopener,noreferrer');
  return true;
}
