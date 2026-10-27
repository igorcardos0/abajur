import { describe, expect, it } from 'vitest';
import {
  EVENT_KINDS,
  NormalizedEventSchema,
  SpoolLineSchema,
  TARGET_MAX_LENGTH,
  UsageSchema,
  dedupKey,
  type NormalizedEvent,
} from './events.ts';
import { uuidv7 } from './ids.ts';

const SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';

function event(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    event_id: uuidv7(),
    schema_version: 1,
    source: 'hook',
    session_id: SESSION,
    project_dir: 'C:\\proj',
    kind: 'tool_start',
    hook_event_name: 'PreToolUse',
    tool_use_id: 'toolu_01KUZy6upMWhaxEwptuuHQk8',
    tool: 'Bash',
    target: 'echo ok',
    ts: '2026-10-27T20:56:05.542Z',
    redact_version: 'r1',
    payload: { session_id: SESSION, nested: { a: [1, 'x', null, true] } },
    ...overrides,
  };
}

function spool(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    event_id: uuidv7(),
    spool_ts: '2026-10-27T20:56:05.542Z',
    source: 'hook',
    redact_version: 'r1',
    project_dir: null,
    payload: { session_id: SESSION, hook_event_name: 'Stop' },
    ...overrides,
  };
}

describe('SpoolLineSchema', () => {
  it('accepts the envelope written by the hook', () => {
    expect(SpoolLineSchema.safeParse(spool()).success).toBe(true);
    expect(SpoolLineSchema.safeParse(spool({ project_dir: 'C:\\p' })).success).toBe(true);
  });

  it.each([
    ['extra field', { extra: 1 }],
    ['schema_version 2', { schema_version: 2 }],
    ['event_id v4', { event_id: '0190163d-8694-439b-aea5-966c26f8ad91' }],
    ['source spool', { source: 'spool' }],
    ['spool_ts with offset', { spool_ts: '2026-10-27T17:56:05.542-03:00' }],
    ['spool_ts not a date', { spool_ts: 'ontem' }],
    ['empty redact_version', { redact_version: '' }],
    ['payload array', { payload: [] }],
    ['payload string', { payload: 'x' }],
  ])('rejects %s', (_label, overrides) => {
    expect(SpoolLineSchema.safeParse(spool(overrides)).success).toBe(false);
  });

  it('rejects a __proto__ key at the envelope level (strict)', () => {
    const raw = JSON.parse(
      `{"schema_version":1,"event_id":"${uuidv7()}","spool_ts":"2026-10-27T20:56:05.542Z","source":"hook","redact_version":"r1","project_dir":null,"payload":{},"__proto__":{"polluted":1}}`,
    ) as unknown;
    expect(SpoolLineSchema.safeParse(raw).success).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('NormalizedEventSchema', () => {
  it('accepts every observed kind', () => {
    for (const kind of EVENT_KINDS.filter((k) => k !== 'user_action')) {
      expect(NormalizedEventSchema.safeParse(event({ kind })).success, kind).toBe(true);
    }
  });

  it('accepts user_action only from source app, with action/outcome/confirmation', () => {
    const ok = event({
      kind: 'user_action',
      source: 'app',
      action: 'message',
      outcome: 'queued',
      confirmation: 'none',
      content_sha256: 'a'.repeat(64),
      hook_event_name: undefined,
    });
    delete ok.hook_event_name;
    expect(NormalizedEventSchema.safeParse(ok).success).toBe(true);
    expect(NormalizedEventSchema.safeParse({ ...ok, source: 'hook' }).success).toBe(false);
    const { action: _a, ...withoutAction } = ok;
    expect(NormalizedEventSchema.safeParse(withoutAction).success).toBe(false);
    expect(NormalizedEventSchema.safeParse({ ...ok, action: 'rm -rf' }).success).toBe(false);
    expect(NormalizedEventSchema.safeParse({ ...ok, content_sha256: 'texto' }).success).toBe(false);
  });

  it('rejects `action` on observed kinds and unknown kinds', () => {
    expect(NormalizedEventSchema.safeParse(event({ action: 'message' })).success).toBe(false);
    expect(NormalizedEventSchema.safeParse(event({ kind: 'tool_progress' })).success).toBe(false);
  });

  it.each([
    ['extra field', { extra: true }],
    ['schema_version 2', { schema_version: 2 }],
    ['source spool', { source: 'spool' }],
    ['bad session_id', { session_id: 'a b' }],
    ['bad agent_id', { agent_id: 'x y' }],
    ['bad tool_use_id', { tool_use_id: 'toolu with space' }],
    ['bad hook_event_name', { hook_event_name: 'preToolUse!' }],
    ['ts without Z', { ts: '2026-10-27T20:56:05' }],
    ['negative duration', { duration_ms: -1 }],
    ['fractional duration', { duration_ms: 1.5 }],
    ['target too long', { target: 'x'.repeat(TARGET_MAX_LENGTH + 1) }],
    ['payload not object', { payload: null }],
    ['payload with non-finite number', { payload: { f: Number.NaN } }],
    ['missing event_id', { event_id: undefined }],
  ])('rejects %s', (_label, overrides) => {
    const removed = new Set(
      Object.entries(overrides)
        .filter(([, v]) => v === undefined)
        .map(([k]) => k),
    );
    const candidate = Object.fromEntries(
      Object.entries(event(overrides)).filter(([k]) => !removed.has(k)),
    );
    expect(NormalizedEventSchema.safeParse(candidate).success).toBe(false);
  });

  it('accepts the size limits exactly', () => {
    expect(
      NormalizedEventSchema.safeParse(event({ target: 'x'.repeat(TARGET_MAX_LENGTH) })).success,
    ).toBe(true);
    expect(NormalizedEventSchema.safeParse(event({ agent_type: '' })).success).toBe(true);
    expect(NormalizedEventSchema.safeParse(event({ agent_type: 'a'.repeat(257) })).success).toBe(
      false,
    );
  });

  it('keeps the raw payload tolerant to unknown fields', () => {
    const parsed = NormalizedEventSchema.parse(
      event({ payload: { brand_new_field: { deep: [1, 2] } } }),
    );
    expect(parsed.payload).toEqual({ brand_new_field: { deep: [1, 2] } });
  });

  it('drops __proto__ inside the payload and never pollutes Object.prototype', () => {
    const raw = JSON.parse(
      `{"event_id":"${uuidv7()}","schema_version":1,"source":"hook","session_id":"${SESSION}","project_dir":null,"kind":"stop","ts":"2026-10-27T20:56:05.542Z","redact_version":"r1","payload":{"__proto__":{"polluted":"yes"},"ok":1}}`,
    ) as unknown;
    const parsed = NormalizedEventSchema.parse(raw);
    expect(Object.keys(parsed.payload)).toEqual(['ok']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('validates usage strictly; unavailable usage is absence', () => {
    expect(
      UsageSchema.safeParse({
        input_tokens: 1,
        output_tokens: 2,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 3,
      }).success,
    ).toBe(true);
    expect(UsageSchema.safeParse({ input_tokens: 1, output_tokens: 2 }).success).toBe(false);
    expect(
      UsageSchema.safeParse({
        input_tokens: 1,
        output_tokens: 2,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        cost: 1,
      }).success,
    ).toBe(false);
    expect(NormalizedEventSchema.safeParse(event({ kind: 'usage', usage: null })).success).toBe(
      false,
    );
  });
});

describe('dedupKey', () => {
  const parse = (o: Record<string, unknown>): NormalizedEvent =>
    NormalizedEventSchema.parse(event(o));

  it('matches a hook event and the equivalent SDK event by (session, tool_use_id, hook event)', () => {
    const hook = parse({});
    const { hook_event_name: _h, ...sdkRaw } = event({ source: 'sdk' });
    const sdk = NormalizedEventSchema.parse(sdkRaw);
    expect(dedupKey(hook)).toBe(dedupKey(sdk));
    expect(dedupKey(hook)).toBe(`tool|${SESSION}|toolu_01KUZy6upMWhaxEwptuuHQk8|PreToolUse`);
  });

  it('separates start, end and error of the same tool call', () => {
    const start = parse({});
    const end = parse({ kind: 'tool_end', hook_event_name: 'PostToolUse' });
    const error = parse({ kind: 'tool_error', hook_event_name: 'PostToolUseFailure' });
    expect(new Set([dedupKey(start), dedupKey(end), dedupKey(error)]).size).toBe(3);
  });

  it('two identical events with distinct event_id and no tool_use_id stay distinct', () => {
    const a = parse({ kind: 'stop', tool_use_id: undefined, hook_event_name: 'Stop' });
    const raw = event({ kind: 'stop', hook_event_name: 'Stop' });
    delete raw.tool_use_id;
    const b = NormalizedEventSchema.parse(raw);
    const rawA = event({ kind: 'stop', hook_event_name: 'Stop' });
    delete rawA.tool_use_id;
    const a2 = NormalizedEventSchema.parse(rawA);
    expect(a.kind).toBe('stop');
    expect(dedupKey(a2)).not.toBe(dedupKey(b));
    expect(dedupKey(b)).toBe(`event|${b.event_id}`);
  });

  it('uses agent_id for agent lifecycle, message_id for usage and session for SDK init', () => {
    const agent = parse({
      kind: 'agent_start',
      agent_id: 'a7ef54b8dcf846b4e',
      hook_event_name: 'SubagentStart',
    });
    expect(dedupKey(agent)).toBe(`agent|${SESSION}|a7ef54b8dcf846b4e|agent_start`);
    const usage = parse({ kind: 'usage', message_id: 'msg_01', tool_use_id: undefined });
    const usageRaw = event({ kind: 'usage', message_id: 'msg_01', source: 'transcript' });
    delete usageRaw.tool_use_id;
    delete usageRaw.hook_event_name;
    expect(dedupKey(NormalizedEventSchema.parse(usageRaw))).toBe(`usage|${SESSION}|msg_01`);
    expect(usage.kind).toBe('usage');
    const initRaw = event({ kind: 'session_start', source: 'sdk' });
    delete initRaw.tool_use_id;
    expect(dedupKey(NormalizedEventSchema.parse(initRaw))).toBe(`sdk-init|${SESSION}`);
  });
});
