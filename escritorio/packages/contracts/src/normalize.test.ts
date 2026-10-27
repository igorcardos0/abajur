import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  AnySpoolLineSchema,
  NormalizedEventSchema,
  SpoolErrorLineSchema,
  TARGET_MAX_LENGTH,
  dedupKey,
  type NormalizedEvent,
} from './events.ts';
import { createUuidV7Generator, isUuidV7, uuidv7 } from './ids.ts';
import { MAX_JSON_DEPTH, toSafeJson } from './json.ts';
import {
  HOOK_EVENT_KIND,
  extractTarget,
  normalizeHookPayload,
  normalizeSdkMessage,
  normalizeSdkPermissionRequest,
  normalizeSpoolLine,
  normalizeTranscriptLine,
  truncateTarget,
  type NormalizeResult,
} from './normalize.ts';

const PAYLOADS = fileURLToPath(new URL('../../../tests/fixtures/spike/payloads/', import.meta.url));
const HOOKS_DIR = `${PAYLOADS}hooks/`;
const SDK_DIR = `${PAYLOADS}sdk/`;
const TRANSCRIPTS_DIR = `${PAYLOADS}transcripts/`;

const META = {
  ts: '2026-10-27T21:00:00.000Z',
  redact_version: 'test-1',
  project_dir: 'C:\\proj',
} as const;
const hookMeta = (source: 'hook' | 'sdk' = 'hook') => ({ ...META, event_id: uuidv7(), source });

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}
function jsonFiles(dir: string): string[] {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .sort()
    : [];
}
function ok(result: NormalizeResult): NormalizedEvent[] {
  if (!result.ok) throw new Error(`normalize failed: ${result.code} ${result.detail ?? ''}`);
  return result.events;
}
function only(result: NormalizeResult): NormalizedEvent {
  const events = ok(result);
  expect(events).toHaveLength(1);
  const [first] = events;
  if (!first) throw new Error('no event');
  return first;
}
const SESSION_FALLBACK = '03881f76-3b55-4aeb-a950-3332d9f44f71';

/** Classifies a file of payloads/sdk by its name (see tests/fixtures/spike/sdk/RESULTADOS.md). */
function normalizeSdkFixture(file: string): NormalizeResult {
  const raw = readJson(`${SDK_DIR}${file}`) as Record<string, unknown>;
  if (file.startsWith('hooks-')) return normalizeHookPayload(raw, hookMeta('hook'));
  if (file.startsWith('sdk-hook-callback-'))
    return normalizeHookPayload(raw.input, hookMeta('sdk'));
  if (file.startsWith('can-use-tool-')) {
    const r = (raw.received ?? raw) as Record<string, unknown>;
    return normalizeSdkPermissionRequest(
      {
        session_id: SESSION_FALLBACK,
        toolName: String(r.toolName),
        input: r.input,
        toolUseID: String(r.toolUseID),
        ...(typeof r.requestId === 'string' ? { requestId: r.requestId } : {}),
        agentID: null,
      },
      META,
    );
  }
  return normalizeSdkMessage(raw, META);
}

describe('real hook payloads (tests/fixtures/spike/payloads/hooks, O0-BE-01.1)', () => {
  const files = jsonFiles(HOOKS_DIR);

  it('the folder is complete (READY) and has payloads', () => {
    expect(existsSync(`${HOOKS_DIR}READY`)).toBe(true);
    expect(files.length).toBeGreaterThanOrEqual(30);
  });

  it.each(files)('%s normalizes', (file) => {
    const payload = readJson(`${HOOKS_DIR}${file}`) as Record<string, unknown>;
    const event = only(normalizeHookPayload(payload, hookMeta()));
    // Structural fields are copied exactly (SR-064) and the event validates.
    expect(NormalizedEventSchema.parse(event)).toEqual(event);
    expect(event.session_id).toBe(payload.session_id);
    expect(event.hook_event_name).toBe(payload.hook_event_name);
    expect(event.agent_id).toBe(payload.agent_id);
    expect(event.agent_type).toBe(payload.agent_type);
    expect(event.tool_use_id).toBe(payload.tool_use_id);
    expect(event.tool).toBe(payload.tool_name);
    expect(event.kind).toBe(HOOK_EVENT_KIND[String(payload.hook_event_name)]);
    expect(event.source).toBe('hook');
    expect(event.ts).toBe(META.ts);
    expect(event.payload).toEqual(payload);
  });
});

