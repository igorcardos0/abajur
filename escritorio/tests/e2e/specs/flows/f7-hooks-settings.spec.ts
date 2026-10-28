// F7 (PLANO §13, fluxo 7): instalar e desinstalar os hooks preserva o settings.json.
import { expect, test } from '../../helpers/fixtures.ts';

test.describe('F7: hooks install and uninstall', () => {
  test.fixme(
    'F7 - instalar/desinstalar hooks preserva settings.json',
    {
      annotation: {
        type: 'fixme',
        description:
          'aguarda o instalador de hooks (O1-BE-02) ligado à tela de configuração (O2-BE-03 e O2-FE-02)',
      },
    },
    async ({ desktop }) => {
      const { page } = desktop;
      // Steps (NEVER touches the real ~/.claude: the installer runs against a temporary settings.json):
      // 1. Create a temporary settings.json with the user hooks, permissions and unknown keys; keep a
      //    byte-for-byte copy.
      // 2. Launch the app pointing the installer at that file (env var of the installer, see the pedidos).
      // 3. Settings > Hooks > Instalar: our entries are added, a backup is written, everything else is
      //    identical (parse both JSON files and compare the rest).
      await page.getByRole('link', { name: 'Configurações' }).click();
      await page.getByRole('button', { name: 'Instalar hooks' }).click();
      await expect(page.getByRole('status')).toContainText('Hooks instalados');
      // 4. Uninstall: zero entries of ours remain, the backup is present, and the file equals the original
      //    byte for byte (including key order and indentation).
      await page.getByRole('button', { name: 'Desinstalar hooks' }).click();
      await expect(page.getByRole('status')).toContainText('Hooks removidos');
    },
  );
});
