// Converter of the event fixtures (tests/fixtures/events/*.jsonl) into what the REAL ingestor of the app consumes
// (O3-QA-01.2, estrategia §4.1 "variante B"):
//
//   source "hook"        -> one spool line in the format of the native hook (`SpoolLineSchema` of @escritorio/contracts),
//                           written as `<spool>\<AAAA-MM-DD>\<session>.jsonl` with the SAME `event_id` of the fixture;
//   source "transcript"  -> one line of a Claude Code transcript under `<CLAUDE_CONFIG_DIR>\projects\...` (the ingestor
//                           of transcripts derives the `usage` events from it; SR-044 wants the files inside that folder);
//   source "app"         -> skipped (the events of user actions are produced by the app when the test acts).
//
// The generator (tests/fixtures/generator/) is the source of truth: the fixtures keep the raw hook payload and the raw
// transcript line of every event (`payload`), so nothing is re-invented here. The only rewrite is the transcript path
// (`C:\Users\usuario\.claude\...` -> the temporary Claude config folder), because the app follows only files inside
// `<CLAUDE_CONFIG_DIR>\projects`. `verifyConversion` normalizes every produced spool line with the real
// `normalizeSpoolLine` and compares it with the fixture event, so a drift of the generator, of the envelope or of
// the normalizer fails loudly (specs/support/to-spool.spec.ts).
//
// Pure Node (no Electron, no Playwright). Relative imports with `.ts` and erasable syntax only.
import { readFileSync } from 'node:fs';
import { mkdir, writeFile, appendFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * The fields of a fixture event this module reads (a subset of `NormalizedEvent` of @escritorio/contracts; this file
 * does not import the contracts so the e2e package type-checks it with its own, DOM-enabled, compiler options. The
 * script verify-to-spool.ts compares the output against the real normalizer).
 */
export interface FixtureEvent {
  readonly event_id: string;
  readonly source: 'hook' | 'transcript' | 'sdk' | 'app';
  readonly session_id: string;
  readonly project_dir: string | null;
  readonly kind: string;
  readonly ts: string;
  readonly agent_id?: string;
  readonly agent_type?: string;
  readonly parent_agent_id?: string;
  readonly spawned_agent_id?: string;
  readonly tool?: string;
  readonly target?: string;
  readonly redact_version: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** The envelope the native hook writes (`SpoolLineSchema` of @escritorio/contracts). */
export interface SpoolLine {
  readonly schema_version: 1;
  readonly event_id: string;
  readonly spool_ts: string;
  readonly source: 'hook';
  readonly redact_version: string;
  readonly project_dir: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
}

export type EventFixtureName = 'com-erro-e-correcao' | 'landing-pequena' | 'produto-medio';

export const EVENT_FIXTURES_DIR = path.resolve(import.meta.dirname, '..', 'events');

/** The Windows user of every fixture path (generator `WINDOWS_USER`). */
const FIXTURE_CLAUDE_DIR = 'C:\\Users\\usuario\\.claude';

export interface ExpectedAgent {
  readonly agent_id: string | null;
  readonly agent_type: string | null;
  readonly name: string;
  readonly role: string;
  readonly parent: string | null;
  readonly start: string | null;
  readonly end: string | null;
  readonly duration_ms: number | null;
  readonly tool_calls: number;
  readonly tool_errors: number;
  readonly messages: number;
  readonly tokens: {
    readonly input: number;
    readonly output: number;
    readonly cache_creation: number;
    readonly cache_read: number;
  };
  readonly files_written: readonly string[];
  readonly files_read: number;
}

/** Shape of `<fixture>.expected.json` (the ground truth the generator keeps). */
export interface ExpectedFixture {
  readonly fixture: string;
  readonly sessions: readonly string[];
  readonly events: number;
  readonly first_ts: string;
  readonly last_ts: string;
  readonly kinds: Readonly<Record<string, number>>;
  readonly sources: Readonly<Record<string, number>>;
  readonly agents: Readonly<Record<string, ExpectedAgent>>;
  readonly waves: readonly {
    readonly index: number;
    readonly id: string;
    readonly leads: readonly string[];
    readonly start: string;
    readonly end: string;
    readonly duration_ms: number;
  }[];
  readonly corrections: unknown;
  readonly reverifications: unknown;
  readonly pending_tool_uses: unknown;
  readonly internal_agents: unknown;
  readonly redacted_events: number;
  readonly totals: Readonly<Record<string, number>>;
}

export interface LoadedFixture {
  readonly name: EventFixtureName;
  readonly events: readonly FixtureEvent[];
  readonly expected: ExpectedFixture;
  readonly sessionId: string;
  /** `project_dir` of the events (a fictitious path: the app never touches it). */
  readonly projectDir: string;
}

const cache = new Map<EventFixtureName, LoadedFixture>();

/** Reads a fixture and its expected values (cached; the parsed objects are never mutated). */
export function loadFixture(name: EventFixtureName): LoadedFixture {
  const cached = cache.get(name);
  if (cached !== undefined) return cached;
  const jsonl = readFileSync(path.join(EVENT_FIXTURES_DIR, `${name}.jsonl`), 'utf8');
  const events = jsonl
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as FixtureEvent);
  const expected = JSON.parse(
    readFileSync(path.join(EVENT_FIXTURES_DIR, `${name}.expected.json`), 'utf8'),
  ) as ExpectedFixture;
  const first = events[0];
  if (first === undefined) throw new Error(`fixture ${name} is empty`);
  const loaded: LoadedFixture = {
    name,
    events,
    expected,
    sessionId: first.session_id,
    projectDir: first.project_dir ?? '',
  };
  cache.set(name, loaded);
  return loaded;
}

/** Index of the first event of the given kinds, or -1. */
export function indexOfEvent(
  fixture: LoadedFixture,
  predicate: (event: FixtureEvent, index: number) => boolean,
): number {
  return fixture.events.findIndex(predicate);
}

/** Moves a path of the fixture (`C:\Users\usuario\.claude\...`) into the temporary Claude config folder. */
export function rewriteClaudePath(original: string, claudeConfigDir: string): string {
  if (!original.toLowerCase().startsWith(FIXTURE_CLAUDE_DIR.toLowerCase() + '\\')) return original;
  return path.win32.join(claudeConfigDir, original.slice(FIXTURE_CLAUDE_DIR.length + 1));
}

/**
 * The spool line of a hook event: the real envelope, the same `event_id`, the transcript paths inside the sandbox.
 * `shiftMs` moves `spool_ts` (the `ts` of a hook event) by a constant: the whole timeline keeps its intervals and only
 * its place on the clock changes ("rebase to now", see `rebaseShiftMs`).
 */
export function toSpoolLine(event: FixtureEvent, claudeConfigDir: string, shiftMs = 0): SpoolLine {
  if (event.source !== 'hook')
    throw new Error(`only hook events become spool lines (${event.kind})`);
  const payload: Record<string, unknown> = { ...event.payload };
  for (const key of ['transcript_path', 'agent_transcript_path']) {
    const value = payload[key];
    if (typeof value === 'string') payload[key] = rewriteClaudePath(value, claudeConfigDir);
  }
  return {
    schema_version: 1,
    event_id: event.event_id,
    spool_ts: shiftMs === 0 ? event.ts : new Date(Date.parse(event.ts) + shiftMs).toISOString(),
    source: 'hook',
    redact_version: event.redact_version,
    project_dir: event.project_dir,
    payload,
  };
}

/** The hook events of `[from, to]` (inclusive indexes of the fixture) as spool lines, in order. */
export function spoolLinesBetween(
  fixture: LoadedFixture,
  claudeConfigDir: string,
  from: number,
  to: number,
  shiftMs = 0,
): SpoolLine[] {
  const lines: SpoolLine[] = [];
  const last = Math.min(to, fixture.events.length - 1);
  for (let index = Math.max(from, 0); index <= last; index += 1) {
    const event = fixture.events[index];
    if (event?.source === 'hook') lines.push(toSpoolLine(event, claudeConfigDir, shiftMs));
  }
  return lines;
}

/**
 * Shift that puts the event at `anchorIndex` (default: the LAST one) `endedAgoMs` before `now`. The fixtures are dated 2026-10-19/20: the
 * building lists as "Recentes" only sessions of the last 7 days, and a live scene anchors on the last event, so tests
 * that need a coherent "now" (a user action is stamped with the real time) rebase the timeline.
 */
export function rebaseShiftMs(
  fixture: LoadedFixture,
  now: number,
  endedAgoMs: number,
  anchorIndex = fixture.events.length - 1,
): number {
  const anchor = fixture.events[anchorIndex];
  if (anchor === undefined) return 0;
  return now - endedAgoMs - Date.parse(anchor.ts);
}

/** `<dataDir>\spool\<AAAA-MM-DD>\<session>.jsonl`; the day is the UTC day of the first event, kept for the whole session. */
export function spoolFileFor(dataDir: string, fixture: LoadedFixture, shiftMs = 0): string {
  const first = fixture.events[0];
  const day = new Date(Date.parse(first?.ts ?? new Date().toISOString()) + shiftMs)
    .toISOString()
    .slice(0, 10);
  return path.join(dataDir, 'spool', day, `${fixture.sessionId}.jsonl`);
}

/** Appends the lines to the spool file in ONE write (the ingestor holds a trailing partial line until its newline). */
export async function appendSpool(
  file: string,
  lines: readonly (SpoolLine | Record<string, unknown>)[],
): Promise<void> {
  if (lines.length === 0) return;
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''), 'utf8');
}