describe('real SDK payloads (tests/fixtures/spike/payloads/sdk, spike f/g)', () => {
  const files = jsonFiles(SDK_DIR);

  it('has the required message kinds', () => {
    for (const f of [
      'system-init-f1.json',
      'assistant-main.json',
      'assistant-subagent.json',
      'user-tool-result-subagent.json',
      'result-success.json',
      'can-use-tool-ask-user-question.json',
      'hooks-PreToolUse-Bash.json',
    ]) {
      expect(files).toContain(f);
    }
  });

  it.each(files)('%s normalizes', (file) => {
    const result = normalizeSdkFixture(file);
    const events = ok(result);
    if (events.length === 0) expect(result.ok && result.skipped).toBeTruthy();
    for (const e of events) expect(NormalizedEventSchema.parse(e)).toEqual(e);
  });

  it('maps the subagent stream with agent_id / subagent_type (spike g7)', () => {
    const events = ok(normalizeSdkFixture('assistant-subagent.json'));
    expect(
      events.every((e) => e.agent_id === 'a7ef54b8dcf846b4e' && e.agent_type === 'spike-filho'),
    ).toBe(true);
    const usage = events.find((e) => e.kind === 'usage');
    expect(usage?.usage).toMatchObject({ input_tokens: 2, output_tokens: 4 });
    expect(usage?.message_id).toMatch(/^msg_/);
  });

  it('maps tool_use and its hook to the same dedup key (REC-07, spike g3/g7)', () => {
    const fromStream = ok(normalizeSdkFixture('assistant-main.json')).find(
      (e) => e.kind === 'tool_start',
    );
    const fromHook = only(
      normalizeHookPayload(readJson(`${SDK_DIR}hooks-g7-PreToolUse-Agent.json`), hookMeta()),
    );
    expect(fromStream?.tool).toBe('Agent');
    expect(fromStream?.target).toBe('spike-filho');
    expect(fromStream && dedupKey(fromStream)).toBe(dedupKey(fromHook));
  });

  it('task_started / task_notification are the agent lifecycle of a hosted subagent', () => {
    const start = only(normalizeSdkFixture('system-task_started.json'));
    expect(start).toMatchObject({
      kind: 'agent_start',
      agent_id: 'a7ef54b8dcf846b4e',
      agent_type: 'spike-filho',
    });
    const end = only(normalizeSdkFixture('system-task_notification.json'));
    expect(end).toMatchObject({
      kind: 'agent_end',
      agent_id: 'a7ef54b8dcf846b4e',
      duration_ms: 5483,
    });
    const hookStart = only(
      normalizeHookPayload(readJson(`${SDK_DIR}hooks-g7-SubagentStart.json`), hookMeta()),
    );
    expect(dedupKey(start)).toBe(dedupKey(hookStart));
  });

  it('result -> stop without usage (cumulative totals stay in payload)', () => {
    const stop = only(normalizeSdkFixture('result-success.json'));
    expect(stop.kind).toBe('stop');
    expect(stop.usage).toBeUndefined();
    expect(stop.payload.total_cost_usd).toBeTypeOf('number');
  });

  it('AskUserQuestion from canUseTool -> question with the first question as target', () => {
    const q = only(normalizeSdkFixture('can-use-tool-ask-user-question.json'));
    expect(q).toMatchObject({
      kind: 'question',
      tool: 'AskUserQuestion',
      target: 'Prefere A ou B?',
    });
  });
});

describe('real transcripts (tests/fixtures/spike/payloads/transcripts)', () => {
  const files = existsSync(TRANSCRIPTS_DIR)
    ? readdirSync(TRANSCRIPTS_DIR).filter((f) => f.endsWith('.jsonl'))
    : [];

  it.each(files)('%s: every line normalizes; assistant lines give usage', (file) => {
    const lines = readFileSync(`${TRANSCRIPTS_DIR}${file}`, 'utf8').trim().split('\n');
    let usageCount = 0;
    for (const line of lines) {
      for (const e of ok(normalizeTranscriptLine(line, META))) {
        expect(e.kind).toBe('usage');
        expect(e.source).toBe('transcript');
        expect(e.message_id).toMatch(/^msg_/);
        usageCount += 1;
      }
    }
    expect(usageCount).toBeGreaterThan(0);
  });

  it('uses parent_agent_id from the subagent meta and the line timestamp', () => {
    const line = readFileSync(`${TRANSCRIPTS_DIR}sub-spike-b.jsonl`, 'utf8')
      .trim()
      .split('\n')
      .find((l) => l.includes('"type":"assistant"'));
    const e = only(
      normalizeTranscriptLine(line, { ...META, parent_agent_id: 'a5759d5ef3dbec82f' }),
    );
    expect(e.agent_id).toBe('acf6f1dfcffb269d2');
    expect(e.parent_agent_id).toBe('a5759d5ef3dbec82f');
    expect(e.ts).not.toBe(META.ts);
  });
});

