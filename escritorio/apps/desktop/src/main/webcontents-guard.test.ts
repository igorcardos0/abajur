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
    expect(
      webPreferencesViolations({ ...REQUIRED_WEB_PREFERENCES, preload: 'x', devTools: false }),
    ).toEqual([]);
    expect(webPreferencesViolations({ ...REQUIRED_WEB_PREFERENCES, sandbox: false })).toEqual([
      'sandbox',
    ]);
    expect(
      webPreferencesViolations({
        ...REQUIRED_WEB_PREFERENCES,
        nodeIntegration: true,
        webviewTag: true,
      }),
    ).toEqual(['nodeIntegration', 'webviewTag']);
    const { contextIsolation: _omitted, ...missing } = REQUIRED_WEB_PREFERENCES;
    expect(webPreferencesViolations(missing)).toEqual(['contextIsolation']);
    expect(webPreferencesViolations(undefined)).toHaveLength(
      Object.keys(REQUIRED_WEB_PREFERENCES).length,
    );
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
