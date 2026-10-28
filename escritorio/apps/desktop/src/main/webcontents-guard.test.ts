// SEC-028 / SR-079 (O3-CORR ciclo 1): the `web-contents-created` guard destroys every WebContents that did not come
// from the window factory, and the factory never builds a window outside the preference table.
import { describe, expect, it } from 'vitest';

import {
  REQUIRED_WEB_PREFERENCES,
  createTrustedRegistry,
  guardWebContents,
  webPreferencesViolations,
  type GuardVerdict,
} from './webcontents-guard.ts';

class FakeContents {
  destroyed = false;
  readonly type: string;
  constructor(type: string) {
    this.type = type;
  }
  getType(): string {
    return this.type;
  }
  isDestroyed(): boolean {
    return this.destroyed;
  }
}

function run(
  contents: FakeContents,
  options: { allowDevTools?: boolean; trusted?: boolean } = {},
): { verdict: GuardVerdict | undefined; destroyed: boolean; warnings: string[] } {
  const deferred: (() => void)[] = [];
  const warnings: string[] = [];
  let verdict: GuardVerdict | undefined;
  guardWebContents(
    contents,
    {
      allowDevTools: options.allowDevTools ?? false,
      isTrusted: () => options.trusted ?? false,
      defer: (fn) => deferred.push(fn),
      destroy: (c) => {
        c.destroyed = true;
      },
      warn: (m) => warnings.push(m),
    },
    (v) => {
      verdict = v;
    },
  );
  for (const fn of deferred.splice(0)) fn();
  return { verdict, destroyed: contents.destroyed, warnings };
}

describe('webPreferencesViolations', () => {
  it('accepts exactly the table and reports each weakened or missing preference', () => {
    const dev = { isPackaged: false };
    const base = { preload: 'C:/app/dist/preload/index.cjs', devTools: false };
    expect(webPreferencesViolations({ ...REQUIRED_WEB_PREFERENCES, ...base }, dev)).toEqual([]);
    expect(
      webPreferencesViolations({ ...REQUIRED_WEB_PREFERENCES, ...base, sandbox: false }, dev),
    ).toEqual(['sandbox']);
    expect(
      webPreferencesViolations(
        { ...REQUIRED_WEB_PREFERENCES, ...base, nodeIntegration: true, webviewTag: true },
        dev,
      ),
    ).toEqual(['nodeIntegration', 'webviewTag']);
    const { contextIsolation: _omitted, ...missing } = REQUIRED_WEB_PREFERENCES;
    expect(webPreferencesViolations({ ...missing, ...base }, dev)).toEqual(['contextIsolation']);
    // Nothing at all: every fixed value plus the preload.
    expect(webPreferencesViolations(undefined)).toHaveLength(
      Object.keys(REQUIRED_WEB_PREFERENCES).length + 1,
    );
  });

  describe('SEC-055: the 15 lines of §4.12, an allowlist of keys and the context rules', () => {
    const PRELOAD = 'C:/Program Files/Escritorio/resources/app.asar/dist/preload/index.cjs';
    const OK = { ...REQUIRED_WEB_PREFERENCES, preload: PRELOAD, devTools: false };
    const packaged = { isPackaged: true };

    it('the table has the 13 fixed values (the other two lines are preload and devTools)', () => {
      expect(REQUIRED_WEB_PREFERENCES).toStrictEqual({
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
      });
      expect(webPreferencesViolations(OK, packaged)).toEqual([]);
    });

    it.each([
      ['spellcheck', true],
      ['safeDialogs', false],
      ['enableWebSQL', true],
    ])('%s = %s is a violation', (name, value) => {
      expect(webPreferencesViolations({ ...OK, [name]: value }, packaged)).toEqual([name]);
    });

    it.each(['plugins', 'enableBlinkFeatures', 'partition', 'javascript', 'zoomFactor'])(
      'an extra key (%s) is a violation',
      (name) => {
        expect(webPreferencesViolations({ ...OK, [name]: true }, packaged)).toEqual([name]);
      },
    );

    it('packaged: DevTools on, or a preload outside the ASAR or relative, is a violation', () => {
      expect(webPreferencesViolations({ ...OK, devTools: true }, packaged)).toEqual(['devTools']);
      expect(webPreferencesViolations({ ...OK, preload: 'C:/tmp/p.cjs' }, packaged)).toEqual([
        'preload',
      ]);
      expect(
        webPreferencesViolations({ ...OK, preload: 'dist/p.cjs' }, { isPackaged: false }),
      ).toEqual(['preload']);
      // Without a context the packaged rules apply.
      expect(webPreferencesViolations({ ...OK, devTools: true })).toEqual(['devTools']);
      expect(webPreferencesViolations({ ...OK, devTools: true }, { isPackaged: false })).toEqual(
        [],
      );
    });

    it('additionalArguments only with --escritorio-* switches; backgroundThrottling only boolean', () => {
      const args = (a: unknown) =>
        webPreferencesViolations({ ...OK, additionalArguments: a }, packaged);
      expect(args(['--escritorio-perf=1'])).toEqual([]);
      expect(args(['--inspect=9229'])).toEqual(['additionalArguments']);
      expect(args('--escritorio-perf=1')).toEqual(['additionalArguments']);
      expect(webPreferencesViolations({ ...OK, backgroundThrottling: 'no' }, packaged)).toEqual([
        'backgroundThrottling',
      ]);
    });
  });
});

describe('guardWebContents', () => {
  it('keeps the window made by the factory', () => {
    expect(run(new FakeContents('window'), { trusted: true })).toMatchObject({
      verdict: 'kept',
      destroyed: false,
    });
  });

  it('destroys a window created outside the factory (e.g. new BrowserWindow({ sandbox: false }))', () => {
    const out = run(new FakeContents('window'), { trusted: false });
    expect(out).toMatchObject({ verdict: 'destroyed', destroyed: true });
    expect(out.warnings.join(' ')).toContain('outside the window factory');
  });

  it.each(['webview', 'browserView', 'offscreen', 'backgroundPage'])(
    'destroys a %s WebContents',
    (type) => {
      expect(run(new FakeContents(type), { trusted: true })).toMatchObject({
        verdict: 'destroyed',
      });
    },
  );

  it('DevTools (remote) only in the unpackaged development app', () => {
    expect(run(new FakeContents('remote'), { allowDevTools: true })).toMatchObject({
      verdict: 'kept',
    });
    expect(run(new FakeContents('remote'), { allowDevTools: false })).toMatchObject({
      verdict: 'destroyed',
      destroyed: true,
    });
  });

  it('decides after the current task (the event fires inside the constructor) and skips a closed one', () => {
    const c = new FakeContents('window');
    let deferred: (() => void) | undefined;
    let destroyed = 0;
    guardWebContents(c, {
      allowDevTools: false,
      isTrusted: () => false,
      defer: (fn) => {
        deferred = fn;
      },
      destroy: () => {
        destroyed += 1;
      },
      warn: () => undefined,
    });
    expect(destroyed).toBe(0);
    c.destroyed = true;
    deferred?.();
    expect(destroyed).toBe(0);
  });
});

describe('createTrustedRegistry', () => {
  it('knows only the windows added to it', () => {
    const r = createTrustedRegistry<object>();
    const a = {};
    r.add(a);
    expect(r.has(a)).toBe(true);
    expect(r.has({})).toBe(false);
    expect(r.has(null)).toBe(false);
  });
});
