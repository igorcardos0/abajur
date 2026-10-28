import {
  isUuidV7,
  NormalizedEventSchema,
  uuidv7,
  type NormalizedEvent,
} from '@escritorio/contracts';
import { REDACT_VERSION } from '@escritorio/core/redact';
import { describe, expect, it } from 'vitest';

import { createRecordingLogger, KEY_CANARY } from '../test-support.ts';
import { createEventPipeline } from './event-pipeline.ts';
import {
  assistantToolUse,
  FAKE_CWD,
  FAKE_SESSION_ID,
  initMessage,
  resultMessage,
} from './test-fakes.ts';

function setup(limits: { dedupLimit?: number; hierarchyLimit?: number } = {}) {
  const events: NormalizedEvent[] = [];
  const { logger, entries } = createRecordingLogger();
  const pipeline = createEventPipeline({
    now: () => Date.parse('2026-10-28T12:00:00.000Z'),
    uuid: uuidv7,
    projectDir: FAKE_CWD,
    emit: (e) => events.push(e),
    log: logger,
    ...limits,
  });
  return { pipeline, events, logs: entries };
}

function taskStarted(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'system',
    subtype: 'task_started',
    session_id: FAKE_SESSION_ID,
    task_id: 'a7ef54b8dcf846b4e',
    task_type: 'local_agent',
    subagent_type: 'spike-filho',
    tool_use_id: 'toolu_015EoHsEtiAg1Roxi1axZPb7',
    uuid: 'd1c3a5dd-8a45-4724-aa20-cc9ed9d05032',
    ...overrides,
  };
}