describe('hook mapping decisions', () => {
  const base = {
    session_id: '2420a440-4efe-4f52-ba7b-770525fb8b92',
    cwd: 'C:\\p',
    transcript_path: 'C:\\t.jsonl',
  };

  it('PreToolUse of AskUserQuestion -> question', () => {
    const e = only(
      normalizeHookPayload(
        {
          ...base,
          hook_event_name: 'PreToolUse',
          tool_name: 'AskUserQuestion',
          tool_use_id: 'toolu_1',
          tool_input: {
            questions: [{ question: 'A ou B?', header: 'h', options: [], multiSelect: false }],
          },
        },
        hookMeta(),
      ),
    );
    expect(e).toMatchObject({ kind: 'question', target: 'A ou B?' });
  });

  it('PreToolUse of Agent -> tool_start with target = subagent_type (payload has no child id)', () => {
    const e = only(
      normalizeHookPayload(
        readJson(`${HOOKS_DIR}PreToolUse.main-agent-spawn-a-background.json`),
        hookMeta(),
      ),
    );
    expect(e).toMatchObject({ kind: 'tool_start', tool: 'Agent', target: 'spike-a' });
    expect(e.spawned_agent_id).toBeUndefined();
  });

  it('PostToolUse of Agent exposes the child id; agent_end comes only from SubagentStop', () => {
    const e = only(
      normalizeHookPayload(
        readJson(`${HOOKS_DIR}PostToolUse.main-agent-async-launched.json`),
        hookMeta(),
      ),
    );
    expect(e.kind).toBe('tool_end');
    expect(e.spawned_agent_id).toMatch(/^a[0-9a-f]{16}$/);
  });

  it('Notification uses notification_type as target', () => {
    const e = only(
      normalizeHookPayload(
        {
          ...base,
          hook_event_name: 'Notification',
          notification_type: 'permission_prompt',
          message: 'x',
        },
        hookMeta(),
      ),
    );
    expect(e).toMatchObject({ kind: 'notification', target: 'permission_prompt' });
  });

  it('keeps an empty agent_type (internal /compact agent)', () => {
    const e = only(
      normalizeHookPayload(
        readJson(`${HOOKS_DIR}SubagentStop.compact-summarizer.json`),
        hookMeta(),
      ),
    );
    expect(e.agent_type).toBe('');
  });

  it('structural values with a bad format are left only in the payload (SR-064)', () => {
    const e = only(
      normalizeHookPayload(
        {
          ...base,
          hook_event_name: 'PreToolUse',
          tool_name: 'Bash',
          tool_use_id: 'bad id',
          agent_id: '../x',
          tool_input: { command: 'ls' },
        },
        hookMeta(),
      ),
    );
    expect(e.tool_use_id).toBeUndefined();
    expect(e.agent_id).toBeUndefined();
    expect(e.payload.tool_use_id).toBe('bad id');
  });

  it('never masks: secrets in the payload stay as they are (redact runs later)', () => {
    const secret = 'AKIAIOSFODNN7EXAMPLE';
    const e = only(
      normalizeHookPayload(
        {
          ...base,
          hook_event_name: 'PreToolUse',
          tool_name: 'Bash',
          tool_input: { command: `echo ${secret}` },
        },
        hookMeta(),
      ),
    );
    expect(e.target).toBe(`echo ${secret}`);
  });
});

