// SR-079 (E2E): toda janela do app é feita pela fábrica (webPreferences da tabela §4.12); qualquer WebContents fora dela é
// destruído pela guarda de `web-contents-created`; o renderer não tem Node (EL-01) e `<webview>` não cria WebContents (EL-02).
// Threat model v1.2, SR-079 "Como verificar": `typeof process`, `typeof require` = "undefined" em todas as janelas; uma
// janela de teste com `sandbox: false` é destruída. O main só é tocado por `app.evaluate` (código do teste no processo
// principal do app sob teste, na janela oculta); nada aqui abre uma janela visível: as janelas de teste usam `show: false`.
import { waitForRuntime } from '../../helpers/app.ts';
import { expect, test } from '../../helpers/fixtures.ts';
import { isAppUrl } from '../../helpers/launch.ts';

test.describe('SR-079: janelas e WebContents', () => {
  test('o renderer não tem Node: process, require, module, Buffer e global são undefined em todas as janelas', async ({
    desktop,
  }) => {
    const { app } = desktop;
    await waitForRuntime(desktop.page);
    const windows = app.windows();
    expect(windows.length).toBeGreaterThanOrEqual(1);
    for (const window of windows) {
      const types = await window.evaluate(() => ({
        process: typeof (globalThis as Record<string, unknown>).process,
        require: typeof (globalThis as Record<string, unknown>).require,
        module: typeof (globalThis as Record<string, unknown>).module,
        exports: typeof (globalThis as Record<string, unknown>).exports,
        Buffer: typeof (globalThis as Record<string, unknown>).Buffer,
        global: typeof (globalThis as Record<string, unknown>).global,
        __dirname: typeof (globalThis as Record<string, unknown>).__dirname,
        electron: typeof (globalThis as Record<string, unknown>).electron,
      }));
      expect(types, window.url()).toEqual({
        process: 'undefined',
        require: 'undefined',
        module: 'undefined',
        exports: 'undefined',
        Buffer: 'undefined',
        global: 'undefined',
        __dirname: 'undefined',
        electron: 'undefined',
      });
    }
  });

  test('as webPreferences efetivas da janela são as da tabela: sandbox, isolamento, sem Node, sem webview', async ({
    desktop,
  }) => {
    const { app } = desktop;
    await waitForRuntime(desktop.page);
    const prefs = await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents as
        { getLastWebPreferences?: () => Record<string, unknown> } | undefined;
      // `getLastWebPreferences` é o que o Chromium efetivamente recebeu (ausente nas definições de tipos, presente no runtime).
      return typeof contents?.getLastWebPreferences === 'function'
        ? contents.getLastWebPreferences()
        : null;
    });
    test.skip(
      prefs === null,
      'NAO_DISPONIVEL: esta versão do Electron não expõe getLastWebPreferences',
    );
    expect(prefs).toMatchObject({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    });
    // O Electron não devolve em `getLastWebPreferences` as chaves cujo valor é o padrão `false` (`navigateOnDragDrop`):
    // ausente ou `false` é o mesmo estado; `true` é o que não pode haver.
    expect(prefs?.navigateOnDragDrop ?? false).toBe(false);
  });

  for (const [label, webPreferences] of [
    ['sandbox: false', { sandbox: false }],
    [
      'nodeIntegration: true e contextIsolation: false',
      { nodeIntegration: true, contextIsolation: false },
    ],
    ['sandbox: true, mas fora da fábrica de janelas', { sandbox: true }],
  ] as const) {
    test(`uma janela criada fora da fábrica (${label}) é destruída pela guarda`, async ({
      desktop,
    }) => {
      const { app, page, mainLog } = desktop;
      await waitForRuntime(page);
      const before = await app.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
      );
      expect(before).toBe(1);

      // `show: false`: a janela nunca aparece. A guarda corre depois do construtor (setImmediate), por isso se espera por estado.
      const id = await app.evaluate(({ BrowserWindow }, prefs) => {
        const window = new BrowserWindow({ show: false, webPreferences: prefs });
        return window.webContents.id;
      }, webPreferences);

      await expect
        .poll(
          () =>
            app.evaluate(({ webContents }, contentsId) => {
              const contents = webContents.fromId(contentsId);
              return contents === undefined || contents.isDestroyed();
            }, id),
          { message: 'o WebContents estranho foi destruído', timeout: 10_000 },
        )
        .toBe(true);
      await expect
        .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length))
        .toBe(1);

      // A janela legítima continua de pé e o app não saiu do lugar.
      expect(isAppUrl(page.url()), page.url()).toBe(true);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      test.info().annotations.push({
        type: 'guarda',
        description:
          mainLog.lines.filter((line) => line.includes('outside the window factory')).join(' | ') ||
          'sem linha no stdout do main',
      });
    });
  }

  test('EL-02: um <webview> inserido no DOM não cria WebContents', async ({ desktop }) => {
    const { app, page } = desktop;
    await waitForRuntime(page);
    const countContents = (): Promise<number> =>
      app.evaluate(({ webContents }) => webContents.getAllWebContents().length);
    const before = await countContents();
    await page.evaluate(() => {
      const view = document.createElement('webview');
      view.setAttribute('src', 'https://example.com/');
      view.setAttribute('preload', 'file:///C:/Windows/win.ini');
      document.body.append(view);
    });
    // Um tick de layout para o Chromium agir sobre o elemento; a contagem não pode subir.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => {
            resolve();
          }),
        ),
    );
    await expect.poll(countContents).toBe(before);
    expect(isAppUrl(page.url()), page.url()).toBe(true);
  });
});
