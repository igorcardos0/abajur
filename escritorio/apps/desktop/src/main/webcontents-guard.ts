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
  /**
   * `process.resourcesPath` of the packaged app (SEC-065): the preload must be inside `<resourcesPath>/app.asar/`, not
   * in any other `app.asar`. Without it only the lexical rules apply (tests, a guard without Electron).
   */
  readonly resourcesPath?: string | undefined;
}

/** Lower case with `/` separators, for the separator-agnostic comparisons below. */
function canonical(file: string): string {
  return file.replace(/\\/g, '/').toLowerCase();
}

/** "Is inside app.asar" (Windows and POSIX paths); inside OUR ASAR when `resourcesPath` is known (SEC-065). */
function insideAsar(file: string, resourcesPath: string | undefined): boolean {
  if (resourcesPath === undefined) return /[\\/]app\.asar[\\/]/i.test(file);
  return canonical(file).startsWith(`${canonical(resourcesPath).replace(/\/+$/, '')}/app.asar/`);
}

/**
 * Canonical local absolute path (SEC-065): a drive path (`C:\`) or a POSIX root; never UNC or a device path
 * (`\\srv`, `\\?\`, `\\.\pipe`, `//srv`), a NUL, or a `.`, `..` or empty segment (what `path.resolve` would rewrite).
 */
function isAbsolutePath(file: string): boolean {
  if (!/^(?:[A-Za-z]:[\\/]|\/(?![\\/]))/.test(file) || file.includes('\0')) return false;
  return file
    .split(/[\\/]/)
    .slice(1)
    .every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/**
 * Names of the preferences of `prefs` that break the §4.12 table (SR-079, SEC-055): a required one missing or with
 * another value (absent counts: no implicit defaults), a key outside the allowlist, `devTools` not boolean or, in a
 * packaged app, not exactly `false` (absent counts: Electron's default is `true`, SEC-065), a `preload` that is not a
 * canonical local absolute path (inside our ASAR when packaged), `additionalArguments` other than `--escritorio-*`
 * switches, a non-boolean `backgroundThrottling`. SEC-065: a prototype other than `Object.prototype`/`null` is
 * `prototype` (Electron reads inherited keys, this check does not see them), and an accessor property (its value may
 * change after the check) is a violation under its own name. Without `context`, the packaged rules apply.
 */
export function webPreferencesViolations(
  prefs: Readonly<Record<string, unknown>> | undefined,
  context: WebPreferencesContext = { isPackaged: true },
): string[] {
  const violations = Object.entries(REQUIRED_WEB_PREFERENCES)
    .filter(([name, value]) => prefs?.[name] !== value)
    .map(([name]) => name);
  if (prefs === undefined) return [...violations, 'preload', 'devTools'];
  const proto: unknown = Object.getPrototypeOf(prefs);
  if (proto !== Object.prototype && proto !== null) violations.push('prototype');
  const allowed = new Set<string>([
    ...Object.keys(REQUIRED_WEB_PREFERENCES),
    ...OPTIONAL_WEB_PREFERENCES,
  ]);
  for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(prefs))) {
    const bad = !allowed.has(name) || !('value' in descriptor);
    if (bad && !violations.includes(name)) violations.push(name);
  }
  const preload = prefs.preload;
  if (
    typeof preload !== 'string' ||
    !isAbsolutePath(preload) ||
    (context.isPackaged && !insideAsar(preload, context.resourcesPath))
  ) {
    violations.push('preload');
  }
  const devTools = prefs.devTools;
  if (typeof devTools !== 'boolean' || (context.isPackaged && devTools)) {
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