describe('event pipeline', () => {
  it('normalizes, masks and validates: source sdk, UUIDv7 ids, usage tokens', () => {
    const { pipeline, events } = setup();
    pipeline.process(initMessage());
    pipeline.process(assistantToolUse({ name: 'Bash', input: { command: 'echo ok' } }));
    pipeline.process(resultMessage());
    expect(events.map((e) => e.kind)).toEqual(['session_start', 'tool_start', 'usage', 'stop']);
    for (const e of events) {
      expect(NormalizedEventSchema.safeParse(e).success).toBe(true);
      expect(e.source).toBe('sdk');
      expect(isUuidV7(e.event_id)).toBe(true);
      expect(e.session_id).toBe(FAKE_SESSION_ID);
      expect(e.project_dir).toBe(FAKE_CWD);
      expect(e.redact_version).toBe(REDACT_VERSION);
    }
    expect(events.find((e) => e.kind === 'usage')?.usage).toEqual({
      input_tokens: 2,
      output_tokens: 16,
      cache_creation_input_tokens: 5282,
      cache_read_input_tokens: 0,
      model: 'claude-haiku-5-5',
    });
  });

  it('masks secrets in target and payload', () => {
    const { pipeline, events } = setup();
    pipeline.process(
      assistantToolUse({
        name: 'Bash',
        input: { command: `export K=${KEY_CANARY}` },
        text: `a chave é ${KEY_CANARY}`,
      }),
    );
    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toContain(KEY_CANARY);
  });

  it('deduplicates repeated usage frames, tool_use and system/init', () => {
    const { pipeline, events } = setup();
    pipeline.process(initMessage());
    pipeline.process(initMessage({ uuid: 'e1c3a5dd-8a45-4724-aa20-cc9ed9d05032' })); // next turn
    const frame = assistantToolUse({ name: 'Bash' });
    pipeline.process(frame);
    pipeline.process(frame); // same message id, same tool_use
    pipeline.process(assistantToolUse({ text: 'only text, same message id' }));
    expect(events.map((e) => e.kind)).toEqual(['session_start', 'tool_start', 'usage']);
  });

  it('keeps unique events (event|<id> keys) out of the bounded set and evicts FIFO', () => {
    const { pipeline, events } = setup({ dedupLimit: 2 });
    pipeline.process(resultMessage());
    pipeline.process(resultMessage());
    expect(events).toHaveLength(2); // `stop` has no cross-source identity
    expect(pipeline.dedupSize).toBe(0);
    pipeline.process(assistantToolUse({ messageId: 'msg_1' }));
    pipeline.process(assistantToolUse({ messageId: 'msg_2' }));
    pipeline.process(assistantToolUse({ messageId: 'msg_3' }));
    expect(pipeline.dedupSize).toBe(2);
    pipeline.process(assistantToolUse({ messageId: 'msg_1' })); // evicted: emitted again
    expect(events.filter((e) => e.kind === 'usage').map((e) => e.message_id)).toEqual([
      'msg_1',
      'msg_2',
      'msg_3',
      'msg_1',
    ]);
  });

  it('links agent_start to the agent that launched it (parent_agent_id)', () => {
    const { pipeline, events } = setup();
    // Subagent "parent1" calls the Agent tool; the new agent's task_started has no parent_task_id.
    pipeline.process(
      assistantToolUse({
        name: 'Agent',
        toolUseId: 'toolu_015EoHsEtiAg1Roxi1axZPb7',
        input: { subagent_type: 'spike-filho', prompt: 'diga oi' },
        agentId: 'parent1',
        parentToolUseId: 'toolu_0PARENT',
        messageId: 'msg_sub',
      }),
    );
    pipeline.process(taskStarted());
    const start = events.find((e) => e.kind === 'agent_start');
    expect(start?.agent_id).toBe('a7ef54b8dcf846b4e');
    expect(start?.parent_agent_id).toBe('parent1');
  });

  it('an agent launched from the main thread has no parent; the SDK parent wins when present', () => {
    const { pipeline, events } = setup();
    pipeline.process(
      assistantToolUse({ name: 'Agent', toolUseId: 'toolu_main', input: { subagent_type: 'x' } }),
    );
    pipeline.process(taskStarted({ tool_use_id: 'toolu_main', task_id: 'a1111111111111111' }));
    pipeline.process(
      taskStarted({
        tool_use_id: 'toolu_other',
        task_id: 'a2222222222222222',
        parent_task_id: 'a1111111111111111',
      }),
    );
    const starts = events.filter((e) => e.kind === 'agent_start');
    expect(starts[0]?.parent_agent_id).toBeUndefined();
    expect(starts[1]?.parent_agent_id).toBe('a1111111111111111');
  });

  it('drops invalid messages with a log that has a code and no content', () => {
    const { pipeline, events, logs } = setup();
    expect(pipeline.process({ no: 'type', secret: KEY_CANARY })).toBe(0);
    expect(pipeline.process({ type: 'assistant', message: {} })).toBe(0); // no session_id
    expect(pipeline.process('texto solto')).toBe(0);
    expect(events).toHaveLength(0);
    expect(logs.map((l) => [l.event, l.fields.code])).toEqual([
      ['event_invalid', 'UNKNOWN_SDK_MESSAGE'],
      ['event_invalid', 'MISSING_SESSION_ID'],
      ['event_invalid', 'NOT_AN_OBJECT'],
    ]);
    expect(JSON.stringify(logs)).not.toContain(KEY_CANARY);
  });

  it('skips known frames without an event or a warning', () => {
    const { pipeline, events, logs } = setup();
    pipeline.process({ type: 'rate_limit_event', session_id: FAKE_SESSION_ID });
    pipeline.process({ type: 'command_lifecycle', session_id: FAKE_SESSION_ID, state: 'queued' });
    expect(events).toHaveLength(0);
    expect(logs).toHaveLength(0);
  });

  it('turns a canUseTool request into permission_request / question events', () => {
    const { pipeline, events } = setup();
    pipeline.processPermissionRequest({
      session_id: FAKE_SESSION_ID,
      toolName: 'Write',
      input: { file_path: 'C:\\x\\a.txt', content: KEY_CANARY },
      toolUseID: 'toolu_01W',
      requestId: '5b3c8e1a-6c0e-4f6b-9a67-0d1e2f3a4b5c',
      agentID: null,
    });
    pipeline.processPermissionRequest({
      session_id: FAKE_SESSION_ID,
      toolName: 'AskUserQuestion',
      input: { questions: [] },
      toolUseID: 'toolu_01Q',
      requestId: '5b3c8e1a-6c0e-4f6b-9a67-0d1e2f3a4b5d',
      agentID: null,
    });
    expect(events.map((e) => [e.kind, e.tool, e.tool_use_id])).toEqual([
      ['permission_request', 'Write', 'toolu_01W'],
      ['question', 'AskUserQuestion', 'toolu_01Q'],
    ]);
    expect(JSON.stringify(events)).not.toContain(KEY_CANARY);
  });

  it('never throws, even when emit does', () => {
    const { logger, entries } = createRecordingLogger();
    const pipeline = createEventPipeline({
      now: () => 0,
      uuid: uuidv7,
      projectDir: FAKE_CWD,
      emit: () => {
        throw new Error('port closed');
      },
      log: logger,
    });
    expect(() => pipeline.process(resultMessage())).not.toThrow();
    expect(entries.map((e) => e.event)).toContain('event_emit_failed');
  });
});

