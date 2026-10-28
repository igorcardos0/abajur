'use client';

import { t } from '@/lib/i18n';
import { useIpcLink, type IpcLink } from '@/lib/ipc';

// The window lost contact with the app (global strip G8): every control that acts on the main stays disabled and says why. The
// text is written once here and tied to the disabled buttons with `aria-describedby` by each screen. `null` = connected.
export function linkReasonOf(link: IpcLink): string | null {
  switch (link) {
    case 'connected':
      return null;
    case 'reconnecting':
      return t('ipc.readonly.reconnecting');
    case 'unavailable':
      return t('ipc.readonly.unavailable');
  }
}

/** Why the controls are read-only now, or `null` while the link is up. */
export function useLinkReadOnlyReason(): string | null {
  return linkReasonOf(useIpcLink());
}
