// QA-230 (RF-19): the "needs you" tracker of the hosted sessions, with a fake writer. ON with the first pending request
// of a session, OFF with the last one (answered, denied, expired, aborted, session closed, end of the hosted session);
// writes serialized per session and coalesced, written again once the session's row exists, retried when they fail.
import { describe, expect, it } from 'vitest';

import { problem, type Result } from '@escritorio/contracts';

import type { ManagerEvent } from '../../session-host/manager.ts';
import { until } from '../ingest/test-support.ts';
import { createNeedsAttention } from './needs-attention.ts';

const SESSION = '314c7ee5-f671-4ff8-a384-eaeca39559e0';
const OTHER = '9a4d2c10-5b7e-4f3a-8c21-6d0e9f1a2b3c';
const HOSTED = 'host-1';
const R1 = '11111111-1111-4111-8111-111111111111';
const R2 = '22222222-2222-4222-8222-222222222222';

type Applied = Result<{ readonly applied: boolean }>;

interface Write {
  readonly sessionId: string;
  readonly value: boolean;
  readonly resolve: (result: Applied) => void;
}

/** A writer whose calls the test answers one by one (or at once with `auto`). */
function writer(auto?: (sessionId: string, value: boolean) => Applied) {
  const writes: Write[] = [];
  const changed: string[] = [];
  const codes: string[] = [];
  const attention = createNeedsAttention({
    write: (sessionId, value) =>
      new Promise<Applied>((resolve) => {
        if (auto !== undefined) resolve(auto(sessionId, value));
        else writes.push({ sessionId, value, resolve });
      }),
    changed: (sessionId) => changed.push(sessionId),
    warn: (code) => codes.push(code),
    retryMs: 10,
  });
  return { attention, writes, changed, codes };
}

const APPLIED: Applied = { ok: true, data: { applied: true } };
const NO_ROW: Applied = { ok: true, data: { applied: false } };

function interaction(requestId: string, sessionId = SESSION, hosted = HOSTED): ManagerEvent {
  return {
    hostedSessionId: hosted,
    message: {
      v: 1,
      type: 'interaction',
      interaction: { requestId, sessionId },
    } as unknown as ManagerEvent['message'],
  };
}

function resolved(
  requestId: string,
  outcome: 'answered' | 'denied' | 'expired' | 'aborted' | 'session_closed' = 'answered',
): ManagerEvent {
  return {
    hostedSessionId: HOSTED,
    message: {
      v: 1,
      type: 'interaction_resolved',
      resolved: { requestId, sessionId: SESSION, outcome },
    },
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('needs attention of hosted sessions (QA-230)', () => {
  it('ON with the first pending request, OFF with the last answer; every write that lands is announced', async () => {
    const seen: boolean[] = [];
    const changed: string[] = [];
    const attention = createNeedsAttention({
      write: (_s, value) => {
        seen.push(value);
        return Promise.resolve(APPLIED);
      },
      changed: (sessionId) => changed.push(sessionId),
      warn: () => undefined,
    });
    attention.onHostEvent(interaction(R1));
    attention.onHostEvent(interaction(R2));
    await attention.flush();
    // A second pending request of the same session writes nothing new.
    expect(seen).toEqual([true]);
    expect(attention.pending(SESSION)).toBe(2);
    attention.onHostEvent(resolved(R1, 'answered'));
    await attention.flush();
    expect(seen).toEqual([true]);
    attention.onHostEvent(resolved(R2, 'denied'));
    await attention.flush();
    expect(seen).toEqual([true, false]);
    expect(attention.pending(SESSION)).toBe(0);
    expect(changed).toEqual([SESSION, SESSION]);
    // An answer to a request it never saw changes nothing.
    attention.onHostEvent(resolved(R1, 'expired'));
    await attention.flush();
    expect(seen).toEqual([true, false]);
  });

  it('serialized and coalesced per session: only the latest wanted value is written after the one in flight', async () => {
    const { attention, writes } = writer();
    attention.onHostEvent(interaction(R1));
    expect(writes.map((w) => w.value)).toEqual([true]);
    // Answered and asked again while the first write is in flight: still ON, nothing more to write.
    attention.onHostEvent(resolved(R1));
    attention.onHostEvent(interaction(R2));
    expect(writes).toHaveLength(1);
    writes[0]?.resolve(APPLIED);
    await settle();
    expect(writes).toHaveLength(1);
    // Answered while nothing is in flight: one OFF.
    attention.onHostEvent(resolved(R2));
    expect(writes.map((w) => w.value)).toEqual([true, false]);
    writes[1]?.resolve(APPLIED);
    await attention.flush();
  });

  it('a session without its row yet is written once the ingestor reports it', async () => {
    let rows = false;
    const { attention, changed } = writer(() => (rows ? APPLIED : NO_ROW));
    attention.onHostEvent(interaction(R1));
    await attention.flush();
    expect(changed).toEqual([]);
    // Another session in the batch changes nothing; this session's first event lands now.
    attention.onSessionsIngested([OTHER]);
    await attention.flush();
    expect(changed).toEqual([]);
    rows = true;
    attention.onSessionsIngested([SESSION]);
    await attention.flush();
    expect(changed).toEqual([SESSION]);
  });

  it('a failed write is retried; answered before the row exists nothing is written', async () => {
    let fail = true;
    const { attention, changed, codes } = writer(() =>
      fail ? { ok: false, error: problem('HOST_UNAVAILABLE') } : APPLIED,
    );
    attention.onHostEvent(interaction(R1));
    await attention.flush();
    expect(codes).toContain('needs_attention_write_failed');
    fail = false;
    await until(() => changed.length === 1, 5_000, 5);

    const late = writer(() => NO_ROW);
    late.attention.onHostEvent(interaction(R2));
    await late.attention.flush();
    late.attention.onHostEvent(resolved(R2, 'aborted'));
    await late.attention.flush();
    late.attention.onSessionsIngested([SESSION]);
    await late.attention.flush();
    expect(late.changed).toEqual([]);
    attention.dispose();
  });

  it('the end of the hosted session (status ended/stopped, exit, fatal) turns it OFF', async () => {
    for (const end of [
      { v: 1, type: 'status', state: 'ended' },
      { v: 1, type: 'status', state: 'stopped' },
      { v: 1, type: 'exited', code: 0 },
      { v: 1, type: 'fatal', error: problem('HOST_UNAVAILABLE') },
    ]) {
      const seen: boolean[] = [];
      const attention = createNeedsAttention({
        write: (_s, value) => {
          seen.push(value);
          return Promise.resolve(APPLIED);
        },
        changed: () => undefined,
        warn: () => undefined,
      });
      attention.onHostEvent(interaction(R1));
      attention.onHostEvent(interaction(R2, OTHER, 'host-2'));
      await attention.flush();
      attention.onHostEvent({
        hostedSessionId: HOSTED,
        message: end as unknown as ManagerEvent['message'],
      });
      await attention.flush();
      expect(seen).toEqual([true, true, false]);
      expect(attention.pending(SESSION)).toBe(0);
      expect(attention.pending(OTHER)).toBe(1);
    }
  });
});