/** The transcript line with its `timestamp` moved by `shiftMs` (the hook events are moved by the same amount). */
function shiftTimestamp(
  line: Readonly<Record<string, unknown>>,
  shiftMs: number,
): Readonly<Record<string, unknown>> {
  const stamp = line.timestamp;
  if (shiftMs === 0 || typeof stamp !== 'string') return line;
  return { ...line, timestamp: new Date(Date.parse(stamp) + shiftMs).toISOString() };
}

export interface TranscriptFile {
  readonly file: string;
  /** Content of the JSONL transcript. */
  readonly lines: readonly string[];
  /** `agent-<id>.meta.json` content for subagent files (the parent comes from the fixture). */
  readonly meta: { readonly file: string; readonly body: string } | null;
}

/** `<config>\projects\<slug>\<session>` taken from the `transcript_path` of the first hook event. */
function transcriptStem(fixture: LoadedFixture, claudeConfigDir: string): string {
  for (const event of fixture.events) {
    const value = event.payload.transcript_path;
    if (typeof value === 'string') {
      const moved = rewriteClaudePath(value, claudeConfigDir);
      return moved.slice(0, -'.jsonl'.length);
    }
  }
  throw new Error(`fixture ${fixture.name} has no transcript_path`);
}

/**
 * The transcript files of a fixture: the main thread (`<session>.jsonl`) and one file per subagent
 * (`<session>\subagents\agent-<id>.jsonl` plus `.meta.json` with the parent). The lines are the raw transcript lines
 * kept in the `payload` of the `usage` events, so the real reader derives the same token counts.
 */
