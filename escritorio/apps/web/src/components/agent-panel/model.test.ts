import { MessageStatusSchema, type NormalizedEvent } from '@escritorio/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { t } from '@/lib/i18n';

import { messageStatusText } from './message-status';

import { formatCountdown, formatExpiry } from './countdown';
import {
  EMPTY_CONTROL,
  MESSAGE_LIMIT,
  addMessage,
  applyMessageStatus,
  applyRemoteControl,
  controlKey,
  readControl,
  resetControlStore,
  retryAfterMs,
  updateControl,
} from './control-store';
import { controlGate } from './control-gate';
import { mergeMessages, canResend } from './messages-list';
import {
  agentEnded,
  buildTimeline,
  errorSummaryOf,
  eventsOfAgent,
  taskOf,
  touchedFiles,
  trailRows,
} from './model';

function ev(
  partial: Partial<NormalizedEvent> & Pick<NormalizedEvent, 'kind' | 'ts'>,
): NormalizedEvent {
  return {
    event_id: `${partial.ts}-${partial.kind}-${partial.tool_use_id ?? ''}`,
    schema_version: 1,
    source: 'hook',
    session_id: 'sessao-teste-1',
    project_dir: 'C:\\Users\\voce\\loja',
    redact_version: '0',
    payload: {},
    ...partial,
  } as NormalizedEvent;
}

describe('eventsOfAgent', () => {
  it('splits the main thread from each agent', () => {
    const events = [
      ev({ kind: 'prompt', ts: '2026-10-20T10:00:00.000Z' }),
      ev({ kind: 'tool_start', ts: '2026-10-20T10:00:01.000Z', agent_id: 'a1', tool: 'Read' }),
    ];
    expect(eventsOfAgent(events, null)).toHaveLength(1);
    expect(eventsOfAgent(events, 'a1')).toHaveLength(1);
    expect(eventsOfAgent(events, 'x')).toHaveLength(0);
  });
});

describe('buildTimeline', () => {
  it('joins a tool start with its end or its error and keeps the app phrase out of the content', () => {
    const rows = buildTimeline([
      ev({
        kind: 'tool_start',
        ts: '2026-10-20T10:00:00.000Z',
        tool: 'Read',
        tool_use_id: 't1',
        target: 'C:\\Users\\voce\\loja\\src\\a.ts',
      }),
      ev({
        kind: 'tool_end',
        ts: '2026-10-20T10:00:01.000Z',
        tool: 'Read',
        tool_use_id: 't1',
        duration_ms: 120,
      }),
      ev({
        kind: 'tool_start',
        ts: '2026-10-20T10:00:02.000Z',
        tool: 'Bash',
        tool_use_id: 't2',
        target: 'pnpm test',
      }),
      ev({
        kind: 'tool_error',
        ts: '2026-10-20T10:00:03.000Z',
        tool: 'Bash',
        tool_use_id: 't2',
        payload: { error: 'x' },
      }),
      ev({ kind: 'tool_start', ts: '2026-10-20T10:00:04.000Z', tool: 'Edit', tool_use_id: 't3' }),
    ]);
    expect(rows.map((r) => [r.result, r.durationMs])).toEqual([
      ['ok', 120],
      ['error', null],
      ['running', null],
    ]);
    expect(rows[0]?.category).toBe('read');
    expect(rows[1]?.category).not.toBe('read');
    for (const row of rows) expect(row.actionText.length).toBeLessThanOrEqual(60);
  });

  it('lists asks and permission requests as their own lines', () => {
    const rows = buildTimeline([
      ev({ kind: 'permission_request', ts: '2026-10-20T10:00:00.000Z', tool: 'Bash' }),
      ev({ kind: 'question', ts: '2026-10-20T10:00:01.000Z', tool: 'AskUserQuestion' }),
    ]);
    expect(rows.map((r) => r.kind)).toEqual(['permission', 'question']);
    expect(rows.map((r) => r.category)).toEqual(['permission', 'ask']);
  });
});

