// Feeding the running app with recorded events (tests/fixtures/events/*.jsonl) through the REAL pipeline.
//
// The events never reach the renderer directly: they are written as spool lines (the format of the native hook, with the
// fixture's own `event_id`) into `<LOCALAPPDATA>\Escritorio\spool\<day>\<session>.jsonl`, where the ingestor of the app
// reads them, stores them in the database and pushes them to the window. The `usage` events of the fixtures come from
// transcript files written under the sandbox's Claude config folder (the real transcript reader derives them). The
// conversion is tests/fixtures/qa/to-spool.ts; this module only decides WHEN to write.
//
//   const feed = await feedFixture(desktop, 'landing-pequena', { upTo: 68 });   // events 0..68 are in the spool
//   await feed.playTo(118);                                                     // events 69..118 are appended
//
// The app has no test clock: waits are on observable state (the accessible list, the building cards...), never on time.
import { randomBytes } from 'node:crypto';

import {
  appendSpool,
  loadFixture,
  spoolFileFor,
  rebaseShiftMs,
  spoolLinesBetween,
  writeTranscripts,
  type EventFixtureName,
  type LoadedFixture,
} from '../../fixtures/qa/to-spool.ts';

import type { AppHandle } from './launch.ts';
import type { Sandbox } from './sandbox.ts';

export type { EventFixtureName, LoadedFixture };

export interface FeedOptions {
  /** Write the events 0..upTo (inclusive) right away. Default: none (use `playTo`). */
  readonly upTo?: number;
  /** Also write the transcript files, so the real reader derives the `usage` events (tokens). Default: false. */
  readonly transcripts?: boolean;
  /**
   * `'now'` moves the timeline so the LAST event of the fixture is `endedAgoMs` (default 2 min) before the test starts:
   * the sessions are "recent", and user actions (stamped with the real time) come after the fixture events, as live.
   * `'original'` (default) keeps the dates of the file (2026-10-19/20): use it when an absolute date is the subject.
   * The transcript lines (tokens) are shifted by the same amount.
   */
  readonly rebase?: 'original' | 'now';
  readonly endedAgoMs?: number;
  /**
   * With `rebase: 'now'`: the event that lands `endedAgoMs` before the test starts (default: the last of the fixture).
   * A scene played only up to the middle of a long session anchors here, so its agents are not "an hour old" when the
   * user acts (an action is stamped with the real time).
   */
  readonly anchorIndex?: number;
}

export interface Feeder {
  readonly fixture: LoadedFixture;
  readonly sandbox: Sandbox;
  /** Spool file the lines go to. */
  readonly spoolFile: string;
  /** Milliseconds added to every hook timestamp (0 = original dates). */
  readonly shiftMs: number;
  /** Index of the last event written (hook events only reach the spool; `-1` = nothing yet). */
  readonly position: number;
  /** Appends the hook events after `position` up to `index` (inclusive). Returns how many spool lines were written. */
  playTo(index: number): Promise<number>;
  /** Appends everything that is left. */
  playAll(): Promise<number>;
  /** Writes the transcript files (call BEFORE the hook events that mention them reach the ingestor). */
  writeTranscripts(): Promise<number>;
  /** Appends the same lines again (duplicates): the ingestor must discard them by `event_id`. */
  replay(from: number, to: number): Promise<number>;
  /** `event_id` of the fixture event at `index`. */
  eventId(index: number): string;
}

/** A feeder over a sandbox: works with the app closed (`beforeLaunch`) or running. */
export function createFeeder(
  sandbox: Sandbox,
  name: EventFixtureName,
  options: Pick<FeedOptions, 'rebase' | 'endedAgoMs' | 'anchorIndex'> = {},
): Feeder {
  const fixture = loadFixture(name);
  const shiftMs =
    options.rebase === 'now'
      ? rebaseShiftMs(fixture, Date.now(), options.endedAgoMs ?? 120_000, options.anchorIndex)
      : 0;
  const spoolFile = spoolFileFor(sandbox.dataDir, fixture, shiftMs);
  let position = -1;
  const feeder: Feeder = {
    fixture,
    sandbox,
    spoolFile,
    shiftMs,
    get position() {
      return position;
    },
    async playTo(index) {
      const last = Math.min(index, fixture.events.length - 1);
      if (last <= position) return 0;
      const lines = spoolLinesBetween(
        fixture,
        sandbox.claudeConfigDir,
        position + 1,
        last,
        shiftMs,
      );
      await appendSpool(spoolFile, lines);
      position = last;
      return lines.length;
    },
    playAll() {
      return feeder.playTo(fixture.events.length - 1);
    },
    writeTranscripts() {
      return writeTranscripts(fixture, sandbox.claudeConfigDir, shiftMs);
    },
    async replay(from, to) {
      const lines = spoolLinesBetween(fixture, sandbox.claudeConfigDir, from, to, shiftMs);
      await appendSpool(spoolFile, lines);
      return lines.length;
    },
    eventId(index) {
      const event = fixture.events[index];
      if (event === undefined)
        throw new RangeError(`fixture ${name} has no event ${String(index)}`);
      return event.event_id;
    },
  };
  return feeder;
}

/**
 * Feeds `fixture` into the running app: writes the transcripts (when asked) and then the events up to `upTo` into the
 * spool. Resolves when the lines are on disk; the app ingests them within a few hundred milliseconds, so assert on the
 * resulting state with web-first expectations.
 */
export async function feedFixture(
  desktop: Pick<AppHandle, 'sandbox'>,
  name: EventFixtureName,
  options: FeedOptions = {},
): Promise<Feeder> {
  const feeder = createFeeder(desktop.sandbox, name, options);
  if (options.transcripts === true) await feeder.writeTranscripts();
  if (options.upTo !== undefined) await feeder.playTo(options.upTo);
  return feeder;
}

/** A UUIDv7 stamped with `ms` (the event ids the hook generates). */
export function uuidV7At(ms: number): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(ms, 0, 6);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface SpoolErrorOptions {
  readonly payloadError: 'invalid_json' | 'not_object' | 'too_big' | 'redact_failed';
  readonly stdinBytes?: number;
  /** What the hook could still read before failing. Without `session_id` the ingestor quarantines the line. */
  readonly meta?: {
    readonly session_id?: string;
    readonly hook_event_name?: string;
    readonly tool_name?: string;
    readonly agent_id?: string;
  };
  readonly at?: number;
}

/**
 * A metadata-only spool line (`SpoolErrorLineSchema`, contract eventos.md v1.1): `payload: null`, the error code and the size
 * of the stdin, never its content. This is what the native hook writes when it cannot redact or parse the payload.
 */
export function spoolErrorLine(
  feeder: Feeder,
  options: SpoolErrorOptions,
): Record<string, unknown> {
  const at = options.at ?? Date.now();
  return {
    schema_version: 1,
    event_id: uuidV7At(at),
    spool_ts: new Date(at).toISOString(),
    source: 'hook',
    redact_version: '0.0.0-fixture+000000000000',
    project_dir: feeder.fixture.projectDir,
    payload: null,
    payload_error: options.payloadError,
    stdin_bytes: options.stdinBytes ?? 42,
    ...(options.meta === undefined ? {} : { meta: options.meta }),
  };
}

/** Appends raw lines to the spool of the feeder (one write). */
export async function appendRawSpool(
  feeder: Feeder,
  lines: readonly Record<string, unknown>[],
): Promise<void> {
  await appendSpool(feeder.spoolFile, lines);
}
