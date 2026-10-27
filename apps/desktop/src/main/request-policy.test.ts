import { describe, expect, it } from 'vitest';

import type { RendererTarget } from './env.ts';
import { isAllowedNetworkRequest } from './request-policy.ts';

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
