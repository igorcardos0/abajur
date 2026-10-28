// The simulated Windows dialog (C2/C4) shows the folder the user picked, but `createHostedSession` only carries the
// `folderToken` (the renderer never sends a path). In the real app the main process owns the token -> path table; in the
// fixture adapter the New project form tells the simulated dialog what it picked, through this tiny in-memory table.
// Memory only: never persisted, never read by production screens other than the simulated dialog.
import type { IpcOutput } from '@escritorio/contracts';

export type FolderWarning = Extract<
  IpcOutput<'pickProjectFolder'>,
  { outcome: 'picked' }
>['warnings'][number];

export interface PickedFolderHint {
  readonly displayPath: string;
  readonly warnings: readonly FolderWarning[];
}

const MAX_HINTS = 20;
const hints = new Map<string, PickedFolderHint>();

export function rememberPickedFolder(folderToken: string, hint: PickedFolderHint): void {
  hints.delete(folderToken);
  hints.set(folderToken, hint);
  while (hints.size > MAX_HINTS) {
    const oldest = hints.keys().next();
    if (oldest.done) break;
    hints.delete(oldest.value);
  }
}

export function recallPickedFolder(folderToken: string): PickedFolderHint | null {
  return hints.get(folderToken) ?? null;
}
