// Smoke: the production app opens a window with the building screen, hydrated, in a sandboxed renderer.
import { expect, test } from '../helpers/fixtures.ts';
import { waitForRuntime } from '../helpers/app.ts';
import { isAppUrl, waitForHydration } from '../helpers/launch.ts';

test.describe('smoke', () => {
  test('opens one window at app://escritorio/ with the right title, heading and language', async ({
    desktop,
  }) => {
    const { app, page } = desktop;

    expect(isAppUrl(page.url()), page.url()).toBe(true);
    expect(app.windows()).toHaveLength(1);
    await expect(page).toHaveTitle('Abajur');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Prédio');
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
  });

  test('React hydrates the page', async ({ desktop }) => {
    await waitForHydration(desktop.page);
    await expect(desktop.page.getByRole('main')).toBeVisible();
  });

  test('the sandboxed preload exposes only a frozen marker', async ({ desktop }) => {
    const preload = await desktop.page.evaluate(() => ({
      value: window.escritorioShell ?? null,
      frozen: window.escritorioShell === undefined ? null : Object.isFrozen(window.escritorioShell),
    }));
    expect(preload.value?.preload).toBe('escritorio');
    expect(preload.frozen).toBe(true);
  });

  test('the renderer has no Node.js globals (require, process, module)', async ({ desktop }) => {
    const globals = await desktop.page.evaluate(() => {
      const scope = globalThis as Record<string, unknown>;
      return {
        require: typeof scope.require,
        process: typeof scope.process,
        module: typeof scope.module,
      };
    });
    expect(globals).toEqual({ require: 'undefined', process: 'undefined', module: 'undefined' });
  });

  // QA-212: a janela carrega antes de os handlers do preload serem registrados; as primeiras chamadas do renderer
  // (getConnectionState, getHooksStatus, listSessions...) caem em "No handler registered" no log do main. A tela se
  // recupera sozinha, mas o log nasce com erros e, por alguns segundos, as faixas de aviso mostram "controle fora do ar"
  // e "hooks não instalados" sem que seja verdade. `test.fail` até a correção.
  test('the main process starts without errors in its log (QA-212)', async ({ desktop }) => {
    test.fail(true, 'QA-212: handlers IPC registrados depois de a janela carregar.');
    await waitForRuntime(desktop.page);
    const errors = desktop.mainLog.lines.filter((line) => /\b(error|uncaught|fatal)\b/i.test(line));
    expect(errors).toEqual([]);
  });

  test('each test runs with its own user data directory', async ({ desktop }) => {
    const userData = await desktop.app.evaluate(({ app }) => app.getPath('userData'));
    expect(userData).toBe(desktop.userDataDir);
  });
});
