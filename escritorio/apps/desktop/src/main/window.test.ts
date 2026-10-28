import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as GuardModule from './webcontents-guard.ts';

// Fake Electron: records the constructor options and the calls that would make the window visible.
const electronState = vi.hoisted(() => ({ isPackaged: false }));

class FakeWebContents {
  readonly listeners = new Map<string, () => void>();
  once(event: string, listener: () => void): void {
    this.listeners.set(event, listener);
  }
}

class FakeBrowserWindow {
  static instances: FakeBrowserWindow[] = [];
  readonly options: Record<string, unknown>;
  readonly webContents = new FakeWebContents();
  readonly listeners = new Map<string, () => void>();
  showCalls = 0;
  visible = false;
  constructor(options: Record<string, unknown>) {
    this.options = options;
    FakeBrowserWindow.instances.push(this);
  }
  once(event: string, listener: () => void): void {
    this.listeners.set(event, listener);
  }
  show(): void {
    this.showCalls++;
    this.visible = true;
  }
  isVisible(): boolean {
    return this.visible;
  }
  isDestroyed(): boolean {
    return false;
  }
  loadedUrls: string[] = [];
  loadURL(url: string): Promise<void> {
    this.loadedUrls.push(url);
    return FakeBrowserWindow.loadError === undefined
      ? Promise.resolve()
      : Promise.reject(FakeBrowserWindow.loadError);
  }
  static loadError: Error | undefined;
}

vi.mock('electron', () => ({
  BrowserWindow: FakeBrowserWindow,
  app: {
    get isPackaged() {
      return electronState.isPackaged;
    },
  },
}));

const { createMainWindow, factoryWindows } = await import('./window.ts');

const base = {
  entryUrl: 'app://escritorio/',
  preloadPath: 'C:/app/dist/preload/index.cjs',
  devTools: false,
};

function create(
  hidden?: boolean,
  env: Record<string, string | undefined> = {},
  over: Partial<typeof base> = {},
) {
  vi.stubGlobal('process', { ...process, env });
  const window = createMainWindow(
    hidden === undefined ? { ...base, ...over } : { ...base, ...over, hidden },
  ) as unknown as FakeBrowserWindow;
  vi.unstubAllGlobals();
  return window;
}

/** Fires what Electron would fire once the first frame is ready and when the load fails. */
function fireShowTriggers(window: FakeBrowserWindow): void {
  window.listeners.get('ready-to-show')?.();
  window.webContents.listeners.get('did-fail-load')?.();
}

beforeEach(() => {
  FakeBrowserWindow.instances = [];
  FakeBrowserWindow.loadError = undefined;
  electronState.isPackaged = false;
  vi.restoreAllMocks();
});

describe('createMainWindow visibility', () => {
  it('shows the window on ready-to-show by default (created with show: false, no flash)', () => {
    const window = create(undefined, {});
    expect(window.options.show).toBe(false);
    fireShowTriggers(window);
    expect(window.showCalls).toBeGreaterThanOrEqual(1);
    expect(window.visible).toBe(true);
  });

  it('never shows the window with ESCRITORIO_TEST_HIDE_WINDOW=1, not even when loading fails', () => {
    const window = create(undefined, { ESCRITORIO_TEST_HIDE_WINDOW: '1' });
    expect(window.options.show).toBe(false);
    expect(window.listeners.size).toBe(0);
    expect(window.webContents.listeners.size).toBe(0);
    fireShowTriggers(window);
    expect(window.showCalls).toBe(0);
    expect(window.visible).toBe(false);
  });

  it('keeps timers running in a hidden window and keeps the default throttling in a visible one', () => {
    const hidden = create(undefined, { ESCRITORIO_TEST_HIDE_WINDOW: 'true' });
    const visible = create(undefined, {});
    expect((hidden.options.webPreferences as Record<string, unknown>).backgroundThrottling).toBe(
      false,
    );
    expect(
      'backgroundThrottling' in (visible.options.webPreferences as Record<string, unknown>),
    ).toBe(false);
  });

  it('ignores the variable in the packaged app, logs it and still shows the window', () => {
    electronState.isPackaged = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const window = create(
      undefined,
      { ESCRITORIO_TEST_HIDE_WINDOW: '1' },
      { preloadPath: 'C:/Escritorio/resources/app.asar/dist/preload/index.cjs' },
    );
    fireShowTriggers(window);
    expect(window.visible).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('ESCRITORIO_TEST_HIDE_WINDOW is ignored'),
    );
  });

  it('an explicit option wins over the environment', () => {
    const forcedHidden = create(true, {});
    fireShowTriggers(forcedHidden);
    expect(forcedHidden.showCalls).toBe(0);
    const forcedVisible = create(false, { ESCRITORIO_TEST_HIDE_WINDOW: '1' });
    fireShowTriggers(forcedVisible);
    expect(forcedVisible.visible).toBe(true);
  });

  it('rejects an invalid value instead of showing a window a test wanted hidden', () => {
    expect(() => create(undefined, { ESCRITORIO_TEST_HIDE_WINDOW: 'maybe' })).toThrow(
      /not allowed/,
    );
  });
});

