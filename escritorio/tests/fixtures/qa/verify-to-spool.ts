// Verifies the converter against the REAL normalizer of the contracts: every hook event of every fixture, turned into a
// spool line by `toSpoolLine`, must normalize (`normalizeSpoolLine`) to exactly the event of the fixture (only `ts` and the
// transcript paths differ by construction), the line must satisfy `SpoolLineSchema`, and the counts must match the
// `.expected.json`. Run: `node tests/fixtures/qa/verify-to-spool.ts` (Node 24 strips the types). Exit code 1 on any
// mismatch. The e2e spec specs/support/to-spool.spec.ts runs it, so a drift of the generator, the envelope or the
// normalizer fails the suite.
import { SpoolLineSchema, normalizeSpoolLine } from '../../../packages/contracts/src/index.ts';

import { loadFixture, rebaseShiftMs, toSpoolLine, type EventFixtureName } from './to-spool.ts';

const NAMES: readonly EventFixtureName[] = [
  'landing-pequena',
  'produto-medio',
  'com-erro-e-correcao',
];
const CONFIG_DIR = 'C:\tmp\claude-config';

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = sortKeys((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

interface Report {
  readonly fixture: string;
  readonly shiftMs: number;
  readonly hook: number;
  readonly transcript: number;
  readonly app: number;
  readonly mismatches: string[];
}

function verify(name: EventFixtureName, shiftMs: number): Report {
  const fixture = loadFixture(name);
  const report: Report = { fixture: name, shiftMs, hook: 0, transcript: 0, app: 0, mismatches: [] };
  for (const event of fixture.events) {
    if (event.source === 'transcript') {
      (report as { transcript: number }).transcript += 1;
      continue;
    }
    if (event.source === 'app') {
      (report as { app: number }).app += 1;
      continue;
    }
    (report as { hook: number }).hook += 1;
    const line = toSpoolLine(event, CONFIG_DIR, shiftMs);
    if (!SpoolLineSchema.safeParse(line).success) {
      report.mismatches.push(`${event.event_id}: the spool line violates SpoolLineSchema`);
      continue;
    }
    const result = normalizeSpoolLine(JSON.stringify(line));
    if (!result.ok || result.events.length !== 1) {
      report.mismatches.push(
        `${event.event_id}: normalizer ${result.ok ? 'returned several events' : result.code}`,
      );
      continue;
    }
    const expected = { ...event, ts: line.spool_ts, payload: line.payload };
    if (JSON.stringify(sortKeys(result.events[0])) !== JSON.stringify(sortKeys(expected))) {
      report.mismatches.push(`${event.event_id}: ${event.kind} differs from the fixture event`);
    }
  }
  const expectedHook = fixture.expected.sources.hook ?? -1;
  const expectedTranscript = fixture.expected.sources.transcript ?? -1;
  if (report.hook !== expectedHook) {
    report.mismatches.push(
      `hook events: ${String(report.hook)} != expected ${String(expectedHook)}`,
    );
  }
  if (report.transcript !== expectedTranscript) {
    report.mismatches.push(
      `transcript events: ${String(report.transcript)} != expected ${String(expectedTranscript)}`,
    );
  }
  return report;
}

const reports: Report[] = [];
for (const name of NAMES) {
  reports.push(verify(name, 0));
  reports.push(
    verify(name, rebaseShiftMs(loadFixture(name), Date.parse('2026-10-28T12:00:00Z'), 120_000)),
  );
}
process.stdout.write(`${JSON.stringify(reports)}\n`);
process.exit(reports.some((report) => report.mismatches.length > 0) ? 1 : 0);
