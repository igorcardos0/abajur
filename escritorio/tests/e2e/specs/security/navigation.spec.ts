// Gate O3 ("Navegação e janelas"): the renderer cannot leave app://escritorio/, open windows, attach webviews
// or open DevTools. Every blocked attempt is logged by the main process as `[security] blocked <kind>: <url>`.
import { expect, test } from '../../helpers/fixtures.ts';
import { isAppUrl } from '../../helpers/launch.ts';

test.describe('navigation and windows', () => {
  test('window.open returns null and no window appears', async ({ desktop }) => {
    const { app, page, mainLog } = desktop;
    const returned = await page.evaluate(() => window.open('https://example.com/') as unknown);
    expect(returned).toBeNull();
    await expect
      .poll(() => mainLog.blockedOf('window.open'))
      .toContainEqual(expect.stringContaining('https://example.com'));
    expect(app.windows()).toHaveLength(1);
  });

  test('a target=_blank link opens nothing', async ({ desktop }) => {
    const { app, page, mainLog } = desktop;
    await page.evaluate(() => {
      const link = document.createElement('a');
      link.id = 'external-blank';
      link.href = 'https://example.com/blank';
      link.target = '_blank';
      link.textContent = 'external';
      document.body.append(link);
    });
    await page.locator('#external-blank').click();
    await expect
      .poll(() => mainLog.blockedOf('window.open'))
      .toContainEqual(expect.stringContaining('https://example.com/blank'));
    expect(app.windows()).toHaveLength(1);
    expect(isAppUrl(page.url()), page.url()).toBe(true);
  });

  test('navigating the window to an external site is blocked', async ({ desktop }) => {
    const { page, mainLog } = desktop;
    await page.evaluate(() => {
      window.location.href = 'https://example.com/';
    });
    await expect
      .poll(() => mainLog.blockedOf('navigation'))
      .toContainEqual(expect.stringContaining('https://example.com/'));
    expect(isAppUrl(page.url()), page.url()).toBe(true);
  });

  test('clicking a same-window link to an external site is blocked', async ({ desktop }) => {
    const { page, mainLog } = desktop;
    await page.evaluate(() => {
      const link = document.createElement('a');
      link.id = 'external-self';
      link.href = 'https://example.com/self';
      link.textContent = 'external';
      document.body.append(link);
    });
    // The navigation is cancelled by the main process: do not wait for it to "finish".
    await page.locator('#external-self').click({ noWaitAfter: true });
    await expect
      .poll(() => mainLog.blockedOf('navigation'))
      .toContainEqual(expect.stringContaining('https://example.com/self'));
    expect(isAppUrl(page.url()), page.url()).toBe(true);
  });

  test('navigating to a local file (file://) is refused by Chromium', async ({ desktop }) => {
    const { page } = desktop;
    await page.evaluate(() => {
      window.location.href = 'file:///C:/Windows/win.ini';
    });
    // Chromium refuses the load before any navigation event reaches the main process.
    await expect
      .poll(() => desktop.consoleLines.join(' | '))
      .toContain('Not allowed to load local resource: file:///C:/Windows/win.ini');
    expect(isAppUrl(page.url()), page.url()).toBe(true);
  });

  for (const target of ['app://other-host/index.html', 'http://127.0.0.1:3417/']) {
    test(`navigating to ${target} is blocked`, async ({ desktop }) => {
      const { page, mainLog } = desktop;
      await page.evaluate((url) => {
        window.location.href = url;
      }, target);
      await expect
        .poll(() => mainLog.blockedOf('navigation'))
        .toContainEqual(expect.stringContaining(target));
      expect(isAppUrl(page.url()), page.url()).toBe(true);
    });
  }

  test('an injected iframe cannot load anything (frame-src none)', async ({ desktop }) => {
    const { page } = desktop;
    await page.evaluate(() => {
      const frame = document.createElement('iframe');
      frame.src = 'https://example.com/';
      document.body.append(frame);
    });
    await expect
      .poll(() =>
        page.evaluate(() => (window.__cspViolations ?? []).map((violation) => violation.directive)),
      )
      .toContain('frame-src');
    // The frame element exists but nothing was loaded into it.
    expect(
      page
        .frames()
        .map((frame) => frame.url())
        .filter((url) => url.startsWith('https:')),
    ).toEqual([]);
  });

  test('the window is created with the hardened webPreferences', async ({ desktop }) => {
    const preferences = await desktop.app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      // getLastWebPreferences() exists at runtime but is missing from Electron's type definitions.
      const contents = window?.webContents as unknown as
        { getLastWebPreferences(): Record<string, unknown> } | undefined;
      const web = contents?.getLastWebPreferences();
      return {
        sandbox: web?.sandbox,
        contextIsolation: web?.contextIsolation,
        nodeIntegration: web?.nodeIntegration,
        webviewTag: web?.webviewTag,
        webSecurity: web?.webSecurity,
        allowRunningInsecureContent: web?.allowRunningInsecureContent,
      };
    });
    expect(preferences).toEqual({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    });
  });

  test('DevTools cannot be opened in production', async ({ desktop }) => {
    const opened = await desktop.app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      window?.webContents.openDevTools({ mode: 'detach' });
      return window?.webContents.isDevToolsOpened() ?? null;
    });
    expect(opened).toBe(false);
  });

  test('there is no application menu in production (no reload or DevTools shortcuts)', async ({
    desktop,
  }) => {
    const hasMenu = await desktop.app.evaluate(({ Menu }) => Menu.getApplicationMenu() !== null);
    expect(hasMenu).toBe(false);
  });
});
