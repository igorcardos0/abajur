import { NormalizedEventSchema, dedupKey, type NormalizedEvent } from '@escritorio/contracts';
import { describe, expect, it } from 'vitest';
import { openDatabase, type EscritorioDb } from './client.ts';
import {
  MAIN_AGENT_ID,
  MappingError,
  agentColumnOf,
  agentIdOfColumn,
  agentRefOf,
  dedupKeyColumn,
  fromEventRow,
  toEventRow,
  type EventRefs,
} from './mapping.ts';
import { decodePayload } from './payload-codec.ts';
import type { EventRow, UserActionRow } from './schema/events.ts';
import {
  FIXTURE_NAMES,
  ingestForTest,
  readFixtureEvents,
  type FixtureName,
} from './test-support.ts';

const CTX = { session_ref: 1, agent_ref: 2, redact_ref: 3 };
const REFS = (e: NormalizedEvent): EventRefs => ({
  session_id: e.session_id,
  project_dir: e.project_dir,
  redact_version: e.redact_version,
});

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof MappingError) return e.code;
    throw e;
  }
  return 'NO_ERROR';
}

function find(events: NormalizedEvent[], pred: (e: NormalizedEvent) => boolean): NormalizedEvent {
  const e = events.find(pred);
  if (!e) throw new Error('fixture event not found');
  return e;
}

/** toEventRow -> fromEventRow without a database. */
function roundTrip(e: NormalizedEvent): NormalizedEvent {
  const m = toEventRow(e, CTX);
  const ua: UserActionRow | null = m.userAction ? { seq: 1, ...m.userAction } : null;
  return fromEventRow({ seq: 1, ...m.row }, m.payload, ua, agentRefOf(e), REFS(e));
}

describe('agent translation', () => {
  it("maps the main thread '' <-> undefined", () => {
    expect(MAIN_AGENT_ID).toBe('');
    expect(agentColumnOf(undefined)).toBe('');
    expect(agentColumnOf('a1b2')).toBe('a1b2');
    expect(agentIdOfColumn('')).toBeUndefined();
    expect(agentIdOfColumn('a1b2')).toBe('a1b2');
  });
});

describe('toEventRow', () => {
  const landing = readFixtureEvents('landing-pequena');
  const withError = readFixtureEvents('com-erro-e-correcao');

  it('extracts ts_ms, token columns and model from usage', () => {
    const e = find(landing, (x) => x.kind === 'usage');
    const { row } = toEventRow(e, CTX);
    expect(row.ts_ms).toBe(Date.parse(e.ts));
    expect(row.tok_input).toBe(e.usage?.input_tokens);
    expect(row.tok_output).toBe(e.usage?.output_tokens);
    expect(row.tok_cache_creation).toBe(e.usage?.cache_creation_input_tokens);
    expect(row.tok_cache_read).toBe(e.usage?.cache_read_input_tokens);
    expect(row.model).toBe(e.usage?.model);
    expect(row.session_ref).toBe(1);
    expect(row.agent_ref).toBe(2);
    expect(row.redact_ref).toBe(3);
  });

  it('leaves token columns NULL on events without usage (unavailable is NULL, not 0)', () => {
    const { row } = toEventRow(
      find(landing, (x) => x.kind === 'tool_start'),
      CTX,
    );
    expect([
      row.tok_input,
      row.tok_output,
      row.tok_cache_creation,
      row.tok_cache_read,
      row.model,
    ]).toEqual([null, null, null, null, null]);
  });

  it('stores dedup_key NULL when the contract key is event|<event_id>', () => {
    const prompt = find(landing, (x) => x.kind === 'prompt');
    expect(dedupKey(prompt)).toBe(`event|${prompt.event_id}`);
    expect(toEventRow(prompt, CTX).row.dedup_key).toBeNull();
    expect(dedupKeyColumn(prompt)).toBeNull();
  });

  it('stores the contract key when there is cross-source identity', () => {
    const tool = find(landing, (x) => x.kind === 'tool_end');
    expect(toEventRow(tool, CTX).row.dedup_key).toBe(dedupKey(tool));
    const usage = find(landing, (x) => x.kind === 'usage');
    expect(toEventRow(usage, CTX).row.dedup_key).toBe(
      `usage|${usage.session_id}|${String(usage.message_id)}`,
    );
  });

  it('reads is_interrupt only from tool_error payloads', () => {
    const errors = withError.filter((x) => x.kind === 'tool_error');
    expect(errors.length).toBeGreaterThan(0);
    for (const e of errors) {
      const flag = e.payload.is_interrupt;
      const expected = typeof flag === 'boolean' ? (flag ? 1 : 0) : null;
      expect(toEventRow(e, CTX).row.is_interrupt).toBe(expected);
    }
    // The fixtures only have is_interrupt=false: check true and absent with edited copies.
    const first = errors[0];
    if (!first) throw new Error('fixture has no tool_error');
    const yes: NormalizedEvent = { ...first, payload: { ...first.payload, is_interrupt: true } };
    expect(toEventRow(yes, CTX).row.is_interrupt).toBe(1);
    const { is_interrupt: _dropped, ...rest } = first.payload;
    expect(toEventRow({ ...first, payload: rest }, CTX).row.is_interrupt).toBeNull();
    const other = find(withError, (x) => x.kind === 'tool_end');
    expect(toEventRow(other, CTX).row.is_interrupt).toBeNull();
    const faked: NormalizedEvent = { ...other, payload: { ...other.payload, is_interrupt: true } };
    expect(toEventRow(faked, CTX).row.is_interrupt).toBeNull();
  });

  it('builds the user_actions row for user_action events only', () => {
    const ua = find(withError, (x) => x.kind === 'user_action');
    const m = toEventRow(ua, CTX);
    expect(m.userAction).not.toBeNull();
    if (ua.kind !== 'user_action') throw new Error('unreachable');
    expect(m.userAction).toEqual({
      action: ua.action,
      outcome: ua.outcome,
      confirmation: ua.confirmation,
      content_sha256: ua.content_sha256 ?? null,
    });
    expect(
      toEventRow(
        find(withError, (x) => x.kind === 'tool_end'),
        CTX,
      ).userAction,
    ).toBeNull();
  });

  it('rejects what the model cannot represent', () => {
    const usage = find(landing, (x) => x.kind === 'usage');
    const tool = find(landing, (x) => x.kind === 'tool_start');
    if (usage.kind === 'user_action' || usage.usage === undefined) throw new Error('fixture shape');
    expect(codeOf(() => toEventRow({ ...tool, usage: usage.usage }, CTX))).toBe(
      'USAGE_ON_NON_USAGE_EVENT',
    );
    expect(codeOf(() => toEventRow({ ...tool, source: 'app' }, CTX))).toBe('APP_SOURCE_MISMATCH');
    expect(codeOf(() => toEventRow({ ...tool, ts: 'not a date' }, CTX))).toBe('INVALID_TIMESTAMP');
  });
});

