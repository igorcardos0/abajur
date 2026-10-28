// SEC-028 / SR-079 (O3-CORR ciclo 1): global guard of `app.on('web-contents-created')`. Every WebContents of the app
// must come from the window factory (src/main/window.ts), whose webPreferences are the table of the threat model
// §4.12 (checked here, `webPreferencesViolations`); any other one is destroyed. The only exception is the DevTools
// WebContents (`type: 'remote'`) of the unpackaged app in development mode.
// Pure module (no `electron` import): the Electron glue passes the lookups, so it is testable without Electron.

/** webPreferences every window must have, with this exact value (threat model §4.12; window.ts writes them all). */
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
  spellcheck: false,
  safeDialogs: true,
  enableWebSQL: false,
} as const;

/**
 * Keys the factory may write besides {@link REQUIRED_WEB_PREFERENCES} (SEC-055): each one has its own rule below.
 * Any other key (`enableBlinkFeatures`, `plugins`, `partition`, `session`, `javascript`...) is a violation: §4.12 says
 * "explicit table", so an unknown preference is never accepted silently.
 */
export const OPTIONAL_WEB_PREFERENCES = [
  'preload',
  'devTools',
  'additionalArguments',
  'backgroundThrottling',
] as const;

export interface WebPreferencesContext {
  /** `app.isPackaged`: a packaged app never has DevTools and its preload lives inside the ASAR (§4.12). */
  readonly isPackaged: boolean;
}

/** Separator-agnostic "is inside app.asar" (Windows and POSIX paths). */
function insideAsar(file: string): boolean {
  return /[\\/]app\.asar[\\/]/i.test(file);
}

/** Drive path (`C:\`), UNC (`\\server`) or POSIX root. */
function isAbsolutePath(file: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(file) || file.startsWith('/') || file.startsWith('\\\\');
}

/**
 * Names of the preferences of `prefs` that break the §4.12 table (SR-079, SEC-055): a required one missing or with
 * another value (absent counts: no implicit defaults), a key outside the allowlist, `devTools` on in a packaged app,
 * a `preload` that is not an absolute path (inside the ASAR when packaged), `additionalArguments` other than
 * `--escritorio-*` switches, a non-boolean `backgroundThrottling`. Without `context`, the packaged rules apply.
 */
export function webPreferencesViolations(
  prefs: Readonly<Record<string, unknown>> | undefined,
  context: WebPreferencesContext = { isPackaged: true },
): string[] {
  const violations = Object.entries(REQUIRED_WEB_PREFERENCES)
    .filter(([name, value]) => prefs?.[name] !== value)
    .map(([name]) => name);
  if (prefs === undefined) return [...violations, 'preload'];
  const allowed = new Set<string>([
    ...Object.keys(REQUIRED_WEB_PREFERENCES),
    ...OPTIONAL_WEB_PREFERENCES,
  ]);
  for (const name of Object.keys(prefs)) if (!allowed.has(name)) violations.push(name);
  const preload = prefs.preload;
  if (
    typeof preload !== 'string' ||
    !isAbsolutePath(preload) ||
    (context.isPackaged && !insideAsar(preload))
  ) {
    violations.push('preload');
  }
  const devTools = prefs.devTools;
  if (
    devTools !== undefined &&
    (typeof devTools !== 'boolean' || (context.isPackaged && devTools))
  ) {
    violations.push('devTools');
  }
  const args = prefs.additionalArguments;
  if (
    args !== undefined &&
    !(
      Array.isArray(args) &&
      args.every((a) => typeof a === 'string' && a.startsWith('--escritorio-'))
    )
  ) {
    violations.push('additionalArguments');
  }
  if (prefs.backgroundThrottling !== undefined && typeof prefs.backgroundThrottling !== 'boolean') {
    violations.push('backgroundThrottling');
  }
  return violations;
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
