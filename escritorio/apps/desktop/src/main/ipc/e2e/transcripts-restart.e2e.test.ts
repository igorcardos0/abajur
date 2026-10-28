// QA-240 at the level of the runtime: the F1-B2 scenario of tests/e2e without Electron. The REAL composition
// (`startRuntime`: ingestor in worker mode, transcript reader, IPC with fake Electron objects) over the fixture
// `landing-pequena` (786 hook events + 342 `usage` events that the reader derives from its transcript files). The app
// is closed right after the first batch of the spool (hook events 0..241: two subagents start AND end in that window),
// the spool then gets duplicates (100..241) and the rest of the session, and the app opens again on the same data: the
// session must have all of its 1128 events. Before the fix the two subagents (4 + 47 usage) were never followed again
// after the restart (their events were duplicates, never re-broadcast) and the count stopped at 1077 for good.
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { openDatabase } from '@escritorio/db';

import { REPO_ROOT, removeDir, tempDir, until } from '../../ingest/test-support.ts';
import { startHarness, type Harness } from './harness.ts';

const FIXTURE = path.join(REPO_ROOT, 'tests/fixtures/events/landing-pequena.jsonl');
/** Claude config folder of the recorded paths (anonymized), moved into the temporary one. */
const FIXTURE_CLAUDE_DIR = 'C:\\Users\\usuario\\.claude';
const SESSION = '171300dd-374b-44b2-841c-2b1951f20769';
/** 786 hook events + 342 distinct usage messages (396 transcript lines, 54 repeated). */
const ALL_EVENTS = 1128;
const USAGE_EVENTS = 342;
/** Last fixture index in the spool when the app first closes (as F1-B2). */
const CUT = 241;

interface FixtureEvent {
  readonly event_id: string;
  readonly source: string;
  readonly session_id: string;
  readonly project_dir: string | null;
  readonly ts: string;
  readonly redact_version: string;
  readonly agent_id?: string;
  readonly parent_agent_id?: string;
  readonly payload: Record<string, unknown>;
}

const dirs: string[] = [];
const harnesses: Harness[] = [];
afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

function loadFixture(): FixtureEvent[] {
  return fs
    .readFileSync(FIXTURE, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as FixtureEvent);
}

function moved(value: string, claudeDir: string): string {
  const prefix = `${FIXTURE_CLAUDE_DIR}\\`;
  return value.toLowerCase().startsWith(prefix.toLowerCase())
    ? path.win32.join(claudeDir, value.slice(prefix.length))
    : value;
}