describe('processSessionEnd (O2-BE-03e.2, P-7)', () => {
  it('emits one valid, masked session_end of the main thread with only the reason', () => {
    const { pipeline, events, logs } = setup();
    expect(pipeline.processSessionEnd({ session_id: FAKE_SESSION_ID, reason: 'stopped' })).toBe(1);
    expect(events).toHaveLength(1);
    const end = events[0];
    expect(NormalizedEventSchema.safeParse(end).success).toBe(true);
    expect(end).toEqual({
      event_id: end?.event_id,
      schema_version: 1,
      source: 'sdk',
      session_id: FAKE_SESSION_ID,
      project_dir: FAKE_CWD,
      kind: 'session_end',
      ts: '2026-10-28T12:00:00.000Z',
      // Went through redactNormalizedEvent: the version of the redact that ran is stamped.
      redact_version: REDACT_VERSION,
      payload: { reason: 'stopped' },
    });
    expect(isUuidV7(end?.event_id ?? '')).toBe(true);
    expect(logs).toHaveLength(0);
  });

  it('each call is its own event (one per session is the caller job); never deduplicated away', () => {
    const { pipeline, events } = setup();
    pipeline.processSessionEnd({ session_id: FAKE_SESSION_ID, reason: 'forced' });
    pipeline.processSessionEnd({ session_id: FAKE_SESSION_ID, reason: 'ended' });
    expect(events.map((e) => e.payload.reason)).toEqual(['forced', 'ended']);
    expect(new Set(events.map((e) => e.event_id)).size).toBe(2);
    expect(pipeline.dedupSize).toBe(0);
  });

  it('bad input never throws: a log with a code and no content, nothing emitted', () => {
    const { pipeline, events, logs } = setup();
    const bad: unknown[] = [
      { session_id: `x ${KEY_CANARY}`, reason: 'stopped' },
      { session_id: FAKE_SESSION_ID, reason: KEY_CANARY },
      null,
      undefined,
      42,
    ];
    for (const info of bad) {
      expect(() => pipeline.processSessionEnd(info as never)).not.toThrow();
      expect(pipeline.processSessionEnd(info as never)).toBe(0);
    }
    expect(events).toHaveLength(0);
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.every((l) => l.event === 'event_invalid' && l.fields.kind === 'session_end')).toBe(
      true,
    );
    expect(JSON.stringify(logs)).not.toContain(KEY_CANARY);
  });

  it('an emit that throws is logged, not thrown', () => {
    const { logger, entries } = createRecordingLogger();
    const pipeline = createEventPipeline({
      now: () => 0,
      uuid: uuidv7,
      projectDir: FAKE_CWD,
      emit: () => {
        throw new Error('port closed');
      },
      log: logger,
    });
    expect(pipeline.processSessionEnd({ session_id: FAKE_SESSION_ID, reason: 'ended' })).toBe(0);
    expect(entries.map((e) => e.event)).toContain('event_emit_failed');
  });
});
