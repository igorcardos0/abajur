// Runs a command with the Next.js and Turborepo telemetry switched off (SR-152, SEC-032).
// Usage: node scripts/no-telemetry.mjs turbo run build
// Environment variables instead of `turbo telemetry disable` / `next telemetry disable`, which write a global
// config outside the repository. Cross-platform (no `VAR=1 cmd` or `set VAR=1&&`).
import { spawnSync } from 'node:child_process';

const [command, ...args] = process.argv.slice(2);
if (command === undefined) {
  console.error('usage: node scripts/no-telemetry.mjs <command> [args...]');
  process.exit(2);
}
const result = spawnSync(command, args, {
  stdio: 'inherit',
  // pnpm puts node_modules/.bin on PATH; on Windows the binaries there are .cmd shims.
  shell: process.platform === 'win32',
  windowsHide: true,
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', TURBO_TELEMETRY_DISABLED: '1' },
});
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