describe('fromEventRow', () => {
  const landing = readFixtureEvents('landing-pequena');

  it('normalizes ts to ISO with milliseconds and Z', () => {
    const e = find(landing, (x) => x.kind === 'tool_start');
    const m = toEventRow({ ...e, ts: '2026-10-19T12:00:00Z' }, CTX);
    const back = fromEventRow({ seq: 1, ...m.row }, m.payload, null, agentRefOf(e), REFS(e));
    expect(back.ts).toBe('2026-10-19T12:00:00.000Z');
    const offset = toEventRow({ ...e, ts: '2026-10-19T12:00:00.123456Z' }, CTX);
    expect(
      fromEventRow({ seq: 1, ...offset.row }, offset.payload, null, agentRefOf(e), REFS(e)).ts,
    ).toBe('2026-10-19T12:00:00.123Z');
  });

  it('omits absent optional fields (never null) and the agent_id of the main thread', () => {
    const e = find(landing, (x) => x.kind === 'prompt' && x.agent_id === undefined);
    const back = roundTrip(e);
    expect('agent_id' in back).toBe(false);
    for (const [key, value] of Object.entries(back)) {
      if (key === 'project_dir') continue; // nullable by contract
      expect(value, key).not.toBeNull();
      expect(value, key).not.toBeUndefined();
    }
    expect(Object.keys(back).sort()).toEqual(Object.keys(e).sort());
  });

  it('uses the agent_type of the agent row', () => {
    const e = find(landing, (x) => x.kind === 'tool_start' && x.agent_id !== undefined);
    const m = toEventRow(e, CTX);
    const back = fromEventRow(
      { seq: 1, ...m.row },
      m.payload,
      null,
      { agent_id: e.agent_id ?? '', agent_type: 'filled-by-agent' },
      REFS(e),
    );
    expect(back.agent_type).toBe('filled-by-agent');
  });

  it('keeps an empty agent_type (internal agent)', () => {
    const e = find(landing, (x) => x.kind === 'tool_start');
    const m = toEventRow(e, CTX);
    const back = fromEventRow(
      { seq: 1, ...m.row },
      m.payload,
      null,
      { agent_id: '', agent_type: '' },
      REFS(e),
    );
    expect(back.agent_type).toBe('');
  });

  it('refuses inconsistent rows', () => {
    const e = find(readFixtureEvents('com-erro-e-correcao'), (x) => x.kind === 'user_action');
    const m = toEventRow(e, CTX);
    const row: EventRow = { seq: 1, ...m.row };
    expect(codeOf(() => fromEventRow(row, m.payload, null, agentRefOf(e), REFS(e)))).toBe(
      'MISSING_USER_ACTION',
    );
    const tool = find(landing, (x) => x.kind === 'tool_start');
    const tm = toEventRow(tool, CTX);
    const ua: UserActionRow = {
      seq: 1,
      action: 'pause',
      outcome: 'applied',
      confirmation: 'none',
      content_sha256: null,
    };
    expect(
      codeOf(() =>
        fromEventRow({ seq: 1, ...tm.row }, tm.payload, ua, agentRefOf(tool), REFS(tool)),
      ),
    ).toBe('UNEXPECTED_USER_ACTION');
    expect(
      codeOf(() =>
        fromEventRow(
          { seq: 1, ...tm.row, schema_version: 2 },
          tm.payload,
          null,
          agentRefOf(tool),
          REFS(tool),
        ),
      ),
    ).toBe('UNSUPPORTED_SCHEMA_VERSION');
  });
});

