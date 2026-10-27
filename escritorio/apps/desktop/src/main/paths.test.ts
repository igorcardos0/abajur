import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { contentTypeFor, DEFAULT_CONTENT_TYPE } from './mime.ts';
import { resolvePreloadPath, resolveRendererRoot, resolveUserDataDir } from './paths.ts';

describe('resolveRendererRoot', () => {
  it('uses apps/web/out next to apps/desktop when not packaged', () => {
    const appPath = path.resolve('/repo/apps/desktop');
    expect(resolveRendererRoot({ isPackaged: false, appPath, resourcesPath: '/ignored' })).toBe(
      path.resolve('/repo/apps/web/out'),
    );
  });

  it('uses <resources>/renderer when packaged', () => {
    const resourcesPath = path.resolve('/Program Files/Escritorio/resources');
    expect(resolveRendererRoot({ isPackaged: true, appPath: '/ignored', resourcesPath })).toBe(
      path.join(resourcesPath, 'renderer'),
    );
  });
});

describe('resolvePreloadPath', () => {
  it('points at the bundled preload next to the bundled main', () => {
    expect(resolvePreloadPath(path.resolve('/repo/apps/desktop/dist/main'))).toBe(
      path.resolve('/repo/apps/desktop/dist/preload/index.cjs'),
    );
  });
});

describe('contentTypeFor', () => {
  it.each([
    ['index.html', 'text/html; charset=utf-8'],
    ['a.js', 'text/javascript; charset=utf-8'],
    ['a.css', 'text/css; charset=utf-8'],
    ['a.json', 'application/json; charset=utf-8'],
    ['a.js.map', 'application/json; charset=utf-8'],
    ['index.txt', 'text/plain; charset=utf-8'],
    ['logo.svg', 'image/svg+xml'],
    ['sprite.PNG', 'image/png'],
    ['favicon.ico', 'image/x-icon'],
    ['font.woff2', 'font/woff2'],
    ['file.unknown', DEFAULT_CONTENT_TYPE],
    ['no-extension', DEFAULT_CONTENT_TYPE],
  ])('%s -> %s', (file, type) => {
    expect(contentTypeFor(file)).toBe(type);
  });
});

describe('resolveUserDataDir', () => {
  it('keeps production data in %APPDATA%/Escritorio and development data apart', () => {
    const appData = path.resolve('/Users/u/AppData/Roaming');
    expect(resolveUserDataDir(appData, 'production')).toBe(path.join(appData, 'Escritorio'));
    expect(resolveUserDataDir(appData, 'development')).toBe(path.join(appData, 'Escritorio-dev'));
  });
});
