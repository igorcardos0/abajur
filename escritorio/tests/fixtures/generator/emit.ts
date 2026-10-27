import {
  NormalizedEventSchema,
  SpoolLineSchema,
  createUuidV7Generator,
  normalizeSpoolLine,
  normalizeTranscriptLine,
  type NormalizeResult,
  type NormalizedEvent,
} from '../../../packages/contracts/src/index.ts';
import type { RawRecord, World } from './engine.ts';
import { isoTs } from './formats.ts';
import type { Rng } from './prng.ts';

/**
 * Turns the raw records into normalized events exactly as the real ingestion would: hook stdin -> spool envelope
 * (`SpoolLineSchema`) -> `normalizeSpoolLine`; transcript line -> `normalizeTranscriptLine`; app action ->
 * `NormalizedEventSchema`. `event_id` is a UUIDv7 generated "at the origin" with the record time as the clock, so
 * ids grow with `ts`. Records are ordered by `ts` (ties keep creation order: stable).
 */
export function emit(
  world: World,
  redactVersion: string,
  rng: Rng,
): { events: NormalizedEvent[]; jsonl: string } {
  const sorted = [...world.records].sort((x, y) => x.ts - y.ts || x.seq - y.seq);
  let clock = 0;
  const newId = createUuidV7Generator({
    now: () => clock,
    random: (b) => {
      rng.bytes(b);
    },
  });
  const projectDir = world.project.root;
  const events: NormalizedEvent[] = [];

  const take = (result: NormalizeResult, record: RawRecord): NormalizedEvent => {
    if (!result.ok) {
      throw new Error(
        `normalizer rejected a ${record.type} record (seq ${String(record.seq)}): ${result.code} ${result.detail ?? ''}`,
      );
    }
    const [event] = result.events;
    if (result.events.length !== 1 || !event) {
      throw new Error(
        `normalizer returned ${String(result.events.length)} events for a ${record.type} record (seq ${String(record.seq)}, skipped: ${result.skipped ?? '-'})`,
      );
    }
    return event;
  };

  for (const record of sorted) {
    clock = record.ts;
    const ts = isoTs(record.ts);
    if (record.type === 'hook') {
      const line = {
        schema_version: 1,
        event_id: newId(),
        spool_ts: ts,
        source: 'hook',
        redact_version: redactVersion,
        project_dir: projectDir,
        payload: record.payload,
      };
      const envelope = SpoolLineSchema.safeParse(line);
      if (!envelope.success) throw new Error(`invalid spool envelope (seq ${String(record.seq)})`);
      events.push(take(normalizeSpoolLine(JSON.stringify(line)), record));
    } else if (record.type === 'transcript') {
      const meta = {
        ts,
        redact_version: redactVersion,
        project_dir: projectDir,
        newEventId: newId,
        ...(record.parentAgentId === undefined ? {} : { parent_agent_id: record.parentAgentId }),
      };
      events.push(take(normalizeTranscriptLine(JSON.stringify(record.line), meta), record));
    } else {
      const candidate = {
        event_id: newId(),
        schema_version: 1,
        source: 'app',
        session_id: world.sessionId,
        project_dir: projectDir,
        ...(record.agentId === undefined ? {} : { agent_id: record.agentId }),
        ...(record.agentType === undefined ? {} : { agent_type: record.agentType }),
        kind: 'user_action',
        ts,
        redact_version: redactVersion,
        payload: record.payload,
        action: record.action,
        outcome: record.outcome,
        confirmation: record.confirmation,
        ...(record.contentSha256 === undefined ? {} : { content_sha256: record.contentSha256 }),
      };
      const parsed = NormalizedEventSchema.safeParse(candidate);
      if (!parsed.success) {
        throw new Error(
          `invalid user_action (seq ${String(record.seq)}): ${parsed.error.issues.map((i) => i.path.join('.')).join(',')}`,
        );
      }
      events.push(parsed.data);
    }
  }
  const jsonl = events.map((e) => JSON.stringify(e)).join('\n') + '\n';
  return { events, jsonl };
}
