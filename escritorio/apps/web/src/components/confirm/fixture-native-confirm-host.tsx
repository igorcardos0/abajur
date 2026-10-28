// SEAM: owner sub C. In the fixture adapter, "native" confirmations (docs/design/ux/confirmacoes.md) are simulated by
// an in-app dialog clearly labelled as a simulation. The real app shows them in the main process (O2).
// Sub B adapter calls `requestNativeConfirmation` (src/lib/ipc/native-confirm.ts); this host answers it.
import type { ReactNode } from 'react';

export function FixtureNativeConfirmHost(): ReactNode {
  throw new Error('apps/web native-confirm host is not implemented yet');
}
