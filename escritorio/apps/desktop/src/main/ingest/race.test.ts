// SR-048 / IG-06 / HK-06 (SEC-050, O3-CORR ciclo 1): race between the spool cleanup and a continuous writer. A child
// process appends lines in bursts with idle gaps around the cleanup threshold while the ingestion reads, commits,
// renames idle files to tombs and deletes them (cleanup every second). Criteria: 0 events lost, 0 duplicated, and
// every finished file gone after the idle threshold + the tomb grace.
//
// Default run: 20 s, 1 000 events (part of `pnpm test`). Gate run (the SR's 10 minutes, 10 000 events):
//   ESCRITORIO_RACE_MS=600000 ESCRITORIO_RACE_EVENTS=10000 pnpm vitest run src/main/ingest/race.test.ts
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { openDatabase } from '@escritorio/db';

import { CLEANUP_IDLE_MS } from './constants.ts';
import type { EngineTuning } from './engine.ts';
import { InlineIngestService } from './service.ts';
import { removeDir, tempDir, until } from './test-support.ts';

const DURATION_MS = Number(process.env.ESCRITORIO_RACE_MS ?? 20_000);
const EVENTS = Number(process.env.ESCRITORIO_RACE_EVENTS ?? 1_000);
/** Idle threshold of this run: short, so the cleanup fires hundreds of times while the writer keeps going. */
const IDLE_MS = 3_000;
/** TOMB_GRACE_MS of engine.ts (a tomb is deleted this long after the rename). */
const TOMB_GRACE_MS = 5_000;

const TUNING: Partial<EngineTuning> = {
  scanIntervalMs: 50,
  batchWindowMs: 20,
  idleJobDelayMs: 20,
  retryFirstMs: 20,
  retryMaxMs: 200,
  cleanupIdleMs: IDLE_MS,
  cleanupEveryMs: 1_000,
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeDir(d);
});

function spoolFiles(dataDir: string): string[] {
  const root = path.join(dataDir, 'spool');
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.jsonl'));
}

function storedIds(databasePath: string): string[] {
  const db = openDatabase({ path: databasePath, readonly: true });
  try {
    return db.sqlite.prepare('SELECT event_id FROM events').pluck().all() as string[];
  } finally {
    db.close();
  }
}

describe('SR-048: spool cleanup racing a continuous writer', () => {
  it('the production idle threshold is at most 10 minutes', () => {
    expect(CLEANUP_IDLE_MS).toBeLessThanOrEqual(10 * 60 * 1000);
  });

  it(
    `${String(EVENTS)} events in ${String(DURATION_MS / 1000)} s, cleanup every second: 0 lost, 0 duplicated, files gone`,
    async () => {
      const dataDir = tempDir('race');
      dirs.push(dataDir);
      const databasePath = path.join(dataDir, 'escritorio.db');
      const service = new InlineIngestService(
        { dataDir, databasePath, mode: 'inline', warn: () => undefined },
        { engine: { tuning: TUNING, watch: false }, dataAcl: null },
      );
      await service.start();
      const idsFile = path.join(dataDir, 'written-ids.txt');
      const writer = spawn(
        process.execPath,
        [
          path.join(import.meta.dirname, 'race-writer.fixture.ts'),
          dataDir,
          String(EVENTS),
          String(DURATION_MS),
          String(IDLE_MS),
          idsFile,
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let stderr = '';
      writer.stderr.on('data', (d: Buffer) => {
        stderr += d.toString();
      });
      const exitCode = await new Promise<number | null>((resolve) => {
        writer.on('exit', resolve);
      });
      expect(stderr).toBe('');
      expect(exitCode).toBe(0);
      const written = fs.readFileSync(idsFile, 'utf8').split('\n').filter(Boolean);
      fs.rmSync(idsFile);
      expect(written).toHaveLength(EVENTS);

      await until(() => storedIds(databasePath).length >= EVENTS, 60_000, 200);
      // Files: the last ones written go idle, are renamed and deleted (idle + grace + two cleanup rounds).
      await until(() => spoolFiles(dataDir).length === 0, IDLE_MS + TOMB_GRACE_MS + 10_000, 200);
      const { counters } = service.stats();
      await service.stop();

      const stored = storedIds(databasePath);
      const storedSet = new Set(stored);
      const lost = written.filter((id) => !storedSet.has(id));
      expect(lost).toEqual([]);
      expect(stored.length).toBe(new Set(stored).size);
      expect(stored.length).toBe(EVENTS);
      process.stdout.write(
        `SR-048 corrida: ${String(EVENTS)} eventos em ${String(DURATION_MS / 1000)} s; perdidos 0, duplicados 0; ` +
          `contadores ${JSON.stringify(counters)}\n`,
      );
    },
    DURATION_MS + 180_000,
  );
});