describe.each(FIXTURE_NAMES)('round trip of fixture %s', (name) => {
  const events = readFixtureEvents(name);

  it('pure mapping gives back every event, valid and equal to the original', () => {
    let different = 0;
    for (const e of events) {
      const back = roundTrip(e);
      expect(NormalizedEventSchema.safeParse(back).success).toBe(true);
      if (JSON.stringify(sortKeys(back)) !== JSON.stringify(sortKeys(e))) different += 1;
    }
    expect(different).toBe(0);
  });
});

const EXPECTED_DUPLICATES: Record<FixtureName, number> = {
  'landing-pequena': 54,
  'com-erro-e-correcao': 77,
  'produto-medio': 150,
};

/** Reads the stored events of a database back as NormalizedEvents (what the repos will do). */
export function readBack(db: EscritorioDb): NormalizedEvent[] {
  const rows = db.sqlite.prepare('SELECT * FROM events ORDER BY seq').all() as EventRow[];
  const payloads = new Map(
    (
      db.sqlite.prepare('SELECT seq, enc, data FROM event_payloads').all() as {
        seq: number;
        enc: number;
        data: Buffer;
      }[]
    ).map((p) => [p.seq, decodePayload(p.enc, p.data)]),
  );
  const actions = new Map(
    (db.sqlite.prepare('SELECT * FROM user_actions').all() as UserActionRow[]).map((u) => [
      u.seq,
      u,
    ]),
  );
  const agents = new Map(
    (
      db.sqlite.prepare('SELECT id, agent_id, agent_type FROM agents').all() as {
        id: number;
        agent_id: string;
        agent_type: string | null;
      }[]
    ).map((a) => [a.id, a]),
  );
  const sessions = new Map(
    (
      db.sqlite
        .prepare(
          'SELECT s.id, s.session_id, p.dir FROM sessions s JOIN projects p ON p.id = s.project_ref',
        )
        .all() as { id: number; session_id: string; dir: string | null }[]
    ).map((s) => [s.id, s]),
  );
  const versions = new Map(
    (
      db.sqlite.prepare('SELECT id, version FROM redact_versions').all() as {
        id: number;
        version: string;
      }[]
    ).map((v) => [v.id, v.version]),
  );
  return rows.map((row) => {
    const agent = agents.get(row.agent_ref);
    const session = sessions.get(row.session_ref);
    const payload = payloads.get(row.seq);
    const version = versions.get(row.redact_ref);
    if (!agent || !session || !payload || !version)
      throw new Error(`dangling reference at seq ${String(row.seq)}`);
    return fromEventRow(row, payload, actions.get(row.seq) ?? null, agent, {
      session_id: session.session_id,
      project_dir: session.dir,
      redact_version: version,
    });
  });
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return (value as unknown[]).map(sortKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]) => [k, sortKeys(v)]),
    );
  }
  return value;
}

describe.each(FIXTURE_NAMES)('database round trip of fixture %s', (name) => {
  it('stores, deduplicates and reads back every stored event valid and equal to the original', () => {
    const events = readFixtureEvents(name);
    const db = openDatabase({ path: ':memory:' });
    const stats = ingestForTest(db, events);
    expect(stats.duplicates).toBe(EXPECTED_DUPLICATES[name]);
    expect(stats.inserted + stats.duplicates).toBe(events.length);

    const back = readBack(db);
    expect(back).toHaveLength(stats.inserted);
    const originals = new Map(events.map((e) => [e.event_id, e]));
    let differing = 0;
    const reasons = new Map<string, number>();
    back.forEach((b, i) => {
      expect(NormalizedEventSchema.safeParse(b).success).toBe(true);
      expect(b.event_id).toBe(stats.storedIds[i]);
      const original = originals.get(b.event_id);
      if (!original) throw new Error('unknown event');
      if (JSON.stringify(sortKeys(b)) === JSON.stringify(sortKeys(original))) return;
      differing += 1;
      // The only difference allowed is agent_type filled in / unified by the agent row.
      const { agent_type: bType, ...bRest } = b;
      const { agent_type: oType, ...oRest } = original;
      expect(sortKeys(bRest)).toEqual(sortKeys(oRest));
      const reason =
        oType === undefined
          ? 'agent_type filled from the agent'
          : 'agent_type unified to the agent';
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      expect(bType).toBeDefined();
    });
    // Recorded in the report: how many events differ and why.
    process.stdout.write(
      `[roundtrip] ${name}: ${String(events.length)} events, ${String(stats.duplicates)} deduplicated, ` +
        `${String(back.length)} stored, ${String(differing)} differ ${JSON.stringify([...reasons])}\n`,
    );
    db.close();
  });
});
