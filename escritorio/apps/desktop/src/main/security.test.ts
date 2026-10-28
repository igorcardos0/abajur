// SEC-025 / SR-082 / SR-085: what hardenSession and hardenWebContents register on a session. The Electron objects are
// replaced by recorders, so no window and no Electron process is needed.
import type { Session, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import type { RendererTarget } from './env.ts';
import { hardenSession, hardenWebContents } from './security.ts';

const development: RendererTarget = {
  mode: 'development',
  origin: 'http://127.0.0.1:3417',
  entryUrl: 'http://127.0.0.1:3417/',
};

const production: RendererTarget = {
  mode: 'production',
  origin: 'app://escritorio',
  entryUrl: 'app://escritorio/',
};

type AnyFunction = (...args: unknown[]) => void;

function fakeSession() {
  const events = new Map<string, AnyFunction>();
  const onBeforeRequest = vi.fn<(filter: { urls: string[] }, listener: AnyFunction) => void>();
  const mocks = {
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setDevicePermissionHandler: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn(),
    setBluetoothPairingHandler: vi.fn(),
    setSpellCheckerEnabled: vi.fn(),
    on: vi.fn((event: string, listener: AnyFunction) => {
      events.set(event, listener);
    }),
    webRequest: { onBeforeRequest, onHeadersReceived: vi.fn() },
  };
  return { session: mocks as unknown as Session, mocks, events, onBeforeRequest };
}

describe('hardenSession', () => {
  it('denies every permission, device chooser and Bluetooth pairing, and turns the spell checker off', () => {
    const { session, mocks, events } = fakeSession();
    hardenSession(session, production);

    const answer = vi.fn();
    (mocks.setPermissionRequestHandler.mock.calls[0]?.[0] as AnyFunction)({}, 'media', answer);
    expect(answer).toHaveBeenCalledWith(false);
    expect((mocks.setPermissionCheckHandler.mock.calls[0]?.[0] as () => boolean)()).toBe(false);
    expect((mocks.setDevicePermissionHandler.mock.calls[0]?.[0] as () => boolean)()).toBe(false);

    const pairing = vi.fn();
    (mocks.setBluetoothPairingHandler.mock.calls[0]?.[0] as AnyFunction)({}, pairing);
    expect(pairing).toHaveBeenCalledWith({ confirmed: false });

    expect(mocks.setSpellCheckerEnabled).toHaveBeenCalledWith(false);

    const choosers: [string, unknown[]][] = [
      ['select-hid-device', [null]],
      ['select-serial-port', ['']],
      ['select-usb-device', []],
    ];
    for (const [name, cancelWith] of choosers) {
      const listener = events.get(name);
      expect(listener, name).toBeDefined();
      const event = { preventDefault: vi.fn() };
      const callback = vi.fn();
      if (name === 'select-serial-port') listener?.(event, [], {}, callback);
      else listener?.(event, {}, callback);
      expect(event.preventDefault, name).toHaveBeenCalled();
      expect(callback, name).toHaveBeenCalledWith(...cancelWith);
    }
  });

  it('filters every scheme (<all_urls>) and cancels what the request policy refuses', () => {
    const { session, onBeforeRequest } = fakeSession();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    hardenSession(session, production);
    const [filter, listener] = onBeforeRequest.mock.calls[0] ?? [];
    expect(filter).toEqual({ urls: ['<all_urls>'] });
    const decide = (url: string) => {
      const callback = vi.fn();
      listener?.({ url }, callback);
      return callback.mock.calls[0]?.[0] as { cancel: boolean };
    };
    expect(decide('app://escritorio/index.html').cancel).toBe(false);
    expect(decide('https://example.com/').cancel).toBe(true);
    expect(decide('ftp://example.com/x').cancel).toBe(true);
    expect(decide('file:///C:/Windows/win.ini').cancel).toBe(true);
  });

  it('is idempotent per session (session-created and the explicit call may both arrive)', () => {
    const { session, mocks } = fakeSession();
    hardenSession(session, production);
    hardenSession(session, production);
    expect(mocks.setSpellCheckerEnabled).toHaveBeenCalledTimes(1);
    expect(mocks.on).toHaveBeenCalledTimes(3);
  });
});

/** Runs the registered `onBeforeRequest` listener on `url` and returns whether the request was cancelled. */
function decideRequest(session: ReturnType<typeof fakeSession>, url: string): boolean {
  const listener = session.onBeforeRequest.mock.calls[0]?.[1];
  const callback = vi.fn();
  listener?.({ url }, callback);
  expect(callback).toHaveBeenCalledTimes(1);
  return (callback.mock.calls[0]?.[0] as { cancel: boolean }).cancel;
}

describe('hardenSession: permissions (QA-115)', () => {
  const PERMISSIONS = [
    'media',
    'geolocation',
    'notifications',
    'midi',
    'midiSysex',
    'pointerLock',
    'fullscreen',
    'openExternal',
    'clipboard-read',
    'clipboard-sanitized-write',
    'display-capture',
    'hid',
    'serial',
    'usb',
    'idle-detection',
    'window-management',
    'unknown',
  ];

  it.each([production, development])('denies every permission request in $mode mode', (target) => {
    const { session, mocks } = fakeSession();
    hardenSession(session, target);
    const handler = mocks.setPermissionRequestHandler.mock.calls[0]?.[0] as AnyFunction;
    for (const permission of PERMISSIONS) {
      const answer = vi.fn();
      handler({ getURL: () => 'app://escritorio/' }, permission, answer, {
        requestingUrl: 'app://escritorio/',
      });
      expect(answer, permission).toHaveBeenCalledTimes(1);
      expect(answer, permission).toHaveBeenCalledWith(false);
    }
  });

  it.each([production, development])(
    'answers false to every permission check in $mode mode',
    (target) => {
      const { session, mocks } = fakeSession();
      hardenSession(session, target);
      const check = mocks.setPermissionCheckHandler.mock.calls[0]?.[0] as (
        ...a: unknown[]
      ) => boolean;
      for (const permission of PERMISSIONS) {
        expect(check({}, permission, 'app://escritorio/', {}), permission).toBe(false);
        expect(check(null, permission, 'https://example.com/', {}), permission).toBe(false);
      }
    },
  );

  it('answers no to device permissions and cancels display-media requests', () => {
    const { session, mocks } = fakeSession();
    hardenSession(session, production);
    const device = mocks.setDevicePermissionHandler.mock.calls[0]?.[0] as (d: unknown) => boolean;
    expect(device({ deviceType: 'hid', origin: 'app://escritorio' })).toBe(false);
    expect(device({ deviceType: 'usb', origin: 'https://example.com' })).toBe(false);
    const media = mocks.setDisplayMediaRequestHandler.mock.calls[0]?.[0] as AnyFunction;
    const callback = vi.fn();
    media({}, callback);
    expect(callback).toHaveBeenCalledWith(null);
  });

  it('hardens each session once and independently of the others', () => {
    const a = fakeSession();
    const b = fakeSession();
    hardenSession(a.session, production);
    hardenSession(b.session, production);
    hardenSession(a.session, development); // the second call for `a` is ignored, whatever the target
    expect(a.mocks.setPermissionCheckHandler).toHaveBeenCalledTimes(1);
    expect(b.mocks.setPermissionCheckHandler).toHaveBeenCalledTimes(1);
    expect(a.onBeforeRequest).toHaveBeenCalledTimes(1);
    expect(a.mocks.webRequest.onHeadersReceived).not.toHaveBeenCalled();
  });
});

describe('hardenSession: network (QA-115)', () => {
  it('production: only the app protocol, data: and our own blob: pass; every network scheme is cancelled', () => {
    const fake = fakeSession();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    hardenSession(fake.session, production);
    const allowed = [
      'app://escritorio/',
      'app://escritorio/_next/static/chunk.js?x=1',
      'data:text/plain;base64,AAAA',
      'blob:app://escritorio/0b1c2d3e-0000-4000-8000-000000000000',
    ];
    const cancelled = [
      'http://127.0.0.1:3417/',
      'http://localhost/',
      'https://example.com/',
      'https://api.anthropic.com/v1/messages',
      'ws://127.0.0.1:3417/_next/webpack-hmr',
      'wss://example.com/socket',
      'ftp://example.com/x',
      'file:///C:/Windows/win.ini',
      'chrome-extension://abcdefghijklmnop/index.html',
      'filesystem:app://escritorio/temporary/x',
      'devtools://devtools/bundled/inspector.html',
      'app://evil/index.html',
      'app://user:pass@escritorio/',
      'blob:https://example.com/0b1c2d3e',
      'blob:app://evil/0b1c2d3e',
      'not a url',
      '',
    ];
    for (const url of allowed) expect(decideRequest(fake, url), url).toBe(false);
    warn.mockClear();
    for (const url of cancelled) expect(decideRequest(fake, url), url).toBe(true);
    expect(warn).toHaveBeenCalledTimes(cancelled.length);
    expect(warn).toHaveBeenCalledWith('[security] blocked request: https://example.com/');
  });

  it('does not replace any response header in production', () => {
    const fake = fakeSession();
    hardenSession(fake.session, production);
    expect(fake.mocks.webRequest.onHeadersReceived).not.toHaveBeenCalled();
  });

  it('development: only the dev origin over http and ws is added; other hosts, ports and schemes stay cancelled', () => {
    const fake = fakeSession();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    hardenSession(fake.session, development);
    expect(decideRequest(fake, 'app://escritorio/')).toBe(false);
    expect(decideRequest(fake, 'http://127.0.0.1:3417/_next/static/a.js')).toBe(false);
    expect(decideRequest(fake, 'ws://127.0.0.1:3417/_next/webpack-hmr')).toBe(false);
    expect(decideRequest(fake, 'devtools://devtools/bundled/inspector.html')).toBe(false);
    for (const url of [
      'http://127.0.0.1:3000/',
      'http://localhost:3417/',
      'http://127.0.0.1/',
      'https://127.0.0.1:3417/',
      'wss://127.0.0.1:3417/',
      'http://user:pw@127.0.0.1:3417/',
      'https://example.com/',
      'file:///C:/Windows/win.ini',
    ]) {
      expect(decideRequest(fake, url), url).toBe(true);
    }
  });

  it('development: replaces the CSP headers of the dev server responses, and only those', () => {
    const fake = fakeSession();
    hardenSession(fake.session, development);
    const [filter, listener] = fake.mocks.webRequest.onHeadersReceived.mock.calls[0] as [
      { urls: string[] },
      AnyFunction,
    ];
    expect(filter).toEqual({ urls: ['http://127.0.0.1:3417/*'] });
    const callback = vi.fn();
    listener(
      {
        responseHeaders: {
          'content-security-policy': ["script-src 'unsafe-inline' https://evil.example"],
          'Content-Security-Policy-Report-Only': ['x'],
          'Content-Type': ['text/html'],
        },
      },
      callback,
    );
    const headers = (callback.mock.calls[0]?.[0] as { responseHeaders: Record<string, string[]> })
      .responseHeaders;
    expect(Object.keys(headers).sort()).toEqual([
      'Content-Security-Policy',
      'Content-Security-Policy-Report-Only',
      'Content-Type',
    ]);
    expect(headers['Content-Type']).toEqual(['text/html']);
    expect(headers['Content-Security-Policy']?.[0]).toContain('ws://127.0.0.1:3417');
    expect(headers['Content-Security-Policy']?.[0]).not.toContain('evil.example');
    expect(headers['Content-Security-Policy-Report-Only']).toEqual([
      "require-trusted-types-for 'script'",
    ]);
    // A response without headers still gets the policy.
    const bare = vi.fn();
    listener({}, bare);
    expect(
      Object.keys((bare.mock.calls[0]?.[0] as { responseHeaders: object }).responseHeaders),
    ).toEqual(['Content-Security-Policy', 'Content-Security-Policy-Report-Only']);
  });
});

describe('hardenWebContents', () => {
  it('cancels the Bluetooth chooser and denies window.open and <webview>', () => {
    const handlers = new Map<string, AnyFunction>();
    let openHandler: ((details: { url: string }) => { action: string }) | undefined;
    const contents = {
      on: (event: string, listener: AnyFunction) => handlers.set(event, listener),
      setWindowOpenHandler: (handler: typeof openHandler) => {
        openHandler = handler;
      },
    } as unknown as WebContents;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    hardenWebContents(contents, production);

    const event = { preventDefault: vi.fn() };
    const callback = vi.fn();
    handlers.get('select-bluetooth-device')?.(event, [], callback);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(callback).toHaveBeenCalledWith('');

    const webview = { preventDefault: vi.fn() };
    handlers.get('will-attach-webview')?.(webview);
    expect(webview.preventDefault).toHaveBeenCalled();
    expect(openHandler?.({ url: 'https://example.com' })).toEqual({ action: 'deny' });
  });
});

describe('hardenWebContents: navigation and windows (QA-115)', () => {
  function harness(target: RendererTarget) {
    const handlers = new Map<string, AnyFunction>();
    let openHandler: ((details: { url: string }) => { action: string }) | undefined;
    const contents = {
      on: (event: string, listener: AnyFunction) => handlers.set(event, listener),
      setWindowOpenHandler: (handler: typeof openHandler) => {
        openHandler = handler;
      },
    } as unknown as WebContents;
    hardenWebContents(contents, target);
    return { handlers, open: (url: string) => openHandler?.({ url }) };
  }

  it.each(['will-navigate', 'will-frame-navigate', 'will-redirect'])(
    '%s stays inside the app origin and cancels anything else',
    (name) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { handlers } = harness(production);
      const attempt = (url: string) => {
        const event = { url, preventDefault: vi.fn() };
        handlers.get(name)?.(event);
        return event.preventDefault.mock.calls.length > 0;
      };
      expect(attempt('app://escritorio/office')).toBe(false);
      expect(attempt('https://example.com/')).toBe(true);
      expect(attempt('http://127.0.0.1:3417/')).toBe(true);
      expect(attempt('file:///C:/Windows/win.ini')).toBe(true);
      expect(attempt('app://evil/')).toBe(true);
      expect(attempt('app://user:pw@escritorio/')).toBe(true);
      expect(attempt('javascript:alert(1)')).toBe(true);
      expect(warn).toHaveBeenCalledTimes(6);
    },
  );

  it('development: navigation is allowed on the dev origin only', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { handlers } = harness(development);
    const blocked = (url: string) => {
      const event = { url, preventDefault: vi.fn() };
      handlers.get('will-navigate')?.(event);
      return event.preventDefault.mock.calls.length > 0;
    };
    expect(blocked('http://127.0.0.1:3417/office')).toBe(false);
    expect(blocked('app://escritorio/')).toBe(true);
    expect(blocked('https://example.com/')).toBe(true);
  });

  it('window.open is denied whatever the URL, including our own', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { open } = harness(production);
    for (const url of ['https://example.com', 'app://escritorio/', 'about:blank', '']) {
      expect(open(url), url).toEqual({ action: 'deny' });
    }
  });
});
