// Where the build puts the database migrations (scripts/copy-migrations.ts copies packages/db/src/migrations to
// dist/migrations). The consumer of @escritorio/db passes this folder explicitly:
//
//   migrateUp(db, { migrationsDir: resolveMigrationsDir(app.getAppPath()) })
//
// `DEFAULT_MIGRATIONS_DIR` of the package is relative to `import.meta.url`, which after bundling points at
// dist/main/migrations/ (nothing there). Pure module: no Electron import.
import path from 'node:path';

/** Folder name below `dist/` (also used by scripts/lib/migrations.ts, the build step). */
export const MIGRATIONS_DIST_DIRNAME = 'migrations';

/**
 * `<appPath>/dist/migrations`. `appPath` is `app.getAppPath()`: apps/desktop in development and
 * `<install>/resources/app.asar` packaged. Reading .sql files inside the asar works in the main process and in
 * utility processes (Electron's patched `fs`); only `.node` binaries need `asarUnpack`.
 */
export function resolveMigrationsDir(appPath: string): string {
  return path.join(appPath, 'dist', MIGRATIONS_DIST_DIRNAME);
}
