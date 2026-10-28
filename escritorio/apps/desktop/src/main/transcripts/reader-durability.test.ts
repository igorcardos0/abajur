// QA-240 (RNF-03, "0 perdidos"): the transcript reader never loses `usage` across a restart.
//   1. A file followed before the app closed is followed again at start, even when no new event names it (F1-B2: two
//      subagents started AND ended before the restart; their events are duplicates afterwards, never re-broadcast).
//   2. The checkpoint moves only past what the ingestor confirmed; a read it did not store is read again.
//   3. `stop()` drains: it waits (bounded) for the confirmation of the read in progress before the last checkpoint.
// Temporary folders that imitate the layouts (never the real ~/.claude); a fake ingestor keyed by message id (the
// store is idempotent by the usage dedup key, so a read twice is harmless).
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  EVENT_SCHEMA_VERSION,
  NormalizedEventSchema,
  uuidv7,
  type JsonObject,
  type NormalizedEvent,
} from '@escritorio/contracts';

import { loadCheckpoints } from '../ingest/checkpoint-store.ts';
import { REPO_ROOT, removeDir, tempDir, until } from '../ingest/test-support.ts';
import { loadFollowed } from './followed-store.ts';
import type { TranscriptReader } from './ports.ts';
import { createTranscriptReader, type TranscriptReaderInternals } from './reader.ts';

const SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';
const AGENT = 'acf6f1dfcffb269d2';
const FIXTURES = path.join(REPO_ROOT, 'tests/fixtures/spike/payloads/transcripts');
/** Usage messages of the fixture files (main thread and the subagent). */
const MAIN_IDS = ['msg_011CgTQhNgiC9GWhQcM3gAQx', 'msg_011CgTQiAr6z7zSM5BkMBocn'];
const SUB_IDS = ['msg_011CgTQhuYqhwYpVevHC5YoT'];

