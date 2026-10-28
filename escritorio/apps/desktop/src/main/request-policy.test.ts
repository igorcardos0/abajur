import { describe, expect, it } from 'vitest';

import type { RendererTarget } from './env.ts';
import { isAllowedNetworkRequest, isAllowedRequest } from './request-policy.ts';

const production: RendererTarget = {
  mode: 'production',
  origin: 'app://escritorio',
  entryUrl: 'app://escritorio/',
};
const development: RendererTarget = {
  mode: 'development',
  origin: 'http://127.0.0.1:3417',
  entryUrl: 'http://127.0.0.1:3417/',
};

describe('isAllowedNetworkRequest', () => {
  it('blocks every network request in production', () => {
    for (const url of [
      'https://example.com/',
      'http://127.0.0.1:3417/',
      'ws://127.0.0.1:3417/',
      'file:///C:/x',
    ]) {
      expect(isAllowedNetworkRequest(url, production)).toBe(false);
    }
  });

  it('allows only the dev server (http + HMR WebSocket) in development', () => {
    expect(
      isAllowedNetworkRequest('http://127.0.0.1:3417/_next/static/chunks/a.js', development),
    ).toBe(true);
    expect(isAllowedNetworkRequest('ws://127.0.0.1:3417/_next/webpack-hmr', development)).toBe(
      true,
    );
    expect(isAllowedNetworkRequest('https://127.0.0.1:3417/', development)).toBe(false);
    expect(isAllowedNetworkRequest('http://127.0.0.1:9229/json', development)).toBe(false);
    expect(isAllowedNetworkRequest('https://example.com/', development)).toBe(false);
    expect(isAllowedNetworkRequest('http://user@127.0.0.1:3417/', development)).toBe(false);
    expect(isAllowedNetworkRequest('file:///C:/Windows/win.ini', development)).toBe(false);
  });
});

describe('isAllowedRequest (filter <all_urls>, SEC-025 / SR-085)', () => {
  it('production: only our own scheme, data: and blobs made from our origin', () => {
    for (const url of [
      'app://escritorio/',
      'app://escritorio/_next/static/app.js',
      'data:image/png;base64,AAAA',
      'blob:app://escritorio/0f2c3a52-7a56-4c31-8f4e-1d6d8a3c9a11',
    ]) {
      expect(isAllowedRequest(url, production), url).toBe(true);
    }
  });

  it.each([
    'https://example.com/a.png',
    'http://127.0.0.1:3417/',
    'ws://127.0.0.1:3417/',
    'wss://example.com/',
    'ftp://example.com/file',
    'file:///C:/Windows/win.ini',
    'app://outro-host/index.html',
    'app://user:pass@escritorio/',
    'blob:https://example.com/0f2c',
    'blob:null/0f2c',
    'devtools://devtools/bundled/devtools_app.html',
    'chrome-extension://abcdef/page.html',
    'filesystem:app://escritorio/temporary/x',
    'chrome://gpu',
    'not a url',
  ])('production cancels %s', (url) => {
    expect(isAllowedRequest(url, production)).toBe(false);
  });

  it('development: also the dev server, its blobs and devtools:, but still no other host', () => {
    expect(isAllowedRequest('http://127.0.0.1:3417/_next/x.js', development)).toBe(true);
    expect(isAllowedRequest('ws://127.0.0.1:3417/_next/webpack-hmr', development)).toBe(true);
    expect(isAllowedRequest('blob:http://127.0.0.1:3417/0f2c', development)).toBe(true);
    expect(isAllowedRequest('devtools://devtools/bundled/x.html', development)).toBe(true);
    expect(isAllowedRequest('https://example.com/', development)).toBe(false);
    expect(isAllowedRequest('ftp://127.0.0.1:3417/', development)).toBe(false);
    expect(isAllowedRequest('http://127.0.0.1:3418/', development)).toBe(false);
  });
});
