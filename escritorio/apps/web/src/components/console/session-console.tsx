// SEAM: owner sub C (console of the hosted session, docs/design/ux/console-sessao.md). Sub A mounts it in the
// "Console" tab of /sessao/?id=...&aba=console (only for hosted sessions).
import type { ReactNode } from 'react';

export interface SessionConsoleProps {
  readonly sessionId: string;
}

export function SessionConsole(_props: SessionConsoleProps): ReactNode {
  return null;
}