export function transcriptFiles(
  fixture: LoadedFixture,
  claudeConfigDir: string,
  shiftMs = 0,
): TranscriptFile[] {
  const stem = transcriptStem(fixture, claudeConfigDir);
  const byAgent = new Map<string, { lines: string[]; parent: string | undefined }>();
  for (const event of fixture.events) {
    if (event.source !== 'transcript') continue;
    const key = event.agent_id ?? '';
    let bucket = byAgent.get(key);
    if (bucket === undefined) {
      bucket = { lines: [], parent: event.parent_agent_id };
      byAgent.set(key, bucket);
    }
    bucket.lines.push(JSON.stringify(shiftTimestamp(event.payload, shiftMs)));
  }
  const files: TranscriptFile[] = [];
  for (const [agentId, bucket] of byAgent) {
    if (agentId === '') {
      files.push({ file: `${stem}.jsonl`, lines: bucket.lines, meta: null });
      continue;
    }
    const file = path.win32.join(stem, 'subagents', `agent-${agentId}.jsonl`);
    const metaBody =
      bucket.parent === undefined ? '{}' : JSON.stringify({ parentAgentId: bucket.parent });
    files.push({
      file,
      lines: bucket.lines,
      meta: { file: file.replace(/\.jsonl$/, '.meta.json'), body: metaBody },
    });
  }
  return files;
}

/** Writes the transcript files (and their meta files) of the fixture. Returns the number of files written. */
export async function writeTranscripts(
  fixture: LoadedFixture,
  claudeConfigDir: string,
  shiftMs = 0,
): Promise<number> {
  const files = transcriptFiles(fixture, claudeConfigDir, shiftMs);
  for (const transcript of files) {
    await mkdir(path.dirname(transcript.file), { recursive: true });
    if (transcript.meta !== null)
      await writeFile(transcript.meta.file, transcript.meta.body, 'utf8');
    await writeFile(transcript.file, transcript.lines.map((line) => `${line}\n`).join(''), 'utf8');
  }
  return files.length;
}
