'use client';

// SEAM (O2-FE-02): owner sub B (frontend-performance-seo). Signature fixed by the lead; B replaces the body.
// The health of the link between the window and the app (the preload / main), independent of what the main reports in
// `getConnectionState`:
//   - `connected`: calls are answered;
//   - `reconnecting`: calls stopped being answered (the heartbeat failed) and the layer is retrying;
//   - `unavailable`: there is no preload, or the retries gave up (global strip G8, the screen becomes read-only).
// One heartbeat per provider, however many components use the hook (./link-monitor.ts).
import { useSyncExternalStore } from 'react';

import { useEscritorio } from './context';
import { getLinkMonitor, type IpcLink } from './link-monitor';

export type { IpcLink };

const SERVER_LINK = (): IpcLink => 'connected';

export function useIpcLink(): IpcLink {
  const monitor = getLinkMonitor(useEscritorio());
  return useSyncExternalStore(monitor.subscribe, () => monitor.snapshot().link, SERVER_LINK);
}
