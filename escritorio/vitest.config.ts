// Editor / ad-hoc entry point: `pnpm exec vitest` at the root runs every workspace project at once.
// CI and `pnpm test` run each package's own `test` script through Turborepo (cached per package).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['apps/*', 'packages/*'],
  },
});