const dirs: string[] = [];
const readers: TranscriptReader[] = [];
afterEach(async () => {
  for (const r of readers.splice(0)) await r.stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

interface Layout {
  readonly base: string;
  readonly claude: string;
  readonly dataDir: string;
  readonly mainPath: string;
  readonly agentPath: string;
  readonly checkpoints: string;
  readonly followed: string;
}

function layout(): Layout {
  const base = tempDir('reader-qa240');
  dirs.push(base);
  const claude = path.join(base, 'claude');
  const slugDir = path.join(claude, 'projects', 'C--proj');
  const subDir = path.join(slugDir, SESSION, 'subagents');
  fs.mkdirSync(subDir, { recursive: true });
  const mainPath = path.join(slugDir, `${SESSION}.jsonl`);
  fs.copyFileSync(path.join(FIXTURES, 'main.jsonl'), mainPath);
  const agentPath = path.join(subDir, `agent-${AGENT}.jsonl`);
  fs.copyFileSync(path.join(FIXTURES, 'sub-spike-b.jsonl'), agentPath);
  fs.copyFileSync(
    path.join(FIXTURES, 'sub-spike-b.meta.json'),
    path.join(subDir, `agent-${AGENT}.meta.json`),
  );
  const dataDir = path.join(base, 'data');
  return {
    base,
    claude,
    dataDir,
    mainPath,
    agentPath,
    checkpoints: path.join(dataDir, 'transcripts', 'checkpoints.json'),
    followed: path.join(dataDir, 'transcripts', 'followed.json'),
  };
}

function hookEvent(
  kind: 'session_start' | 'agent_start' | 'agent_end' | 'session_end',
  payload: JsonObject,
  agentId?: string,
): NormalizedEvent {
  return NormalizedEventSchema.parse({
    event_id: uuidv7(),
    schema_version: EVENT_SCHEMA_VERSION,
    source: 'hook',
    kind,
    session_id: SESSION,
    project_dir: 'C:\\proj',
    ...(agentId === undefined ? {} : { agent_id: agentId }),
    ts: new Date().toISOString(),
    redact_version: 'test',
    payload,
  });
}

/** What the ingestor announces of a session whose subagent started and ended (and nothing after it). */
function subagentLifecycle(l: Layout): NormalizedEvent[] {
  return [
    hookEvent('session_start', { session_id: SESSION, transcript_path: l.mainPath }),
    hookEvent('agent_start', { session_id: SESSION, transcript_path: l.mainPath }, AGENT),
    hookEvent(
      'agent_end',
      { session_id: SESSION, transcript_path: l.mainPath, agent_transcript_path: l.agentPath },
      AGENT,
    ),
  ];
}

/** A fake ingestor: what it stored, by message id, and every batch it was handed. */
function fakeStore(answer: (call: number) => Promise<boolean> = () => Promise.resolve(true)) {
  const stored = new Set<string>();
  const calls: string[][] = [];
  return {
    stored,
    calls,
    submitAndConfirm: (events: readonly unknown[]): Promise<boolean> => {
      const ids = (events as NormalizedEvent[]).map((e) => e.message_id ?? '');
      calls.push(ids);
      return answer(calls.length).then((ok) => {
        if (ok) for (const id of ids) stored.add(id);
        return ok;
      });
    },
  };
}

function startReader(
  l: Layout,
  submitAndConfirm: (events: readonly unknown[]) => Promise<boolean>,
  internals: TranscriptReaderInternals = {},
  now?: () => number,
): { reader: TranscriptReader; codes: string[] } {
  const codes: string[] = [];
  const reader = createTranscriptReader(
    {
      claudeConfigDir: l.claude,
      dataDir: l.dataDir,
      submit: () => {
        throw new Error('the reader must hand its events through submitAndConfirm');
      },
      submitAndConfirm,
      warn: (code) => codes.push(code),
      ...(now === undefined ? {} : { now }),
    },
    { pollMs: 20, ...internals },
  );
  readers.push(reader);
  return { reader, codes };
}

async function stopReader(reader: TranscriptReader): Promise<void> {
  await reader.stop();
  readers.splice(readers.indexOf(reader), 1);
}

function offsetOf(l: Layout, file: string): number | undefined {
  return loadCheckpoints(l.checkpoints).positions.get(file.toLowerCase())?.offset;
}

describe('transcript reader across a restart (QA-240)', () => {
  it('F1-B2: files followed before the app closed are read after it, with no new event naming them', async () => {
    const l = layout();
    const store = fakeStore();
    // Run 1: the events are stored and announced, and the app closes before the reader's first tick.
    const first = startReader(l, store.submitAndConfirm, { pollMs: 3_600_000 });
    await first.reader.start();
    first.reader.observe(subagentLifecycle(l));
    await stopReader(first.reader);
    expect(store.calls).toEqual([]);
    const followed = loadFollowed(l.followed);
    expect(followed.status).toBe('ok');
    expect(followed.entries).toEqual([
      { path: l.mainPath, sessionId: SESSION, agentId: null, projectDir: 'C:\\proj', ended: false },
      { path: l.agentPath, sessionId: SESSION, agentId: AGENT, projectDir: 'C:\\proj', ended: true },
    ]);

    // Run 2: nothing names the files again (their events are duplicates now): the follow set brings them back.
    const second = startReader(l, store.submitAndConfirm);
    await second.reader.start();
    await until(() => [...MAIN_IDS, ...SUB_IDS].every((id) => store.stored.has(id)), 10_000);
    await stopReader(second.reader);
    expect(offsetOf(l, l.mainPath)).toBe(fs.statSync(l.mainPath).size);
    expect(offsetOf(l, l.agentPath)).toBe(fs.statSync(l.agentPath).size);

    // Run 3: everything is behind the checkpoint, nothing is handed again.
    const handed = store.calls.length;
    const third = startReader(l, store.submitAndConfirm, { pollMs: 10 });
    await third.reader.start();
    await new Promise((resolve) => setTimeout(resolve, 150));
    await stopReader(third.reader);
    expect(store.calls.length).toBe(handed);
  }, 30_000);

  it('the checkpoint moves only after the ingestor confirms; a read it did not store is read again', async () => {
    const l = layout();
    // The first hand-over is refused (ingestor stopped, full, restarting...), the next ones are stored.
    const store = fakeStore((call) => Promise.resolve(call > 1));
    const { reader, codes } = startReader(l, store.submitAndConfirm);
    await reader.start();
    reader.observe([hookEvent('session_start', { session_id: SESSION, transcript_path: l.mainPath })]);
    await until(() => store.calls.length >= 2, 10_000);
    // The same bytes again, from the confirmed offset (0): the refused usage is not skipped.
    expect(store.calls[1]).toEqual(store.calls[0]);
    expect([...MAIN_IDS].every((id) => store.calls[0]?.includes(id))).toBe(true);
    await until(() => MAIN_IDS.every((id) => store.stored.has(id)), 10_000);
    await stopReader(reader);
    expect(codes).toContain('transcript_submit_unconfirmed');
    expect(offsetOf(l, l.mainPath)).toBe(fs.statSync(l.mainPath).size);
  }, 30_000);

  it('stop() waits for the confirmation of the read in progress, then writes the checkpoint (drain)', async () => {
    const l = layout();
    let release: ((stored: boolean) => void) | undefined;
    const store = fakeStore(
      () =>
        new Promise<boolean>((resolve) => {
          release = resolve;
        }),
    );
    const { reader } = startReader(l, store.submitAndConfirm);
    await reader.start();
    reader.observe([hookEvent('session_start', { session_id: SESSION, transcript_path: l.mainPath })]);
    await until(() => release !== undefined, 10_000);
    let stopped = false;
    const stopping = reader.stop().then(() => {
      stopped = true;
    });
    // While the ingestor has not confirmed, stop() is still waiting and nothing past 0 is on disk.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(stopped).toBe(false);
    expect(offsetOf(l, l.mainPath) ?? 0).toBe(0);
    release?.(true);
    await stopping;
    readers.splice(readers.indexOf(reader), 1);
    expect(offsetOf(l, l.mainPath)).toBe(fs.statSync(l.mainPath).size);
  }, 30_000);

  it('at the stop deadline only confirmed offsets are written; the unconfirmed read comes back at the next start', async () => {
    const l = layout();
    const never = fakeStore(() => new Promise<boolean>(() => undefined));
    const first = startReader(l, never.submitAndConfirm, { stopWaitMs: 100 });
    await first.reader.start();
    first.reader.observe([
      hookEvent('session_start', { session_id: SESSION, transcript_path: l.mainPath }),
    ]);
    await until(() => never.calls.length === 1, 10_000);
    await stopReader(first.reader);
    expect(first.codes).toContain('transcript_stop_unconfirmed');
    expect(offsetOf(l, l.mainPath) ?? 0).toBe(0);
    expect(loadFollowed(l.followed).entries.map((e) => e.path)).toEqual([l.mainPath]);

    const store = fakeStore();
    const second = startReader(l, store.submitAndConfirm);
    await second.reader.start();
    await until(() => MAIN_IDS.every((id) => store.stored.has(id)), 10_000);
    await stopReader(second.reader);
    expect(offsetOf(l, l.mainPath)).toBe(fs.statSync(l.mainPath).size);
  }, 30_000);

  it('an ended file leaves the follow set once drained and idle, so the set does not grow forever', async () => {
    const l = layout();
    let clock = Date.now();
    const store = fakeStore();
    const { reader } = startReader(l, store.submitAndConfirm, {}, () => clock);
    await reader.start();
    reader.observe([
      ...subagentLifecycle(l),
      hookEvent('session_end', { session_id: SESSION, transcript_path: l.mainPath }),
    ]);
    await until(() => [...MAIN_IDS, ...SUB_IDS].every((id) => store.stored.has(id)), 10_000);
    const before = loadFollowed(l.followed).entries;
    expect(before).toHaveLength(2);
    expect(before.every((e) => e.ended)).toBe(true);
    // 30 s without growth after the end (on the reader's own clock): both files leave the set, on disk too.
    clock += 31_000;
    await until(() => loadFollowed(l.followed).entries.length === 0, 10_000);
    await stopReader(reader);
    expect(loadFollowed(l.followed).entries).toEqual([]);
  }, 30_000);

  it('a corrupt follow set is moved aside; a tampered path outside projects is refused before any read (SR-044)', async () => {
    const l = layout();
    fs.mkdirSync(path.dirname(l.followed), { recursive: true });
    fs.writeFileSync(l.followed, '{"version":1,"files":[{"p":');
    const store = fakeStore();
    const first = startReader(l, store.submitAndConfirm);
    await first.reader.start();
    expect(first.codes).toContain('transcript_followed_corrupt');
    expect(fs.existsSync(`${l.followed}.corrupt`)).toBe(true);
    await stopReader(first.reader);

    const outside = path.join(l.base, 'outside.jsonl');
    fs.copyFileSync(path.join(FIXTURES, 'main.jsonl'), outside);
    fs.writeFileSync(
      l.followed,
      JSON.stringify({
        version: 1,
        files: [{ p: outside, s: SESSION, a: null, d: null, e: false }],
      }),
    );
    const second = startReader(l, store.submitAndConfirm, { pollMs: 10 });
    await second.reader.start();
    expect(second.codes).toContain('transcript_path_outside_root');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await stopReader(second.reader);
    expect(store.calls).toEqual([]);
    expect(loadFollowed(l.followed).entries).toEqual([]);
  }, 30_000);
});