describe('typed errors (never throws, never drops silently)', () => {
  const base = { session_id: '2420a440-4efe-4f52-ba7b-770525fb8b92' };

  it.each([
    ['not an object', 'x', 'NOT_AN_OBJECT'],
    ['array', [], 'NOT_AN_OBJECT'],
    ['missing session', { hook_event_name: 'Stop' }, 'MISSING_SESSION_ID'],
    ['bad session', { session_id: 'a b', hook_event_name: 'Stop' }, 'MISSING_SESSION_ID'],
    ['missing event name', { ...base }, 'UNSUPPORTED_HOOK_EVENT'],
    ['unknown event', { ...base, hook_event_name: 'PostToolBatch' }, 'UNSUPPORTED_HOOK_EVENT'],
    [
      'prototype key as event',
      { ...base, hook_event_name: 'Constructor' },
      'UNSUPPORTED_HOOK_EVENT',
    ],
    ['non JSON value', { ...base, hook_event_name: 'Stop', f: () => 1 }, 'PAYLOAD_NOT_JSON'],
    ['class instance', { ...base, hook_event_name: 'Stop', d: new Date(0) }, 'PAYLOAD_NOT_JSON'],
  ] as const)('hook: %s -> %s', (_label, payload, code) => {
    expect(normalizeHookPayload(payload, hookMeta())).toMatchObject({ ok: false, code });
  });

  it('rejects bad meta (event_id not v7, bad ts)', () => {
    const p = { ...base, hook_event_name: 'Stop' };
    expect(normalizeHookPayload(p, { ...hookMeta(), event_id: 'x' })).toMatchObject({
      ok: false,
      code: 'INVALID_META',
    });
    expect(normalizeHookPayload(p, { ...hookMeta(), ts: 'agora' })).toMatchObject({
      ok: false,
      code: 'INVALID_META',
    });
    expect(normalizeSdkMessage({ type: 'result' }, { ...META, redact_version: '' })).toMatchObject({
      ok: false,
      code: 'INVALID_META',
    });
  });

  it('rejects payloads nested deeper than the limit', () => {
    let deep: Record<string, unknown> = {};
    const root = { ...base, hook_event_name: 'Stop', deep };
    for (let i = 0; i < MAX_JSON_DEPTH + 2; i += 1) {
      const next: Record<string, unknown> = {};
      deep.n = next;
      deep = next;
    }
    expect(normalizeHookPayload(root, hookMeta())).toMatchObject({
      ok: false,
      code: 'PAYLOAD_TOO_DEEP',
    });
  });

  it('SDK: unknown type -> UNKNOWN_SDK_MESSAGE; known noise -> skipped', () => {
    expect(
      normalizeSdkMessage({ type: 'brand_new', session_id: base.session_id }, META),
    ).toMatchObject({
      ok: false,
      code: 'UNKNOWN_SDK_MESSAGE',
    });
    expect(normalizeSdkMessage({}, META)).toMatchObject({ ok: false, code: 'UNKNOWN_SDK_MESSAGE' });
    expect(normalizeSdkMessage({ type: 'rate_limit_event' }, META)).toEqual({
      ok: true,
      events: [],
      skipped: 'rate_limit_event',
    });
    expect(normalizeSdkMessage({ type: 'assistant', message: {} }, META)).toMatchObject({
      ok: false,
      code: 'MISSING_SESSION_ID',
    });
  });

  it('spool: invalid JSON / envelope are typed errors', () => {
    expect(normalizeSpoolLine('{nope')).toMatchObject({ ok: false, code: 'INVALID_JSON' });
    expect(normalizeSpoolLine('{"schema_version":1}')).toMatchObject({
      ok: false,
      code: 'INVALID_ENVELOPE',
    });
    expect(normalizeTranscriptLine('{nope', META)).toMatchObject({
      ok: false,
      code: 'INVALID_JSON',
    });
    expect(normalizeTranscriptLine('{"x":1}', META)).toMatchObject({
      ok: false,
      code: 'UNKNOWN_TRANSCRIPT_LINE',
    });
  });
});