describe('touchedFiles', () => {
  it('groups edited and read, relative to the project, with counts', () => {
    const files = touchedFiles([
      ev({
        kind: 'tool_start',
        ts: '2026-10-20T10:00:00.000Z',
        tool: 'Read',
        target: 'C:\\Users\\voce\\loja\\src\\a.ts',
      }),
      ev({
        kind: 'tool_start',
        ts: '2026-10-20T10:00:01.000Z',
        tool: 'Read',
        target: 'C:/Users/voce/loja/src/a.ts',
      }),
      ev({
        kind: 'tool_start',
        ts: '2026-10-20T10:00:02.000Z',
        tool: 'Edit',
        target: 'C:\\Users\\voce\\loja\\src\\b.ts',
      }),
      ev({
        kind: 'tool_start',
        ts: '2026-10-20T10:00:03.000Z',
        tool: 'Write',
        target: 'D:\\fora\\c.ts',
      }),
      ev({ kind: 'tool_start', ts: '2026-10-20T10:00:04.000Z', tool: 'Bash', target: 'ls' }),
    ]);
    expect(files.read).toEqual([{ path: 'src/a.ts', count: 2 }]);
    expect(files.edited.map((f) => f.path).sort()).toEqual(['D:\\fora\\c.ts', 'src/b.ts']);
  });
});

describe('taskOf', () => {
  const spawn = ev({
    kind: 'tool_start',
    ts: '2026-10-20T10:00:00.000Z',
    agent_id: 'lead',
    tool: 'Agent',
    tool_use_id: 'tu1',
    target: 'frontend-ui',
    payload: { tool_input: { description: 'Montar as telas', prompt: '# Briefing' } },
  });
  const start = ev({ kind: 'agent_start', ts: '2026-10-20T10:00:01.000Z', agent_id: 'sub' });

  it('finds the parent call by the type while the agent still runs', () => {
    expect(taskOf([spawn, start], 'sub', 'frontend-ui')).toEqual({
      description: 'Montar as telas',
      briefing: '# Briefing',
    });
  });

  it('prefers the link written by the parent end event (spawned_agent_id)', () => {
    const other = ev({
      ...spawn,
      tool_use_id: 'tu0',
      payload: { tool_input: { description: 'outra' } },
    });
    const end = ev({
      kind: 'tool_end',
      ts: '2026-10-20T10:00:05.000Z',
      agent_id: 'lead',
      tool: 'Agent',
      tool_use_id: 'tu1',
      spawned_agent_id: 'sub',
    });
    expect(taskOf([other, spawn, start, end], 'sub', 'frontend-ui')?.description).toBe(
      'Montar as telas',
    );
  });

  it('has no task for the main thread or an unknown agent', () => {
    expect(taskOf([spawn, start], null, null)).toBeNull();
    expect(taskOf([spawn, start], 'x', 'lead-qa')).toBeNull();
  });
});

describe('trailRows and agentEnded', () => {
  it('reads the audit trail newest first and spots the end of an agent', () => {
    const events = [
      ev({
        kind: 'user_action',
        ts: '2026-10-20T10:00:00.000Z',
        action: 'pause',
        outcome: 'applied',
        confirmation: 'none',
        source: 'app',
      } as never),
      ev({
        kind: 'user_action',
        ts: '2026-10-20T10:01:00.000Z',
        action: 'resume',
        outcome: 'applied',
        confirmation: 'none',
        source: 'app',
        payload: { automatic: true },
      } as never),
      ev({ kind: 'agent_end', ts: '2026-10-20T10:02:00.000Z', agent_id: 'a1' }),
    ];
    const rows = trailRows(events);
    expect(rows.map((r) => r.action)).toEqual(['resume', 'pause']);
    expect(rows[0]?.automatic).toBe(true);
    expect(agentEnded(events, 'a1')).toEqual({ endedAtMs: Date.parse('2026-10-20T10:02:00.000Z') });
    expect(agentEnded(events, null)).toBeNull();
  });
});

