import { beforeEach, describe, expect, it, vi } from 'vitest';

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
  loadURL(): Promise<void> {
    return Promise.resolve();
  }
}

vi.mock('electron', () => ({
  BrowserWindow: FakeBrowserWindow,
  app: {
    get isPackaged() {
      return electronState.isPackaged;
    },
  },
}));

const { createMainWindow } = await import('./window.ts');

const base = {
  entryUrl: 'app://escritorio/',
  preloadPath: 'C:/app/dist/preload/index.cjs',
  devTools: false,
};

function create(hidden?: boolean, env: Record<string, string | undefined> = {}) {
  vi.stubGlobal('process', { ...process, env });
  const window = createMainWindow(
    hidden === undefined ? base : { ...base, hidden },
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
    const window = create(undefined, { ESCRITORIO_TEST_HIDE_WINDOW: '1' });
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
