// Helpers of the ingestion tests: temporary data folders (never the real %LOCALAPPDATA%\Escritorio), spool lines in
// the exact format of the native hook, and a read-only look at the database.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { uuidv7 } from '@escritorio/contracts';
import { openDatabase } from '@escritorio/db';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..');

/**
 * Folder with the copy of the native hook made once per run by the Vitest globalSetup (src/testing/
 * pinned-hook-global-setup.ts; QA-122, P-323): `escritorio-hook*.exe` and `escritorio-hook.json`, verified against
 * `packages/hooks/native/target/release` when copied. Tests spawn this copy, never the live `target/release`, which
 * another build may replace in the middle of the run. Throws a clear message when the globalSetup did not run
 * (Vitest started with another config) so nothing falls back to the live folder in silence.
 */
export function pinnedHookBinDir(): string {
  const dir = process.env.ESCRITORIO_TEST_PINNED_HOOK_DIR;
  if (dir === undefined || dir === '' || !fs.existsSync(dir)) {
    throw new Error(
      'ESCRITORIO_TEST_PINNED_HOOK_DIR is not set or its folder is gone: the globalSetup of apps/desktop/vitest.config.ts did not run',
    );
  }
  return dir;
}

/**
 * The pinned `escritorio-hook.exe`. Throws, with the reason, when it could not be pinned (not built, or still being
 * rebuilt for the whole wait): the tests that need the hook fail with that message and do not skip.
 */
export function pinnedHookExe(): string {
  const exe = path.join(pinnedHookBinDir(), 'escritorio-hook.exe');
  if (!fs.existsSync(exe)) {
    throw new Error(
      process.env.ESCRITORIO_TEST_PINNED_HOOK_ERROR ??
        'escritorio-hook.exe is missing from the pinned hook folder',
    );
  }
  return exe;
}

export const HOOK_FIXTURES = path.join(REPO_ROOT, 'tests/fixtures/spike/payloads/hooks');
export const WORKER_ENTRY = path.join(import.meta.dirname, 'worker', 'entry.ts');

export function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `escritorio-${prefix}-`));
}

export function removeDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

export interface LineOptions {
  readonly eventId?: string;
  readonly ts?: string;
  readonly projectDir?: string | null;
  readonly redactVersion?: string;
}

/** One spool line (`\n` included) with the envelope in the hook's key order. */
export function spoolLine(payload: Record<string, unknown>, options: LineOptions = {}): string {
  const envelope = {
    schema_version: 1,
    event_id: options.eventId ?? uuidv7(),
    spool_ts: options.ts ?? new Date().toISOString(),
    source: 'hook',
    redact_version: options.redactVersion ?? '1.0.2+dd9831876f78',
    project_dir: options.projectDir === undefined ? 'C:\\proj\\demo' : options.projectDir,
    payload,
  };
  return `${JSON.stringify(envelope)}\n`;
}

export function sessionId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/** A PreToolUse payload of the main thread, `n` gives a distinct tool_use_id. */
export function toolPayload(session: string, n: number): Record<string, unknown> {
  return {
    session_id: session,
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_use_id: `toolu_${String(n).padStart(8, '0')}`,
    tool_input: { command: `echo ${String(n)}` },
  };
}

export function dayDir(dataDir: string, day = new Date().toISOString().slice(0, 10)): string {
  const dir = path.join(dataDir, 'spool', day);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export interface DbCounts {
  readonly events: number;
  readonly distinctIds: number;
  readonly sessions: number;
}

export function dbCounts(databasePath: string): DbCounts {
  const db = openDatabase({ path: databasePath, readonly: true });
  try {
    const row = db.sqlite
      .prepare('SELECT count(*) AS events, count(DISTINCT event_id) AS ids FROM events')
      .get() as { events: number; ids: number };
    const sessions = db.sqlite.prepare('SELECT count(*) FROM sessions').pluck().get() as number;
    return { events: row.events, distinctIds: row.ids, sessions };
  } finally {
    db.close();
  }
}

/** Waits until `check` is true, polling; fails after `timeoutMs` (measured by the clock, not a fixed sleep). */
export async function until(
  check: () => boolean | Promise<boolean>,
  timeoutMs = 10_000,
  everyMs = 20,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
}

export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? Number.NaN;
}
