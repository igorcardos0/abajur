import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { uuidv7 } from '@escritorio/contracts';
import { REDACT_VERSION } from '@escritorio/core/redact';

import { loadCheckpoints, saveCheckpoints } from './checkpoint-store.ts';
import { TailCursor, type LineUnit } from './line-tail.ts';
import {
  acceptSubmitted,
  metadataOnlyLine,
  processMetadataOnly,
  processSpoolText,
} from './pipeline.ts';
import { removeDir, sessionId, spoolLine, tempDir, toolPayload } from './test-support.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeDir(d);
});

describe('TailCursor', () => {
  it('splits lines, keeps the partial last line and reports byte offsets', () => {
    const cursor = new TailCursor(0);
    const out: LineUnit[] = [];
    cursor.feed(Buffer.from('ab\ncd\r\nef'), out, 100);
    expect(out.map((u) => [u.text, u.start, u.end])).toEqual([
      ['ab', 0, 3],
      ['cd', 3, 7],
    ]);
    expect(cursor.offset).toBe(7);
    expect(cursor.readPosition).toBe(9);
    cursor.feed(Buffer.from('gh\n'), out, 100);
    expect(out[2]).toMatchObject({ text: 'efgh', start: 7, end: 12 });
  });

  it('stops at maxUnits without consuming the rest', () => {
    const cursor = new TailCursor(0);
    const out: LineUnit[] = [];
    const used = cursor.feed(Buffer.from('a\nb\nc\n'), out, 2);
    expect(out).toHaveLength(2);
    expect(used).toBe(4);
    expect(cursor.readPosition).toBe(4);
  });

  it('turns a line above the cap into head/tail only, across reads, without holding it', () => {
    const cursor = new TailCursor(0, { maxLineBytes: 100, scanBytes: 10 });
    const out: LineUnit[] = [];
    cursor.feed(Buffer.from(`HEAD${'x'.repeat(150)}`), out, 10);
    expect(out).toHaveLength(0);
    expect(cursor.pendingBytes).toBe(154);
    cursor.feed(Buffer.from(`${'y'.repeat(60)}TAIL\nok\n`), out, 10);
    expect(out[0]?.text).toBeNull();
    expect(out[0]?.oversize).toEqual({ head: 'HEADxxxxxx', tail: 'yyyyyyTAIL', bytes: 218 });
    expect(out[0]?.end).toBe(219);
    expect(out[1]).toMatchObject({ text: 'ok', start: 219, end: 222 });
  });
});

