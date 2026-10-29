// The folder name of the hosted sessions this window started (USO-02). The main assembles the "precisa de você" notice before
// the ingestion knows the project of a brand new hosted session, so its title can come out as "(sem projeto)". The renderer
// knows better: the user picked the folder in Novo projeto. The name (never the path) is kept here, in memory only, by the
// `hostedSessionId` that `createHostedSession` answers; the notification bridge asks for it when the title is the placeholder.

/** The placeholder the main uses when it does not know the project (`NO_PROJECT` in main/notifications/templates.ts). */
export const NO_PROJECT_TITLE = '(sem projeto)';

const MAX_NAMES = 64;
const names = new Map<string, string>();
const waiters = new Set<() => void>();

/** Last segment of a display path ("C:\\Users\\ana\\loja-da-ana" -> "loja-da-ana"); `null` when there is none (a drive root). */
export function folderNameOf(displayPath: string): string | null {
  const segments = displayPath.split(/[\\/]+/).filter((segment) => segment.trim() !== '');
  const last = segments[segments.length - 1];
  if (last === undefined || /^[A-Za-z]:$/.test(last)) return null;
  return last;
}

/** Remembers the folder of a hosted session that was just created. */
export function rememberHostedFolder(hostedSessionId: string, displayPath: string): void {
  const name = folderNameOf(displayPath);
  if (name === null) return;
  names.delete(hostedSessionId);
  names.set(hostedSessionId, name);
  while (names.size > MAX_NAMES) {
    const oldest = names.keys().next();
    if (oldest.done) break;
    names.delete(oldest.value);
  }
  for (const wake of [...waiters]) wake();
}

export function hostedFolderName(hostedSessionId: string): string | null {
  return names.get(hostedSessionId) ?? null;
}

/** The folder name, waiting up to `timeoutMs` for the form to report it (the notice can beat the answer of the create call). */
export function whenHostedFolderKnown(
  hostedSessionId: string,
  timeoutMs: number,
): Promise<string | null> {
  const known = hostedFolderName(hostedSessionId);
  if (known !== null || timeoutMs <= 0) return Promise.resolve(known);
  return new Promise((resolve) => {
    const finish = (): void => {
      window.clearTimeout(timer);
      waiters.delete(check);
      resolve(hostedFolderName(hostedSessionId));
    };
    const check = (): void => {
      if (hostedFolderName(hostedSessionId) !== null) finish();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    waiters.add(check);
  });
}
