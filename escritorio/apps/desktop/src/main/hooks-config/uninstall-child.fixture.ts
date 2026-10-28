// Child process of the `--escritorio-uninstall-hooks` test: the same function main/index.ts runs, then the exit code.
// The test passes a temporary environment (settings path variable, LOCALAPPDATA); nothing here has a default path.
import { isUninstallHooksMode, runUninstallHooksMode } from './uninstall-mode.ts';

if (!isUninstallHooksMode(process.argv)) process.exit(3);
const localAppData = process.env.LOCALAPPDATA;
const code = await runUninstallHooksMode({
  env: process.env,
  isPackaged: false,
  resourcesPath: process.cwd(),
  appPath: process.cwd(),
  resolveDataDir: () => {
    if (localAppData === undefined) throw new Error('no LOCALAPPDATA');
    return `${localAppData}\\Escritorio`;
  },
});
process.exit(code);