/** The transcript files: `<session>.jsonl` and one `subagents\agent-<id>.jsonl` (+ meta) per subagent. */
function writeTranscripts(events: readonly FixtureEvent[], claudeDir: string): void {
  const first = events.find((e) => typeof e.payload.transcript_path === 'string');
  const stem = moved(String(first?.payload.transcript_path), claudeDir).slice(0, -'.jsonl'.length);
  const byAgent = new Map<string, { lines: string[]; parent: string | undefined }>();
  for (const e of events) {
    if (e.source !== 'transcript') continue;
    const key = e.agent_id ?? '';
    const bucket = byAgent.get(key) ?? { lines: [], parent: e.parent_agent_id };
    bucket.lines.push(JSON.stringify(e.payload));
    byAgent.set(key, bucket);
  }
  for (const [agentId, bucket] of byAgent) {
    const file =
      agentId === ''
        ? `${stem}.jsonl`
        : path.win32.join(stem, 'subagents', `agent-${agentId}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (agentId !== '') {
      const meta = bucket.parent === undefined ? {} : { parentAgentId: bucket.parent };
      fs.writeFileSync(file.replace(/\.jsonl$/, '.meta.json'), JSON.stringify(meta));
    }
    fs.writeFileSync(file, bucket.lines.map((line) => `${line}\n`).join(''));
  }
}

/** Appends the hook events of `[from, to]` as spool lines of the native hook, in one write. */
function appendSpool(
  file: string,
  events: readonly FixtureEvent[],
  from: number,
  to: number,
  claudeDir: string,
): void {
  const lines: string[] = [];
  for (let i = from; i <= to; i += 1) {
    const e = events[i];
    if (e?.source !== 'hook') continue;
    const payload: Record<string, unknown> = { ...e.payload };
    for (const key of ['transcript_path', 'agent_transcript_path']) {
      const value = payload[key];
      if (typeof value === 'string') payload[key] = moved(value, claudeDir);
    }
    lines.push(
      JSON.stringify({
        schema_version: 1,
        event_id: e.event_id,
        spool_ts: e.ts,
        source: 'hook',
        redact_version: e.redact_version,
        project_dir: e.project_dir,
        payload,
      }),
    );
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, lines.map((line) => `${line}\n`).join(''));
}

async function sessionEvents(h: Harness): Promise<number> {
  const r = (await h.invoke('listSessions', { limit: 10 })) as {
    ok: boolean;
    data?: { items: { sessionId: string; eventCount: number }[] };
  };
  return r.ok ? (r.data?.items.find((s) => s.sessionId === SESSION)?.eventCount ?? 0) : 0;
}

/** Polls the stored count of the session until it is `target` (or the time is up); returns the last value seen. */
async function countWhen(h: Harness, target: number, timeoutMs: number): Promise<number> {
  let last = -1;
  try {
    await until(
      async () => {
        last = await sessionEvents(h);
        return last === target;
      },
      timeoutMs,
      100,
    );
  } catch {
    // The assertion of the caller reports the value.
  }
  return last;
}

function storedUsage(databasePath: string): { usage: number; ids: number; distinct: number } {
  const db = openDatabase({ path: databasePath, readonly: true });
  try {
    const usage = db.sqlite
      .prepare(`SELECT count(*) FROM events WHERE kind = 'usage' AND source = 'transcript'`)
      .pluck()
      .get() as number;
    const row = db.sqlite
      .prepare('SELECT count(*) AS ids, count(DISTINCT event_id) AS distinct_ids FROM events')
      .get() as { ids: number; distinct_ids: number };
    return { usage, ids: row.ids, distinct: row.distinct_ids };
  } finally {
    db.close();
  }
}

describe('transcripts across a restart of the runtime (QA-240, F1-B2)', () => {
  it('closed right after the first batch and opened again: all 1128 events, the usage of the ended subagents included', async () => {
    const root = tempDir('qa240-runtime');
    dirs.push(root);
    const claudeDir = path.join(root, 'claude');
    const dataDir = path.join(root, 'local', 'Escritorio');
    const events = loadFixture();
    const day = (events[0]?.ts ?? new Date().toISOString()).slice(0, 10);
    const spool = path.join(dataDir, 'spool', day, `${SESSION}.jsonl`);
    writeTranscripts(events, claudeDir);
    appendSpool(spool, events, 0, CUT, claudeDir);

    // 1st opening: closed as soon as the first batch is in the database (the reader may not have read anything).
    const first = await startHarness({ root });
    harnesses.push(first);
    await until(async () => (await sessionEvents(first)) > 0, 30_000, 25);
    harnesses.splice(harnesses.indexOf(first), 1);
    await first.stop();

    // With the app closed: the same lines again (duplicates) and the rest of the session.
    appendSpool(spool, events, 100, CUT, claudeDir);
    appendSpool(spool, events, CUT + 1, events.length - 1, claudeDir);

    // 2nd opening: everything arrives, nothing twice.
    const second = await startHarness({ root });
    harnesses.push(second);
    expect(await countWhen(second, ALL_EVENTS, 30_000)).toBe(ALL_EVENTS);
    harnesses.splice(harnesses.indexOf(second), 1);
    await second.stop();
    const stored = storedUsage(path.join(dataDir, 'escritorio.db'));
    expect(stored.usage).toBe(USAGE_EVENTS);
    expect(stored.distinct).toBe(stored.ids);
  }, 120_000);
});
