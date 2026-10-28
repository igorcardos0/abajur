import { describe, expect, it } from 'vitest';

import { checkSender, frameOrigin } from './sender.ts';
import { fakeWindow } from './test-support.ts';

describe('frameOrigin', () => {
  it.each([
    ['app://escritorio/index.html', 'app://escritorio'],
    ['app://escritorio/', 'app://escritorio'],
    ['http://127.0.0.1:3000/x?y', 'http://127.0.0.1:3000'],
    ['about:blank', null],
    ['data:text/html,x', null],
    ['file:///C:/x', null],
    ['app://u:p@escritorio/', null],
    ['not a url', null],
  ])('%s -> %s', (url, origin) => {
    expect(frameOrigin(url)).toBe(origin);
  });
});

describe('checkSender', () => {
  it('dev origin only when it is in the allowed list', () => {
    const w = fakeWindow('http://127.0.0.1:3000');
    const event = { sender: w.webContents, senderFrame: w.mainFrame };
    expect(checkSender(event, w.window, ['app://escritorio'])).toBe('origin_not_allowed');
    expect(checkSender(event, w.window, ['app://escritorio', 'http://127.0.0.1:3000'])).toBe('ok');
    expect(checkSender(event, null, ['http://127.0.0.1:3000'])).toBe('no_window');
  });
});
