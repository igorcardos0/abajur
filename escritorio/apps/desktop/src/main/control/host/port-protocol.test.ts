import { describe, expect, it } from 'vitest';

import {
  HostCommandSchema,
  isAbsoluteLocalPath,
  parseCommandResult,
  parseHostCommand,
  parseHostInit,
  parseUtilityMessage,
  readCommandId,
} from './port-protocol.ts';

const target = { sessionId: 'sess-0123456789abcdef', agentId: null };
const init = {
  type: 'init',
  v: 1,
  dataDir: 'C:\\Users\\x\\AppData\\Local\\Escritorio',
  pipeName: '\\\\.\\pipe\\escritorio-ctl-S-1-5-21-1-2-3-1001',
  key: new Uint8Array(32),
  options: { restrictAcl: true, userSid: 'S-1-5-21-1-2-3-1001' },
};

describe('port protocol', () => {
  it('accepts a valid init and rejects bad keys, paths, pipe names and extra keys', () => {
    expect(parseHostInit(init)).not.toBeNull();
    expect(parseHostInit({ ...init, key: Buffer.alloc(32) })).not.toBeNull();
    expect(parseHostInit({ ...init, key: new Uint8Array(31) })).toBeNull();
    expect(parseHostInit({ ...init, key: Array.from({ length: 32 }, () => 0) })).toBeNull();
    expect(parseHostInit({ ...init, dataDir: '\\\\server\\share\\x' })).toBeNull();
    expect(parseHostInit({ ...init, dataDir: 'relative\\x' })).toBeNull();
    expect(parseHostInit({ ...init, dataDir: 'C:\\a\\..\\b' })).toBeNull();
    expect(parseHostInit({ ...init, pipeName: '\\\\.\\pipe\\a b' })).toBeNull();
    expect(parseHostInit({ ...init, extra: 1 })).toBeNull();
    expect(parseHostInit({ ...init, options: { maxPauseMs: 10_000_000 } })).toBeNull();
  });

  it('validates every command shape strictly', () => {
    const ok = [
      { type: 'command', id: 1, cmd: 'enqueueMessage', args: { target, text: 'oi' } },
      { type: 'command', id: 2, cmd: 'pause', args: { target, durationMs: 1000 } },
      { type: 'command', id: 3, cmd: 'pause', args: { target } },
      { type: 'command', id: 4, cmd: 'resume', args: { target } },
      { type: 'command', id: 5, cmd: 'stop', args: { target } },
      { type: 'command', id: 8, cmd: 'stopSession', args: { sessionId: target.sessionId } },
      {
        type: 'command',
        id: 6,
        cmd: 'targetEnded',
        args: { target: { ...target, agentId: 'a1' } },
      },
      { type: 'command', id: 7, cmd: 'snapshot', args: {} },
      { type: 'command', id: 0, cmd: 'shutdown', args: {} },
    ];
    for (const c of ok) expect(HostCommandSchema.safeParse(c).success).toBe(true);
    const bad = [
      { type: 'command', id: 1, cmd: 'enqueueMessage', args: { target, text: 'x'.repeat(8_001) } },
      { type: 'command', id: 1, cmd: 'enqueueMessage', args: { target, text: 'x', extra: 1 } },
      { type: 'command', id: 1, cmd: 'pause', args: { target, durationMs: 0 } },
      { type: 'command', id: -1, cmd: 'resume', args: { target } },
      {
        type: 'command',
        id: 1,
        cmd: 'resume',
        args: { target: { sessionId: 'bad id!', agentId: null } },
      },
      { type: 'command', id: 1, cmd: 'approve', args: {} },
      { type: 'command', id: 1, cmd: 'snapshot', args: { x: 1 } },
      { type: 'command', id: 1, cmd: 'stopSession', args: { target } },
      { type: 'command', id: 1, cmd: 'stopSession', args: { sessionId: 'bad id!' } },
      {
        type: 'command',
        id: 1,
        cmd: 'stopSession',
        args: { sessionId: target.sessionId, agentId: 'a1' },
      },
      { id: 1, cmd: 'snapshot', args: {} },
    ];
    for (const c of bad) expect(parseHostCommand(c)).toBeNull();
  });

  it('reads the id of an invalid command when possible, never throws', () => {
    expect(readCommandId({ id: 9, cmd: 'nope' })).toBe(9);
    expect(readCommandId({ id: '9' })).toBeNull();
    expect(readCommandId(null)).toBeNull();
    const hostile = Object.defineProperty({}, 'id', {
      get() {
        throw new Error('boom');
      },
    });
    expect(readCommandId(hostile)).toBeNull();
    expect(parseHostCommand(hostile)).toBeNull();
  });

  it('validates utility messages and command results', () => {
    expect(parseUtilityMessage({ type: 'response', id: 1, ok: true, value: {} })).not.toBeNull();
    expect(
      parseUtilityMessage({ type: 'response', id: 1, ok: false, error: 'persist_failed' }),
    ).not.toBeNull();
    expect(
      parseUtilityMessage({ type: 'response', id: 1, ok: false, error: 'something else' }),
    ).toBeNull();
    expect(parseUtilityMessage({ type: 'status', server: 'up', aclApplied: true })).not.toBeNull();
    expect(parseUtilityMessage({ type: 'status', server: 'up', key: 'x' })).toBeNull();
    expect(
      parseUtilityMessage({ type: 'event', event: { type: 'state_quarantined' } }),
    ).not.toBeNull();
    expect(
      parseUtilityMessage({
        type: 'event',
        event: { type: 'message_delivered', messageId: 'x', target },
      }),
    ).toBeNull();
    expect(parseCommandResult('pause', { endsAt: 5 })).toEqual({ endsAt: 5 });
    expect(parseCommandResult('pause', { endsAt: 5, text: 'leak' })).toBeNull();
    expect(parseCommandResult('resume', { wasPaused: true, released: 2 })).not.toBeNull();
    expect(
      parseUtilityMessage({ type: 'response', id: 1, ok: false, error: 'queue_full' }),
    ).not.toBeNull();
    expect(
      parseCommandResult('stopSession', { alreadyStopped: false, cancelledMessageIds: [] }),
    ).not.toBeNull();
    expect(
      parseCommandResult('stopSession', { alreadyStopped: false, cancelledMessageIds: ['x'] }),
    ).toBeNull();
    const snapshot = {
      targets: [],
      messages: [],
      stoppedSessions: [{ sessionId: target.sessionId, stoppedAt: '2026-10-28T12:00:00.000Z' }],
    };
    expect(parseCommandResult('snapshot', snapshot)).toEqual(snapshot);
    expect(parseCommandResult('snapshot', { targets: [], messages: [] })).toBeNull();
  });

  it('absolute local path check', () => {
    expect(isAbsoluteLocalPath('C:\\x')).toBe(true);
    expect(isAbsoluteLocalPath('C:/x')).toBe(false);
    expect(isAbsoluteLocalPath('\\\\?\\C:\\x')).toBe(false);
    expect(isAbsoluteLocalPath('C:\\x\0')).toBe(false);
  });
});