describe('normalizeSpoolLine', () => {
  it('uses the envelope event_id and spool_ts (event_id never derived from content)', () => {
    const payload = readJson(`${HOOKS_DIR}PreToolUse.main-bash.json`) as Record<string, unknown>;
    const eventId = uuidv7();
    const line = JSON.stringify({
      schema_version: 1,
      event_id: eventId,
      spool_ts: '2026-10-27T20:56:05.542Z',
      source: 'hook',
      redact_version: 'r7',
      project_dir: null,
      payload,
    });
    const e = only(normalizeSpoolLine(line));
    expect(e).toMatchObject({
      event_id: eventId,
      ts: '2026-10-27T20:56:05.542Z',
      redact_version: 'r7',
      kind: 'tool_start',
    });
    // Same content, other origin id -> other event_id (SR-006): two events, no content hashing.
    const other = only(normalizeSpoolLine(line.replace(eventId, uuidv7())));
    expect(other.event_id).not.toBe(e.event_id);
    expect(dedupKey(other)).toBe(dedupKey(e));
  });

  it('removes prototype keys from the payload and does not pollute (SR-042)', () => {
    const line = `{"schema_version":1,"event_id":"${uuidv7()}","spool_ts":"2026-10-27T20:56:05.542Z","source":"hook","redact_version":"r1","project_dir":null,"payload":{"session_id":"2420a440-4efe-4f52-ba7b-770525fb8b92","hook_event_name":"Stop","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"tool_input":{"__proto__":{"x":1},"command":"ls"}}}`;
    const e = only(normalizeSpoolLine(line));
    expect(Object.keys(e.payload).sort()).toEqual(['hook_event_name', 'session_id', 'tool_input']);
    expect(e.payload.tool_input).toEqual({ command: 'ls' });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('normalizes every line of the real spool written by the native observe prototype', () => {
    const file = `${HOOKS_DIR}spool/observe-rust.session-c.jsonl`;
    const lines = readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim() !== '');
    expect(lines.length).toBeGreaterThanOrEqual(10);
    for (const line of lines) {
      expect(AnySpoolLineSchema.safeParse(JSON.parse(line)).success).toBe(true);
      const e = only(normalizeSpoolLine(line));
      expect(e.source).toBe('hook');
    }
  });
});

describe('normalizeSpoolLine: metadata-only lines (v1.1, SR-005/SR-061)', () => {
  const SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';
  const errorLine = (extra: Record<string, unknown>) => ({
    schema_version: 1,
    event_id: uuidv7(),
    spool_ts: '2026-10-27T20:56:05.542Z',
    source: 'hook',
    redact_version: 'r7',
    project_dir: null,
    payload: null,
    payload_error: 'redact_failed',
    stdin_bytes: 4096,
    ...extra,
  });

  it('accepts the exact line the Rust prototype writes for invalid stdin (no meta) and quarantines it', () => {
    // Shape written by tests/fixtures/spike/native-ctl `observe` when stdin is not JSON.
    const line = errorLine({ payload_error: 'invalid_json', stdin_bytes: 12 });
    expect(AnySpoolLineSchema.safeParse(line).success).toBe(true);
    expect(SpoolErrorLineSchema.safeParse(line).success).toBe(true);
    expect(normalizeSpoolLine(JSON.stringify(line))).toEqual({
      ok: false,
      code: 'SPOOL_PAYLOAD_ERROR',
      detail: 'invalid_json',
    });
  });

  it('turns salvaged metadata into an event whose payload only says the content was omitted', () => {
    const line = errorLine({
      meta: {
        session_id: SESSION,
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        agent_id: 'acf6f1dfcffb269d2',
        agent_type: 'spike-b',
        tool_use_id: 'toolu_013Qnu47KAfHUYemaWETS5TZ',
      },
    });
    const e = only(normalizeSpoolLine(JSON.stringify(line)));
    expect(e).toMatchObject({
      event_id: line.event_id,
      ts: line.spool_ts,
      session_id: SESSION,
      kind: 'tool_start',
      hook_event_name: 'PreToolUse',
      tool: 'Bash',
      agent_id: 'acf6f1dfcffb269d2',
      agent_type: 'spike-b',
      tool_use_id: 'toolu_013Qnu47KAfHUYemaWETS5TZ',
      payload: { payload_omitted: true, payload_error: 'redact_failed', stdin_bytes: 4096 },
    });
    expect(e.target).toBeUndefined();
    // The dedup key still matches the full event of the other origin (same tool_use_id + phase).
    expect(dedupKey(e)).toBe(`tool|${SESSION}|toolu_013Qnu47KAfHUYemaWETS5TZ|PreToolUse`);
  });

  it('rejects error lines that carry content, unknown codes or extra fields', () => {
    const withContent = { ...errorLine({}), payload: { session_id: SESSION } };
    expect(SpoolErrorLineSchema.safeParse(withContent).success).toBe(false);
    expect(normalizeSpoolLine(JSON.stringify(errorLine({ payload_error: 'boom' })))).toMatchObject({
      ok: false,
      code: 'INVALID_ENVELOPE',
    });
    expect(normalizeSpoolLine(JSON.stringify(errorLine({ stdin_text: 'x' })))).toMatchObject({
      ok: false,
      code: 'INVALID_ENVELOPE',
    });
    expect(
      normalizeSpoolLine(
        JSON.stringify(errorLine({ meta: { session_id: SESSION, command: 'x' } })),
      ),
    ).toMatchObject({ ok: false, code: 'INVALID_ENVELOPE' });
  });

  it('quarantines lines whose salvaged meta has no hook event', () => {
    const line = errorLine({ meta: { session_id: SESSION } });
    expect(normalizeSpoolLine(JSON.stringify(line))).toEqual({
      ok: false,
      code: 'SPOOL_PAYLOAD_ERROR',
      detail: 'redact_failed',
    });
  });
});

describe('SDK id factory', () => {
  it('gives each derived event its own injected UUIDv7', () => {
    const gen = createUuidV7Generator({ now: () => 1_793_000_000_000, random: (b) => b.fill(1) });
    const events = ok(
      normalizeSdkMessage(
        {
          type: 'assistant',
          session_id: '2420a440-4efe-4f52-ba7b-770525fb8b92',
          parent_tool_use_id: null,
          message: {
            id: 'msg_1',
            model: 'claude-haiku-5-5',
            content: [
              { type: 'tool_use', id: 'toolu_a', name: 'Read', input: { file_path: 'a.ts' } },
              { type: 'tool_use', id: 'toolu_b', name: 'Grep', input: { pattern: 'x' } },
            ],
            usage: { input_tokens: 1, output_tokens: 2 },
          },
        },
        { ...META, newEventId: gen },
      ),
    );
    expect(events.map((e) => e.kind)).toEqual(['tool_start', 'tool_start', 'usage']);
    expect(events.map((e) => e.target)).toEqual(['a.ts', 'x', undefined]);
    expect(new Set(events.map((e) => e.event_id)).size).toBe(3);
    expect(events.every((e) => isUuidV7(e.event_id))).toBe(true);
    expect(events[2]?.usage).toEqual({
      input_tokens: 1,
      output_tokens: 2,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      model: 'claude-haiku-5-5',
    });
  });
});

describe('helpers', () => {
  it('truncateTarget keeps surrogate pairs whole', () => {
    const s = 'a'.repeat(TARGET_MAX_LENGTH - 2) + '😀😀';
    const t = truncateTarget(s);
    expect(t.length).toBeLessThanOrEqual(TARGET_MAX_LENGTH);
    expect(t.endsWith('…')).toBe(true);
    expect(/[\uD800-\uDBFF]…$/.test(t)).toBe(false);
    expect(truncateTarget('curto')).toBe('curto');
  });

  it('extractTarget covers the common tools', () => {
    expect(extractTarget('Bash', { command: 'ls' })).toBe('ls');
    expect(extractTarget('PowerShell', { command: 'Get-ChildItem' })).toBe('Get-ChildItem');
    expect(extractTarget('Write', { file_path: 'a.ts', content: 'x' })).toBe('a.ts');
    expect(extractTarget('Grep', { pattern: 'TODO' })).toBe('TODO');
    expect(extractTarget('WebFetch', { url: 'https://x.dev' })).toBe('https://x.dev');
    expect(extractTarget('Agent', { subagent_type: 'backend-api', prompt: 'p' })).toBe(
      'backend-api',
    );
    expect(extractTarget('mcp__x__y', { a: 1 })).toBeUndefined();
    expect(extractTarget(undefined, { command: 'ls' })).toBeUndefined();
    expect(extractTarget('Bash', 'ls')).toBeUndefined();
  });

  it('toSafeJson copies into fresh objects', () => {
    const src = { a: { b: [1, { c: 2 }] }, u: undefined };
    const r = toSafeJson(src);
    expect(r).toEqual({ ok: true, value: { a: { b: [1, { c: 2 }] } } });
    if (r.ok) expect(r.value).not.toBe(src);
    expect(toSafeJson(Number.POSITIVE_INFINITY)).toEqual({ ok: false, code: 'PAYLOAD_NOT_JSON' });
    expect(toSafeJson(Object.create(null) as object)).toEqual({ ok: true, value: {} });
  });
});