describe('countdowns', () => {
  it('formats the pause counter and the validity', () => {
    expect(formatCountdown(552_000)).toBe('9 min 12 s');
    expect(formatCountdown(58_100)).toBe('59 s');
    expect(formatCountdown(0)).toBe('0 s');
    expect(formatExpiry(29 * 60_000 + 50_000)).toBe('29 min');
    expect(formatExpiry(65 * 60_000)).toBe('1 h 05 min');
    expect(formatExpiry(20_000)).toBe('20 s');
  });
});

describe('control store: 10 messages per minute per agent', () => {
  beforeEach(resetControlStore);

  it('counts the minute window and says how long to wait', () => {
    const key = controlKey('s1', 'a1');
    const base = 1_000_000;
    for (let i = 0; i < MESSAGE_LIMIT; i += 1) {
      addMessage(key, {
        messageId: `m${String(i)}`,
        text: 't',
        sentAtMs: base + i * 1_000,
        status: 'queued',
        updatedAtMs: base,
      });
    }
    let state = EMPTY_CONTROL;
    updateControl(key, (current) => {
      state = current;
      return current;
    });
    expect(retryAfterMs(state, base + 10_000)).toBe(50_000);
    expect(retryAfterMs(state, base + 61_000)).toBe(0);
    expect(retryAfterMs({ ...state, sentAtMs: state.sentAtMs.slice(0, 5) }, base + 10_000)).toBe(0);
  });

  it('applies a status push to the message that owns it', () => {
    const key = controlKey('s1', 'a1');
    addMessage(key, { messageId: 'm1', text: 'oi', sentAtMs: 1, status: 'queued', updatedAtMs: 1 });
    applyMessageStatus({
      messageId: 'm1',
      status: 'delivered',
      updatedAt: '2026-10-20T10:00:00.000Z',
    });
    let seen = EMPTY_CONTROL;
    updateControl(key, (current) => {
      seen = current;
      return current;
    });
    expect(seen.messages[0]?.status).toBe('delivered');
    expect(seen.messages[0]?.text).toBe('oi');
  });
});

describe('messages list rules', () => {
  it('a message still queued for an agent that ended becomes "agent ended" and cannot be resent', () => {
    const rows = mergeMessages(
      [{ messageId: 'm1', text: 'oi', sentAtMs: 5, status: 'queued', updatedAtMs: 5 }],
      [],
      true,
    );
    expect(rows[0]).toMatchObject({ status: 'failed', reason: 'agent_ended' });
    const [row] = rows;
    if (row === undefined) throw new Error('expected a row');
    expect(canResend(row, true)).toBe(false);
  });

  it('only unconfirmed or failed-and-fixable messages can be sent again', () => {
    const base = {
      id: 'm',
      text: 'oi',
      chars: null,
      sentAtMs: 1,
      updatedAtMs: 1,
      reason: undefined,
    } as const;
    expect(canResend({ ...base, status: 'unconfirmed' }, false)).toBe(true);
    expect(canResend({ ...base, status: 'failed', reason: 'block_too_large' }, false)).toBe(true);
    expect(canResend({ ...base, status: 'failed', reason: 'agent_ended' }, false)).toBe(false);
    expect(canResend({ ...base, status: 'delivered' }, false)).toBe(false);
    expect(canResend({ ...base, status: 'unconfirmed', text: null }, false)).toBe(false);
    // Contract v1.2: a withdrawn message can be sent again; one handed to the session cannot (it will be read).
    expect(canResend({ ...base, status: 'cancelled' }, false)).toBe(true);
    expect(canResend({ ...base, status: 'sent' }, false)).toBe(false);
  });

  it('describes every status of the contract, including the v1.2 sent and cancelled', () => {
    const statuses = MessageStatusSchema.options;
    for (const status of statuses) {
      const text = messageStatusText(status, undefined, Date.UTC(2026, 9, 20, 13, 5));
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toMatch(/^painel\./);
    }
    expect(messageStatusText('cancelled', undefined, 0)).toBe(t('painel.message.failed.cancelled'));
    expect(messageStatusText('sent', undefined, 0)).not.toBe(
      messageStatusText('queued', undefined, 0),
    );
  });

  it('remembers messages from the trail with only their size (the trail never stores the text)', () => {
    const trail = trailRows([
      ev({
        kind: 'user_action',
        ts: '2026-10-20T10:00:00.000Z',
        action: 'message',
        outcome: 'queued',
        confirmation: 'none',
        source: 'app',
        payload: { message_ref: 'r1', chars: 42 },
      } as never),
      ev({
        kind: 'user_action',
        ts: '2026-10-20T10:00:01.000Z',
        action: 'message',
        outcome: 'delivered',
        confirmation: 'none',
        source: 'app',
        payload: { message_ref: 'r1', chars: 42 },
      } as never),
    ]);
    const rows = mergeMessages([], trail, false);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ text: null, chars: 42, status: 'delivered' });
  });
});

