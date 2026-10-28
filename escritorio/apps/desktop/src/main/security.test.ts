// SEC-025 / SR-082 / SR-085: what hardenSession and hardenWebContents register on a session. The Electron objects are
// replaced by recorders, so no window and no Electron process is needed.
import type { Session, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import type { RendererTarget } from './env.ts';
import { hardenSession, hardenWebContents } from './security.ts';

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
