// Launches a demo page (demo/dist/*.html) in the package's Electron window under Playwright (`_electron`).

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { _electron, type ElectronApplication, type Page } from 'playwright-core';

const require = createRequire(import.meta.url);

export const PACKAGE_DIR = path.resolve(import.meta.dirname, '..', '..');
export const DIST_DIR = path.join(PACKAGE_DIR, 'demo', 'dist');
const MAIN = path.join(PACKAGE_DIR, 'test', 'electron', 'main.mjs');

export function electronExecutable(): string {
  const executable: unknown = require('electron');
  if (typeof executable !== 'string')
    throw new Error('The electron package did not return a path.');
  return executable;
}

function electronEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

export interface Launched {
  readonly app: ElectronApplication;
  readonly page: Page;
}

export async function launchDemo(
  page: 'bench' | 'visual',
  opts: { width: number; height: number; query?: Record<string, string>; hidden?: boolean },
): Promise<Launched> {
  const file = path.join(DIST_DIR, `${page}.html`);
  if (!existsSync(file))
    throw new Error(
      `Missing ${path.relative(PACKAGE_DIR, file)}: run the build first (pnpm build).`,
    );
  const app = await _electron.launch({
    executablePath: electronExecutable(),
    args: [
      MAIN,
      `--page=${file}`,
      `--width=${String(opts.width)}`,
      `--height=${String(opts.height)}`,
      `--query=${new URLSearchParams(opts.query ?? {}).toString()}`,
      ...(opts.hidden === true ? ['--hidden=1'] : []),
      '--force-device-scale-factor=1',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
    cwd: PACKAGE_DIR,
    env: electronEnv(),
    chromiumSandbox: true,
    timeout: 60_000,
  });
  try {
    const win = await app.firstWindow();
    win.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning')
        console.error(`[page ${m.type()}] ${m.text()}`);
    });
    win.on('pageerror', (e) => {
      console.error(`[page error] ${e.message}`);
    });
    return { app, page: win };
  } catch (error) {
    await app.close();
    throw error;
  }
}