describe('controlGate', () => {
  const open = {
    mode: 'live',
    origin: 'external',
    sessionStatus: 'active',
    connection: { controlServer: 'up', hooks: 'installed' },
    agentEnded: false,
  } as const;

  it('open, read-only in replay, closed when the agent or the session ended', () => {
    expect(controlGate(open).kind).toBe('open');
    expect(controlGate({ ...open, mode: 'replay' }).kind).toBe('readonly');
    expect(controlGate({ ...open, agentEnded: true }).kind).toBe('closed');
    expect(controlGate({ ...open, sessionStatus: 'ended' }).kind).toBe('closed');
  });

  it('G2 and G3 block external sessions only, each with its reason', () => {
    expect(
      controlGate({ ...open, connection: { controlServer: 'down', hooks: 'installed' } }).kind,
    ).toBe('blocked');
    expect(
      controlGate({ ...open, connection: { controlServer: 'up', hooks: 'broken' } }).kind,
    ).toBe('blocked');
    expect(
      controlGate({
        ...open,
        origin: 'hosted',
        connection: { controlServer: 'down', hooks: 'broken' },
      }).kind,
    ).toBe('open');
    expect(controlGate({ ...open, sessionStatus: 'stopping' }).kind).toBe('blocked');
  });

  it('without contact with the app (global strip G8) everything is blocked with the reason, even for hosted sessions', () => {
    for (const link of ['reconnecting', 'unavailable'] as const) {
      for (const origin of ['external', 'hosted'] as const) {
        const gate = controlGate({ ...open, origin, link });
        expect(gate.kind).toBe('blocked');
        expect(gate.kind === 'blocked' ? gate.reason : '').toBe(
          link === 'reconnecting' ? t('ipc.readonly.reconnecting') : t('ipc.readonly.unavailable'),
        );
      }
    }
    expect(controlGate({ ...open, link: 'connected' }).kind).toBe('open');
    // An agent that ended, and a replay, are what they are whatever the link says.
    expect(controlGate({ ...open, link: 'unavailable', agentEnded: true }).kind).toBe('closed');
    expect(controlGate({ ...open, link: 'unavailable', mode: 'replay' }).kind).toBe('readonly');
  });
});

