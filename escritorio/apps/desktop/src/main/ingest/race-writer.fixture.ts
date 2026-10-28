// Child process of the SR-048 race test (race.test.ts): a continuous writer that appends spool lines the way the hook
// does (open with share-delete, one write per line, close), in bursts separated by idle gaps around the cleanup
// threshold, so the cleanup renames and deletes files while the writer comes back to the same names. Reports only
// counts on stdout; the ids go to a file the test reads.
//   node race-writer.fixture.ts <dataDir> <events> <durationMs> <idleMs> <idsFile>
import fs from 'node:fs';
import path from 'node:path';

import { spoolLine, sessionId, toolPayload } from './test-support.ts';

const [dataDir, eventsArg, durationArg, idleArg, idsFile] = process.argv.slice(2);
if (dataDir === undefined || idsFile === undefined) process.exit(2);
const total = Number(eventsArg);
const durationMs = Number(durationArg);
const idleMs = Number(idleArg);
const SESSIONS = 8;

// Deterministic PRNG (mulberry32): the run is reproducible from the seed.
let seed = 0x5e_c0_50 >>> 0;
const rnd = (): number => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Per session: the moment it may write again (after an idle gap between 0.8× and 1.4× the cleanup threshold). */
const nextFree = Array.from({ length: SESSIONS }, () => 0);
const burstLeft = Array.from({ length: SESSIONS }, () => 0);
const ids: string[] = [];
const start = Date.now();
const gap = durationMs / total;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

for (let n = 0; n < total; n += 1) {
  const due = start + n * gap;
  const wait = due - Date.now();
  if (wait > 0) await sleep(wait);
  const now = Date.now();
  // A session that is free (its idle gap is over); if none, the least recently blocked one.
  let s = Math.floor(rnd() * SESSIONS);
  for (let k = 0; k < SESSIONS && (nextFree[s] ?? 0) > now; k += 1) s = (s + 1) % SESSIONS;
  if ((burstLeft[s] ?? 0) <= 0) burstLeft[s] = 5 + Math.floor(rnd() * 40);
  const day = new Date().toISOString().slice(0, 10);
  const dir = path.join(dataDir, 'spool', day);
  fs.mkdirSync(dir, { recursive: true });
  const line = spoolLine(toolPayload(sessionId(100 + s), n));
  const id = (JSON.parse(line) as { event_id: string }).event_id;
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.appendFileSync(path.join(dir, `${sessionId(100 + s)}.jsonl`), line);
      break;
    } catch (error) {
      if (attempt >= 50) throw error;
      await sleep(10);
    }
  }
  ids.push(id);
  burstLeft[s] = (burstLeft[s] ?? 1) - 1;
  if ((burstLeft[s] ?? 0) <= 0) nextFree[s] = Date.now() + idleMs * (0.8 + rnd() * 0.6);
  if (n % 1000 === 999) process.stdout.write(`written ${String(n + 1)}\n`);
}
fs.writeFileSync(idsFile, ids.join('\n'));
process.stdout.write(`done ${String(ids.length)}\n`);
