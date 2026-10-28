// SEC-028 / SR-079 (O3-CORR ciclo 1): global guard of `app.on('web-contents-created')`. Every WebContents of the app
// must come from the window factory (src/main/window.ts), whose webPreferences are the table of the threat model
// §4.12 (checked here, `webPreferencesViolations`); any other one is destroyed. The only exception is the DevTools
// WebContents (`type: 'remote'`) of the unpackaged app in development mode.
// Pure module (no `electron` import): the Electron glue passes the lookups, so it is testable without Electron.

/** webPreferences every window must have (threat model §4.12; window.ts writes them explicitly). */
export const REQUIRED_WEB_PREFERENCES = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  experimentalFeatures: false,
  navigateOnDragDrop: false,
} as const;

/** Names of the required preferences that `prefs` misses or contradicts (absent counts: no implicit defaults). */
export function webPreferencesViolations(
  prefs: Readonly<Record<string, unknown>> | undefined,
): string[] {
  return Object.entries(REQUIRED_WEB_PREFERENCES)
    .filter(([name, value]) => prefs?.[name] !== value)
    .map(([name]) => name);
}

/** The part of a WebContents the guard reads (Electron's `WebContents` satisfies it). */
export interface GuardedContents {
  getType(): string;
  isDestroyed(): boolean;
}

export interface WebContentsGuardDeps<C extends GuardedContents> {
  /** DevTools allowed (unpackaged app in development mode): their `remote` WebContents is kept. */
  readonly allowDevTools: boolean;
  /** Whether `contents` belongs to a window made by the factory (looked up after the constructor returned). */
  readonly isTrusted: (contents: C) => boolean;
  /** Runs `fn` after the current task (`setImmediate`): `web-contents-created` fires inside the constructor. */
  readonly defer: (fn: () => void) => void;
  /** Destroys the WebContents (its window, when it has one). */
  readonly destroy: (contents: C) => void;
  readonly warn: (message: string) => void;
}

export type GuardVerdict = 'kept' | 'destroyed' | 'gone';

/**
 * Decides the fate of a WebContents just created. The decision waits for the current task to end, because the
 * event fires inside the `BrowserWindow` constructor, before the factory can register the window. `onVerdict` (tests)
 * receives the outcome.
 */
export function guardWebContents<C extends GuardedContents>(
  contents: C,
  deps: WebContentsGuardDeps<C>,
  onVerdict?: (verdict: GuardVerdict) => void,
): void {
  const type = contents.getType();
  if (type === 'remote' && deps.allowDevTools) {
    onVerdict?.('kept');
    return;
  }
  deps.defer(() => {
    if (contents.isDestroyed()) {
      onVerdict?.('gone');
      return;
    }
    if (type === 'window' && deps.isTrusted(contents)) {
      onVerdict?.('kept');
      return;
    }
    deps.warn(`[security] destroyed a WebContents outside the window factory (type ${type})`);
    deps.destroy(contents);
    onVerdict?.('destroyed');
  });
}

/** Registry of the windows made by the factory (window.ts). A WeakSet: a closed window is not kept alive. */
export function createTrustedRegistry<W extends object>(): {
  readonly add: (window: W) => void;
  readonly has: (window: W | null | undefined) => boolean;
} {
  const set = new WeakSet<W>();
  return {
    add: (window) => {
      set.add(window);
    },
    has: (window) => window !== null && window !== undefined && set.has(window),
  };
}
