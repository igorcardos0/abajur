// Build step (after tsdown): copies packages/db/src/migrations to apps/desktop/dist/migrations and verifies the
// hashes. Usage: node scripts/copy-migrations.ts. Convention for the consumers: docs/infra/runbook.md §12.3.
import path from 'node:path';

import { log } from './lib/log.ts';
import { copyMigrations, MIGRATIONS_DIST_DIRNAME } from './lib/migrations.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const SOURCE = path.resolve(DESKTOP_DIR, '..', '..', 'packages', 'db', 'src', 'migrations');
const DEST = path.join(DESKTOP_DIR, 'dist', MIGRATIONS_DIST_DIRNAME);

try {
  const { files } = await copyMigrations(SOURCE, DEST);
  log(
    `Migrations: ${String(files.length)} files (${files.join(', ')}) -> ${path.relative(DESKTOP_DIR, DEST)}`,
  );
} catch (error) {
  console.error(
    `Migrations copy failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}