describe('spool line pipeline', () => {
  it('normalizes and masks a hook line (redact_version becomes the current one)', () => {
    const out = processSpoolText(spoolLine(toolPayload(sessionId(1), 1)).trimEnd());
    expect(out.kind).toBe('event');
    if (out.kind !== 'event') return;
    expect(out.event.kind).toBe('tool_start');
    expect(out.event.redact_version).toBe(REDACT_VERSION);
  });

  it('drops __proto__/constructor and never pollutes prototypes (SR-042, IG-08)', () => {
    const text =
      `{"schema_version":1,"event_id":"${uuidv7()}","spool_ts":"2026-10-28T10:00:00.000Z","source":"hook",` +
      `"redact_version":"x","project_dir":null,"payload":{"session_id":"${sessionId(2)}","hook_event_name":"Stop",` +
      `"__proto__":{"polluted":1},"constructor":{"prototype":{"x":1}}}}`;
    const out = processSpoolText(text);
    expect(out.kind).toBe('event');
    if (out.kind !== 'event') return;
    expect(Object.hasOwn(out.event.payload, '__proto__')).toBe(false);
    expect(Object.hasOwn(out.event.payload, 'constructor')).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('reports invalid JSON by code and salvages a whole envelope glued after garbage (HK-04)', () => {
    expect(processSpoolText('{"schema_version":1,"event_id":')).toEqual({
      kind: 'invalid',
      code: 'INVALID_JSON',
    });
    const good = spoolLine(toolPayload(sessionId(3), 3)).trimEnd();
    const out = processSpoolText(`{"schema_version":1,"event_id":"019a${good}`);
    expect(out).toMatchObject({ kind: 'event', salvaged: true });
    expect(processSpoolText('   ')).toEqual({ kind: 'skip' });
  });

  it('builds the metadata-only line of an oversized line from the level-1 pairs of its head', () => {
    const id = uuidv7();
    const big = spoolLine(
      {
        agent_id: 'abc123',
        hook_event_name: 'PostToolUse',
        session_id: sessionId(4),
        tool_input: { content: 'z'.repeat(5000) },
        tool_name: 'Write',
        tool_use_id: 'toolu_big',
      },
      { eventId: id },
    ).trimEnd();
    const line = metadataOnlyLine(big.slice(0, 600), 9_000_000, 'too_big');
    expect(line).toMatchObject({
      event_id: id,
      payload: null,
      payload_error: 'too_big',
      stdin_bytes: 9_000_000,
      meta: {
        session_id: sessionId(4),
        hook_event_name: 'PostToolUse',
        agent_id: 'abc123',
      },
    });
    // The ids after the huge value are past the head: absent, as in the Rust hook (never read from the tail).
    expect(line?.meta).not.toHaveProperty('tool_use_id');
    expect(line?.meta).not.toHaveProperty('tool_name');
    // A whole line in the head (quarantined line): every level-1 id is there.
    expect(metadataOnlyLine(big, big.length, 'redact_failed')?.meta).toMatchObject({
      tool_name: 'Write',
      tool_use_id: 'toolu_big',
    });
    const out = processMetadataOnly(big.slice(0, 600), 9_000_000, 'too_big');
    expect(out.kind).toBe('event');
    if (out.kind === 'event') {
      expect(out.event.payload).toEqual({
        payload_omitted: true,
        payload_error: 'too_big',
        stdin_bytes: 9_000_000,
      });
      expect(JSON.stringify(out.event)).not.toContain('zzzz');
    }
    expect(processMetadataOnly('garbage', 10, 'too_big')).toEqual({
      kind: 'invalid',
      code: 'ENVELOPE_NOT_SALVAGED',
    });
  });

  it('SEC-043: a nested key that ends in "agent_id" never becomes the agent_id of a salvaged line', () => {
    const forged = 'a0123456789abcdef';
    const payload = {
      hook_event_name: 'PostToolUse',
      session_id: sessionId(5),
      tool_input: {
        'x"agent_id': forged,
        inner: { agent_id: forged, tool_use_id: 'toolu_forjado' },
      },
      tool_response: `fim "agent_id":"${forged}" ${'y'.repeat(2000)}`,
    };
    const big = spoolLine(payload).trimEnd();
    for (const head of [big.slice(0, 400), big]) {
      const line = metadataOnlyLine(head, 9_000_000, 'too_big');
      expect(line?.meta).toMatchObject({
        session_id: sessionId(5),
        hook_event_name: 'PostToolUse',
      });
      expect(line?.meta).not.toHaveProperty('agent_id');
      expect(line?.meta).not.toHaveProperty('tool_use_id');
      expect(JSON.stringify(line)).not.toContain(forged);
    }
    // A real level-1 agent_id is kept.
    const real = spoolLine({ agent_id: 'abc123', ...payload }).trimEnd();
    expect(metadataOnlyLine(real.slice(0, 400), 9_000_000, 'too_big')?.meta).toMatchObject({
      agent_id: 'abc123',
    });
    // A level-1 key whose value is not a string is not an id.
    const odd = spoolLine({ ...payload, agent_id: { agent_id: forged } }).trimEnd();
    expect(metadataOnlyLine(odd, odd.length, 'redact_failed')?.meta).not.toHaveProperty('agent_id');
  });
});

describe('submitted events', () => {
  const base = {
    event_id: uuidv7(),
    schema_version: 1,
    session_id: sessionId(5),
    project_dir: null,
    ts: '2026-10-28T10:00:00.000Z',
    redact_version: 'control-1',
    payload: {},
  };

  it('accepts each origin only with its own kind/source', () => {
    const usage = {
      ...base,
      source: 'transcript',
      kind: 'usage',
      message_id: 'msg_1',
      usage: {
        input_tokens: 1,
        output_tokens: 2,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
      },
    };
    expect(acceptSubmitted(usage, 'transcript', () => null).ok).toBe(true);
    expect(acceptSubmitted(usage, 'sdk', () => null)).toEqual({
      ok: false,
      code: 'submit_origin_mismatch',
    });
    expect(acceptSubmitted({ ...base, source: 'sdk', kind: 'stop' }, 'sdk', () => null).ok).toBe(
      true,
    );
    expect(
      acceptSubmitted({ ...base, junk: 1, source: 'sdk', kind: 'stop' }, 'sdk', () => null),
    ).toEqual({ ok: false, code: 'submit_invalid_event' });
  });

  it('fills project_dir of app actions from the known session and sets the current redact version', () => {
    const action = {
      ...base,
      source: 'app',
      kind: 'user_action',
      action: 'pause',
      outcome: 'applied',
      confirmation: 'none',
    };
    const out = acceptSubmitted(action, 'app', () => 'C:\\proj\\demo');
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.event.project_dir).toBe('C:\\proj\\demo');
      expect(out.event.redact_version).toBe(REDACT_VERSION);
    }
  });
});

describe('checkpoint store', () => {
  it('round-trips atomically and moves a corrupt file aside', () => {
    const dir = tempDir('ckpt');
    dirs.push(dir);
    const file = path.join(dir, 'checkpoints.json');
    expect(loadCheckpoints(file).status).toBe('missing');
    saveCheckpoints(file, new Map([['2026-10-28/a.jsonl', { offset: 42, birth: 1.5 }]]));
    expect(loadCheckpoints(file)).toEqual({
      status: 'ok',
      positions: new Map([['2026-10-28/a.jsonl', { offset: 42, birth: 1.5 }]]),
    });
    fs.writeFileSync(file, '{"version":1,"files":{"a":{"o":-1');
    expect(loadCheckpoints(file).status).toBe('corrupt');
    expect(fs.existsSync(`${file}.corrupt`)).toBe(true);
    fs.writeFileSync(file, '{"version":1,"files":{"__proto__":{"o":1,"b":0}}}');
    expect(loadCheckpoints(file).positions.size).toBe(0);
  });
});
