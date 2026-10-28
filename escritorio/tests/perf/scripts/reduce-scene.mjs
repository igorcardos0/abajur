// Runs a spool file through the REAL pipeline of the app, minus Electron: `SpoolLineSchema` (the envelope the native hook
// writes), `normalizeSpoolLine` (what the ingestor does with each line) and the office-state reducer of @escritorio/core
// (what the scene is drawn from). Prints ONE JSON line:
//   { lines, schemaInvalid, rejected, sessions: [{ sessionId, inScene, teamAgents, visitors, working, statusCounts }] }
//
//   node scripts/reduce-scene.mjs <spool.jsonl> [--after-ms 1000]
//
// `--after-ms` is how long after the LAST line the view is taken (the scene derives sleep, idle and walking from the
// distance between the events and "now"). Plain JavaScript on purpose (same reason as scripts/read-db.mjs): the TypeScript
// project of the perf package must not type-check the sources of other packages. The unit tests of src/team-spool.ts
// call this script to prove that the generated scene really reduces to 33 agents.
import { readFileSync } from 'node:fs';

import { SpoolLineSchema } from '../../../packages/contracts/src/events.ts';
import { normalizeSpoolLine } from '../../../packages/contracts/src/normalize.ts';
import { deriveSessionView, reduceAll } from '../../../packages/core/src/office-state/index.ts';
import { assumeRedacted } from '../../../packages/core/src/trusted.ts';

const args = process.argv.slice(2);
const file = args[0];
if (file === undefined) {
  process.stderr.write('usage: reduce-scene.mjs <spool.jsonl> [--after-ms 1000]\n');
  process.exit(2);
}
const afterIndex = args.indexOf('--after-ms');
const afterMs = afterIndex >= 0 ? Number(args[afterIndex + 1]) : 1000;

const raw = readFileSync(file, 'utf8')
  .split('\n')
  .filter((line) => line.trim() !== '');
let schemaInvalid = 0;
let rejected = 0;
const events = [];
let lastMs = 0;
for (const line of raw) {
  const parsed = JSON.parse(line);
  if (!SpoolLineSchema.safeParse(parsed).success) schemaInvalid += 1;
  const result = normalizeSpoolLine(parsed);
  if (!result.ok) {
    rejected += 1;
    continue;
  }
  for (const event of result.events) {
    events.push(assumeRedacted(event));
    lastMs = Math.max(lastMs, Date.parse(parsed.spool_ts));
  }
}

const state = reduceAll(events);
const sessions = state.sessionOrder.map((sessionId) => {
  const view = deriveSessionView(state, sessionId, lastMs + afterMs);
  return {
    sessionId,
    inScene: view?.inScene.length ?? 0,
    teamAgents: view?.totals.teamAgents ?? 0,
    visitors: view?.totals.visitors ?? 0,
    working: view?.statusCounts.working ?? 0,
    statusCounts: view?.statusCounts ?? {},
  };
});
process.stdout.write(
  `${JSON.stringify({ lines: raw.length, schemaInvalid, rejected, sessions })}\n`,
);