describe('applyRemoteControl: what the main says about a target', () => {
  const KEY = 'sessao|agente';
  const NOW = Date.UTC(2026, 9, 28, 12, 0, 0);
  const iso = (ms: number) => new Date(ms).toISOString();

  beforeEach(() => {
    resetControlStore();
  });

  it('a pause with a future end becomes the counter, with the bar sized by maxPauseMs', () => {
    applyRemoteControl(
      KEY,
      { state: 'paused', pausedUntil: iso(NOW + 300_000) },
      { nowMs: NOW, maxPauseMs: 570_000 },
    );
    expect(readControl(KEY).pause).toEqual({
      startedAtMs: NOW + 300_000 - 570_000,
      expiresAtMs: NOW + 300_000,
      maxPauseMs: 570_000,
    });
    expect(readControl(KEY).lastMaxPauseMs).toBe(570_000);
  });

  it('a pause that already ended, running, or no date at all, is running: no counter', () => {
    applyRemoteControl(KEY, { state: 'paused', pausedUntil: iso(NOW - 1_000) }, { nowMs: NOW });
    expect(readControl(KEY).pause).toBeNull();
    applyRemoteControl(KEY, { state: 'paused', pausedUntil: null }, { nowMs: NOW });
    expect(readControl(KEY).pause).toBeNull();
    applyRemoteControl(KEY, { state: 'paused', pausedUntil: iso(NOW + 60_000) }, { nowMs: NOW });
    expect(readControl(KEY).pause).not.toBeNull();
    applyRemoteControl(KEY, { state: 'running', pausedUntil: null }, { nowMs: NOW });
    expect(readControl(KEY).pause).toBeNull();
  });

  it('stopped wins: no pause, stopped, not "stopping"', () => {
    updateControl(KEY, (current) => ({ ...current, stopping: true }));
    applyRemoteControl(KEY, { state: 'stopped', pausedUntil: null }, { nowMs: NOW });
    expect(readControl(KEY)).toMatchObject({ stopped: true, stopping: false, pause: null });
  });

  it('an answer asked BEFORE an action of this window does not overwrite it', () => {
    updateControl(KEY, (current) => ({
      ...current,
      touchedAtMs: NOW,
      pause: { startedAtMs: NOW, expiresAtMs: NOW + 570_000, maxPauseMs: 570_000 },
    }));
    // The read started 1 s before the click on "Pausar": it knows nothing of the pause.
    applyRemoteControl(
      KEY,
      { state: 'running', pausedUntil: null },
      { nowMs: NOW + 500, askedAtMs: NOW - 1_000 },
    );
    expect(readControl(KEY).pause).not.toBeNull();
    // A push (no askedAtMs) is the main speaking now: it wins.
    applyRemoteControl(KEY, { state: 'running', pausedUntil: null }, { nowMs: NOW + 600 });
    expect(readControl(KEY).pause).toBeNull();
  });

  it('a withdrawn message of the trail is "cancelled", and a local "sent" stays "sent"', () => {
    const trail = trailRows([
      ev({
        kind: 'user_action',
        ts: '2026-10-20T10:00:00.000Z',
        action: 'message',
        outcome: 'cancelled',
        confirmation: 'none',
        source: 'app',
        payload: { message_ref: 'r9', chars: 10 },
      } as never),
    ]);
    expect(mergeMessages([], trail, false)[0]).toMatchObject({ status: 'cancelled', chars: 10 });
    const local = {
      messageId: 'm1',
      text: 'oi',
      sentAtMs: 1,
      status: 'sent' as const,
      updatedAtMs: 1,
    };
    expect(mergeMessages([local], [], false)[0]).toMatchObject({ status: 'sent' });
  });
});

describe('R29: the reason of a tool error', () => {
  const sdkError = {
    event_id: '01930000-0000-7000-8000-0000000000e1',
    schema_version: 1,
    source: 'sdk',
    session_id: 'sess-r29',
    project_dir: null,
    ts: '2026-10-29T03:00:00.000Z',
    redact_version: '1',
    kind: 'tool_error',
    tool_use_id: 'toolu_01',
    payload: {
      block: {
        type: 'tool_result',
        is_error: true,
        content: [{ type: 'text', text: '\nError: Command failed: pnpm build\nexit 1' }],
      },
    },
  } as unknown as Parameters<typeof errorSummaryOf>[0];

  it('reads the text of the SDK tool_result and summarizes its first line', () => {
    expect(errorSummaryOf(sdkError)).toBe('Error: Command failed: pnpm build');
    expect(errorSummaryOf(null)).toBeNull();
  });
});
