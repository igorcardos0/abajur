// Opens the real database (@escritorio/db + better-sqlite3 + the migrations copied the way the build copies them)
// INSIDE Electron. No window exists in either mode (docs/infra/runbook.md §12.5), and the children run with
// `windowsHide: true` (scripts/lib/db-probe.ts). Skipped only when the Electron binary was never downloaded.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  electronBinaryInstalled,
  runDbProbe,
  type DbProbeMode,
} from '../../scripts/lib/db-probe.ts';
import { copyMigrations } from '../../scripts/lib/migrations.ts';

const SOURCE = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  'packages',
  'db',
  'src',
  'migrations',
);
const installed = electronBinaryInstalled();
const MODES: readonly DbProbeMode[] = ['electron-node', 'electron-main'];

describe.skipIf(!installed)('better-sqlite3 + @escritorio/db inside Electron', () => {
  let tmp: string;
  let migrations: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'esc-electron-db-'));
    migrations = path.join(tmp, 'dist', 'migrations');
    await copyMigrations(SOURCE, migrations);
  });

  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it.each(MODES)(
    'opens :memory: and a file database and applies the copied migrations (%s)',
    (mode) => {
      const result = runDbProbe(mode, migrations);
      expect(result.error).toBeUndefined();
      expect(result.ok).toBe(true);
      expect(result.exitCode).toBe(0);
      const report = result.report;
      expect(report?.electron).toMatch(/^\d+\.\d+\.\d+/);
      // The process really is Electron: its Node ABI is not the one of the Node running Vitest.
      expect(report?.abi).not.toBe(process.versions.modules);
      expect(report?.processType).toBe(mode === 'electron-main' ? 'browser' : 'node');
      expect(report?.journalMode).toBe('wal');
      expect(report?.tables).toBeGreaterThan(1);
      // O2-BE-03c §1.8: better-sqlite3 inside a worker_thread of Electron's own process (what the ingestor does).
      const worker = report?.workerThread;
      expect(worker?.threadId).toBeGreaterThan(0);
      expect(worker?.abi).toBe(report?.abi);
      expect(worker?.electron).toBe(report?.electron);
      expect(worker?.journalMode).toBe('wal');
      expect(worker?.writtenRows).toBeGreaterThanOrEqual(1);
      expect(worker?.version).toBe(report?.latestVersion);
      expect(worker?.reopenedVersion).toBe(report?.latestVersion);
      for (const version of [
        report?.memoryVersion,
        report?.fileVersion,
        report?.reopenedReadOnlyVersion,
        report?.roundTripVersion,
      ]) {
        expect(version).toBe(report?.latestVersion);
      }
    },
    60_000,
  );

  it('fails (without a window or a hang) when the migrations folder does not exist', () => {
    const result = runDbProbe('electron-node', path.join(tmp, 'does-not-exist'));
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/migrations folder not found/);
  }, 60_000);
});
