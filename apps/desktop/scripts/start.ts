// `pnpm --filter @escritorio/desktop start`: runs the built app in production mode (app://), without packaging.
// Needs `pnpm build` at the repository root (apps/web/out + apps/desktop/dist).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { electronEnv, electronExecutable } from './lib/electron.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const required = [
  path.join(DESKTOP_DIR, 'dist', 'main', 'index.mjs'),
  path.join(DESKTOP_DIR, '..', 'web', 'out', 'index.html'),
];
const missing = required.filter((file) => !existsSync(file));
if (missing.length > 0) {
  console.error(
    `Missing build output:\n  ${missing.join('\n  ')}\nRun "pnpm build" at the repository root.`,
  );
  process.exit(1);
}

// ESCRITORIO_RENDERER_URL is removed on purpose: `start` is always production mode.
const child = spawn(electronExecutable(), [DESKTOP_DIR], {
  cwd: DESKTOP_DIR,
  env: electronEnv(undefined),
  stdio: 'inherit',
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    child.kill(signal);
  });
}

child.on('exit', (code, signal) => {
  process.exit(code ?? (signal === null ? 0 : 1));
});