describe('createMainWindow perf switch (O2-BE-03d 2.1)', () => {
  const args = (window: FakeBrowserWindow) =>
    (window.options.webPreferences as Record<string, unknown>).additionalArguments;

  it('passes --escritorio-perf=1 to the renderer only with ESCRITORIO_PERF=1', () => {
    expect(args(create(undefined, { ESCRITORIO_PERF: '1' }))).toEqual(['--escritorio-perf=1']);
    expect(args(create(undefined, {}))).toEqual([]);
    expect(args(create(undefined, { ESCRITORIO_PERF: 'true' }))).toEqual([]);
  });
});

describe('createMainWindow webPreferences (QA-115, threat model §4.12, SEC-028)', () => {
  /** The table of the threat model, written out in full: a key that is added, dropped or flipped fails here. */
  const SAFE = {
    preload: 'C:/app/dist/preload/index.cjs',
    additionalArguments: [] as string[],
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
    safeDialogs: true,
    spellcheck: false,
    enableWebSQL: false,
    devTools: false,
  };

  const prefs = (window: FakeBrowserWindow) =>
    window.options.webPreferences as Record<string, unknown>;

  it('has exactly the hardened table, with every value written explicitly', () => {
    expect(prefs(create(undefined, {}))).toStrictEqual(SAFE);
  });

  it('P-2: the real factory window, with the preload path of paths.ts, passes the guard (dev and packaged)', async () => {
    const { resolvePreloadPath } = await import('./paths.ts');
    const { webPreferencesViolations } = await import('./webcontents-guard.ts');
    for (const [isPackaged, mainDir] of [
      [false, 'C:/repo/apps/desktop/dist/main'],
      [true, 'C:/Program Files/Escritorio/resources/app.asar/dist/main'],
    ] as const) {
      electronState.isPackaged = isPackaged;
      for (const hidden of [false, true]) {
        const window = create(hidden, {}, { preloadPath: resolvePreloadPath(mainDir) });
        expect(webPreferencesViolations(prefs(window), { isPackaged })).toEqual([]);
        expect(prefs(window).enableWebSQL).toBe(false);
      }
    }
  });

  it('QA-220 (P-312): the deterministic switch only in a hidden, unpackaged window', () => {
    const env = { ESCRITORIO_TEST_DETERMINISTIC: '7:600' };
    const args = (w: FakeBrowserWindow) => prefs(w).additionalArguments;
    expect(args(create(true, env))).toEqual(['--escritorio-deterministic=7:600']);
    expect(args(create(false, env))).toEqual([]);
    expect(() => create(true, { ESCRITORIO_TEST_DETERMINISTIC: 'x' })).toThrow(/not allowed/);
    electronState.isPackaged = true;
    expect(
      args(create(true, env, { preloadPath: 'C:/E/resources/app.asar/dist/preload/index.cjs' })),
    ).toEqual([]);
  });

  it('SEC-055 snapshot of the factory, packaged: same table, preload inside the ASAR, no DevTools', () => {
    electronState.isPackaged = true;
    const preloadPath = 'C:/Program Files/Escritorio/resources/app.asar/dist/preload/index.cjs';
    expect(prefs(create(false, {}, { preloadPath }))).toStrictEqual({
      ...SAFE,
      preload: preloadPath,
    });
    // Packaged: a preload outside the ASAR or DevTools on never reach the constructor.
    FakeBrowserWindow.instances = [];
    expect(() => create(false, {}, { preloadPath: 'C:/tmp/preload.cjs' })).toThrow(
      /unsafe webPreferences: preload/,
    );
    expect(() => create(false, {}, { preloadPath, devTools: true })).toThrow(
      /unsafe webPreferences: devTools/,
    );
    expect(FakeBrowserWindow.instances).toHaveLength(0);
  });

  it('keeps the table in a hidden window; only backgroundThrottling is added', () => {
    expect(prefs(create(true, {}))).toEqual({ ...SAFE, backgroundThrottling: false });
  });

  it.each([
    ['sandbox', true],
    ['contextIsolation', true],
    ['nodeIntegration', false],
    ['nodeIntegrationInWorker', false],
    ['nodeIntegrationInSubFrames', false],
    ['webSecurity', true],
    ['allowRunningInsecureContent', false],
    ['webviewTag', false],
    ['experimentalFeatures', false],
    ['navigateOnDragDrop', false],
    ['spellcheck', false],
    ['safeDialogs', true],
    ['enableWebSQL', false],
  ])('%s is %s, as a value and not as an Electron default', (name, expected) => {
    for (const hidden of [false, true]) {
      const value = prefs(create(hidden, {}));
      expect(Object.hasOwn(value, name), `${name} must be explicit`).toBe(true);
      expect(value[name], name).toBe(expected);
    }
  });

  it('loads the preload given by the caller, as is, and nothing else', () => {
    const window = create(undefined, {});
    expect(prefs(window).preload).toBe(base.preloadPath);
    const other = create(undefined, {}, { preloadPath: 'D:/other/preload.cjs' });
    expect(prefs(other).preload).toBe('D:/other/preload.cjs');
  });

  it('DevTools follow the mode of the caller: off in production, on only when asked', () => {
    expect(prefs(create(undefined, {})).devTools).toBe(false);
    const dev = create(undefined, {}, { devTools: true });
    expect(prefs(dev).devTools).toBe(true);
    // Development changes DevTools and nothing else of the table.
    expect({ ...prefs(dev), devTools: false }).toEqual(SAFE);
  });

  it('refuses to build a window when a hardening value would be wrong (SR-079 guard)', async () => {
    // The factory checks its own table against webcontents-guard: a weakened copy never reaches the constructor.
    vi.resetModules();
    vi.doMock('./webcontents-guard.ts', async (importOriginal) => {
      const actual = await importOriginal<typeof GuardModule>();
      return {
        ...actual,
        webPreferencesViolations: (p: Record<string, unknown> | undefined) =>
          actual.webPreferencesViolations({ ...p, sandbox: false }),
      };
    });
    try {
      const { createMainWindow: guarded } = await import('./window.ts');
      FakeBrowserWindow.instances = [];
      expect(() => guarded({ ...base, hidden: false })).toThrow(/unsafe webPreferences: sandbox/);
      expect(FakeBrowserWindow.instances).toHaveLength(0);
    } finally {
      vi.doUnmock('./webcontents-guard.ts');
      vi.resetModules();
    }
  });

  it('registers the window in the factory table and starts hidden with fixed geometry', () => {
    const window = create(undefined, {});
    expect(factoryWindows.has(window as never)).toBe(true);
    expect(factoryWindows.has({} as never)).toBe(false);
    expect(window.options).toMatchObject({
      title: 'Escritório',
      width: 1440,
      height: 900,
      minWidth: 1024,
      minHeight: 640,
      show: false,
      backgroundColor: '#ffffff',
    });
  });

  it('loads exactly the entry URL it was given and logs a load failure without throwing', async () => {
    const window = create(undefined, {});
    expect(window.loadedUrls).toEqual([base.entryUrl]);
    FakeBrowserWindow.loadError = new Error('ERR_FAILED');
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = create(undefined, {});
    await vi.waitFor(() => {
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('failed to load app://escritorio/'),
        expect.any(Error),
      );
    });
    expect(failing.loadedUrls).toEqual([base.entryUrl]);
  });
});
