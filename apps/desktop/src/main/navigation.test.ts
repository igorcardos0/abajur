import { describe, expect, it } from 'vitest';

import { isAllowedNavigation } from './navigation.ts';

describe('isAllowedNavigation (production origin app://escritorio)', () => {
  const origin = 'app://escritorio';

  it.each([
    'app://escritorio/',
    'app://escritorio/agentes/',
    'app://escritorio/x?y=1#z',
    'APP://escritorio/',
  ])('allows %s', (url) => {
    expect(isAllowedNavigation(url, origin)).toBe(true);
  });

  it.each([
    'https://example.com/',
    'http://127.0.0.1:3417/',
    'app://other/',
    'app://escritorio.evil/',
    // Chromium lower-cases the host of standard schemes before emitting events; anything else fails closed.
    'app://ESCRITORIO/',
    'app://user:pass@escritorio/',
    'file:///C:/Windows/win.ini',
    'javascript:alert(1)',
    'data:text/html,<h1>x</h1>',
    'about:blank',
    'chrome://settings',
    'devtools://devtools/bundled/inspector.html',
    'not a url',
    '',
  ])('blocks %s', (url) => {
    expect(isAllowedNavigation(url, origin)).toBe(false);
  });
});

describe('isAllowedNavigation (development origin http://127.0.0.1:3417)', () => {
  const origin = 'http://127.0.0.1:3417';

  it('allows the dev server only', () => {
    expect(isAllowedNavigation('http://127.0.0.1:3417/agentes/', origin)).toBe(true);
    expect(isAllowedNavigation('http://127.0.0.1:3418/', origin)).toBe(false);
    expect(isAllowedNavigation('http://localhost:3417/', origin)).toBe(false);
    expect(isAllowedNavigation('https://127.0.0.1:3417/', origin)).toBe(false);
    expect(isAllowedNavigation('http://127.0.0.1:3417@evil.com/', origin)).toBe(false);
    expect(isAllowedNavigation('app://escritorio/', origin)).toBe(false);
  });
});
