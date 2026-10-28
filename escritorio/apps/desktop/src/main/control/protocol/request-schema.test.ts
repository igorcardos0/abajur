import { describe, expect, it } from 'vitest';

import { parseControlRequest } from './request-schema.ts';

const valid = {
  v: 1,
  hook_event_name: 'PreToolUse',
  session_id: '2420a440-4efe-4f52-ba7b-770525fb8b92',
  agent_id: 'acf6f1dfcffb269d2',
  agent_type: 'spike-b',
  tool_name: 'Bash',
  tool_use_id: 'toolu_013Qnu47KAfHUYemaWETS5TZ',
  truncated: false,
  stdin_bytes: 712,
};

const enc = (v: unknown): Buffer =>
  Buffer.from(typeof v === 'string' ? v : JSON.stringify(v), 'utf8');
const parse = (v: unknown) => parseControlRequest(enc(v));

describe('parseControlRequest: valid', () => {
  it('accepts the exact bytes the client sends', () => {
    const wire =
      '{"v":1,"hook_event_name":"PreToolUse","session_id":"2420a440-4efe-4f52-ba7b-770525fb8b92","agent_id":"acf6f1dfcffb269d2","agent_type":"spike-b","tool_name":"Bash","tool_use_id":"toolu_013Q","truncated":false,"stdin_bytes":321}';
    expect(parse(wire)).toEqual({ ...valid, tool_use_id: 'toolu_013Q', stdin_bytes: 321 });
  });

  it('accepts the main agent and fields the client could not read (null)', () => {
    const r = parse({
      ...valid,
      agent_id: null,
      agent_type: null,
      tool_name: null,
      tool_use_id: null,
    });
    expect(r).toMatchObject({
      agent_id: null,
      agent_type: null,
      tool_name: null,
      tool_use_id: null,
    });
  });

  it('returns a fresh object with only the contract keys', () => {
    const r = parse(valid);
    expect(r).not.toBeNull();
    expect(Object.keys(r ?? {})).toEqual(Object.keys(valid));
  });

  it('accepts the limits', () => {
    expect(parse({ ...valid, session_id: 'a'.repeat(128) })).not.toBeNull();
    expect(parse({ ...valid, session_id: 'a1234567' })).not.toBeNull();
    expect(parse({ ...valid, agent_id: 'a'.repeat(64) })).not.toBeNull();
    expect(parse({ ...valid, agent_type: '' })).not.toBeNull();
    expect(parse({ ...valid, agent_type: 'é'.repeat(256) })).not.toBeNull();
    expect(parse({ ...valid, tool_name: 'mcp__srv__tool.x:y-z' })).not.toBeNull();
    expect(parse({ ...valid, tool_name: 'T'.repeat(256) })).not.toBeNull();
    expect(parse({ ...valid, tool_use_id: 'a'.repeat(128) })).not.toBeNull();
    expect(parse({ ...valid, truncated: true, stdin_bytes: 0 })).not.toBeNull();
    expect(parse({ ...valid, stdin_bytes: Number.MAX_SAFE_INTEGER })).not.toBeNull();
  });
});

describe('parseControlRequest: invalid', () => {
  const cases: [string, unknown][] = [
    ['unknown key', { ...valid, tool_input: { command: 'x' } }],
    ['permissionDecision key', { ...valid, permissionDecision: 'allow' }],
    ['__proto__ key', '{"__proto__":{"x":1},' + JSON.stringify(valid).slice(1)],
    ['missing key', { ...valid, truncated: undefined }],
    ['v 2', { ...valid, v: 2 }],
    ['v string', { ...valid, v: '1' }],
    ['PostToolUse', { ...valid, hook_event_name: 'PostToolUse' }],
    ['session null', { ...valid, session_id: null }],
    ['session short', { ...valid, session_id: 'a123456' }],
    ['session long', { ...valid, session_id: 'a'.repeat(129) }],
    ['session path', { ...valid, session_id: '..\\..\\etc-passwd' }],
    ['session leading dash', { ...valid, session_id: '-abcdefgh' }],
    ['session trailing newline', { ...valid, session_id: 'abcdefgh\n' }],
    ['agent_id long', { ...valid, agent_id: 'a'.repeat(65) }],
    ['agent_id empty', { ...valid, agent_id: '' }],
    ['agent_id number', { ...valid, agent_id: 7 }],
    ['agent_type 257 units', { ...valid, agent_type: 'é'.repeat(257) }],
    ['agent_type astral 258 units', { ...valid, agent_type: '\u{1F600}'.repeat(129) }],
    ['tool_name space', { ...valid, tool_name: 'Bash; rm -rf' }],
    ['tool_name long', { ...valid, tool_name: 'T'.repeat(257) }],
    ['tool_use_id dot', { ...valid, tool_use_id: 'toolu.1' }],
    ['truncated string', { ...valid, truncated: 'false' }],
    ['stdin_bytes negative', { ...valid, stdin_bytes: -1 }],
    ['stdin_bytes float', { ...valid, stdin_bytes: 1.5 }],
    ['stdin_bytes unsafe', { ...valid, stdin_bytes: 2 ** 53 }],
    ['array', [valid]],
    ['null', 'null'],
    ['string', '"PreToolUse"'],
    ['broken JSON', JSON.stringify(valid).slice(0, -1)],
    ['empty', ''],
    ['BOM', '﻿' + JSON.stringify(valid)],
  ];
  it.each(cases)('%s → null', (_name, v) => {
    expect(parse(v)).toBeNull();
  });

  it('invalid UTF-8 → null', () => {
    const b = enc(valid);
    const bad = Buffer.concat([b.subarray(0, 20), Buffer.from([0xff, 0xfe]), b.subarray(20)]);
    expect(parseControlRequest(bad)).toBeNull();
  });
});
