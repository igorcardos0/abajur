// Runs scripts/electron-db-probe.mjs inside Electron and returns its result (including the `worker_thread` step, see
// scripts/electron-db-worker.mjs). Used by `check:native` and by the Vitest test src/main/electron-db.test.ts. Every child runs with `windowsHide: true`, and neither mode creates a
// window (see the header of the probe).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { electronExecutable } from './electron.ts';

export type DbProbeMode = 'electron-node' | 'electron-main';

/** The database opened from a `worker_thread` of the same process (the way the ingestor worker runs in the app). */
export interface DbProbeWorkerThreadReport {
  readonly threadId: number;
  /** `process.type` seen inside the thread (`browser`, `worker` or `node`, whatever the runtime reports). */
  readonly processType: string;
  readonly abi: string;
  readonly electron: string | null;
  readonly version: number;
  /** Version read by the main thread when it reopened the worker's file read-only. */
  readonly reopenedVersion: number;
  readonly journalMode: string;
  readonly sqliteVersion: string;
  readonly writtenRows: number;
}

export interface DbProbeReport {
  readonly runtime: string;
  readonly processType: string;
  readonly electron: string | null;
  readonly node: string;
  readonly abi: string;
  readonly sqliteVersion: string;
  readonly migrations: number;
  readonly latestVersion: number;
  readonly memoryVersion: number;
  readonly fileVersion: number;
  readonly reopenedReadOnlyVersion: number;
  readonly roundTripVersion: number;
  readonly tables: number;
  readonly journalMode: string;
  readonly workerThread: DbProbeWorkerThreadReport;
}

export interface DbProbeResult {
  readonly mode: DbProbeMode;
  readonly ok: boolean;
  readonly report?: DbProbeReport;
  readonly error?: string;
  readonly exitCode: number | null;
  readonly stderr: string;
}

const SCRIPTS_DIR = path.resolve(import.meta.dirname, '..');
/** `electron-node` runs the probe directly; `electron-main` goes through a plain-JavaScript main entry. */
const PROBE_SCRIPTS: Record<DbProbeMode, string> = {
  'electron-node': path.join(SCRIPTS_DIR, 'electron-db-probe.mjs'),
  'electron-main': path.join(SCRIPTS_DIR, 'electron-db-main.mjs'),
};
/** Upper bound of one probe run: Electron start-up plus the migrations. */
const PROBE_TIMEOUT_MS = 45_000;

/**
 * True when the Electron binary is already downloaded. `require('electron')` downloads it when missing, so callers
 * that must not touch the network (tests) check this first. The package records the executable in `path.txt`.
 */
export function electronBinaryInstalled(): boolean {
  try {
    const pkg = createRequire(import.meta.url).resolve('electron/package.json');
    return existsSync(path.join(path.dirname(pkg), 'path.txt'));
  } catch {
    return false;
  }
}

export function runDbProbe(mode: DbProbeMode, migrationsDir: string): DbProbeResult {
  const workdir = mkdtempSync(path.join(tmpdir(), 'esc-dbprobe-'));
  const out = path.join(workdir, 'result.json');
  try {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined) env[key] = value;
    }
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ESCRITORIO_RENDERER_URL;
    if (mode === 'electron-node') env.ELECTRON_RUN_AS_NODE = '1';
    env.PROBE_MIGRATIONS_DIR = migrationsDir;
    env.PROBE_WORKDIR = path.join(workdir, 'work');
    env.PROBE_OUT = out;

    const result = spawnSync(electronExecutable(), [PROBE_SCRIPTS[mode]], {
      env,
      encoding: 'utf8',
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true,
    });
    const stderr = (result.stderr === '' ? (result.error?.message ?? '') : result.stderr).trim();
    if (!existsSync(out)) {
      return {
        mode,
        ok: false,
        error: 'the probe wrote no result',
        exitCode: result.status,
        stderr,
      };
    }
    const parsed = JSON.parse(readFileSync(out, 'utf8')) as {
      ok: boolean;
      report?: DbProbeReport;
      error?: string;
    };
    return {
      mode,
      ok: parsed.ok && result.status === 0,
      ...(parsed.report === undefined ? {} : { report: parsed.report }),
      ...(parsed.error === undefined ? {} : { error: parsed.error }),
      exitCode: result.status,
      stderr,
    };
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
}
