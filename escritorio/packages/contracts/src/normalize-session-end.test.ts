// `normalizeSdkSessionEnd` (O2-BE-03e.2, P-7): the `session_end` the session host emits when a hosted session ends.
import { describe, expect, it } from 'vitest';

import { NormalizedEventSchema, dedupKey, type NormalizedEvent } from './events.ts';
import { createUuidV7Generator, isUuidV7 } from './ids.ts';
import {
  SDK_SESSION_END_REASONS,
  normalizeSdkSessionEnd,
  type NormalizeResult,
  type SdkSessionEndReason,
} from './normalize.ts';

const SESSION = '314c7ee5-f671-4ff8-a384-eaeca39559e0';
const META = {
  ts: '2026-10-28T12:00:00.000Z',
  redact_version: 'test-1',
  project_dir: 'C:\\proj',
} as const;

function only(result: NormalizeResult): NormalizedEvent {
  if (!result.ok) throw new Error(`normalize failed: ${result.code} ${result.detail ?? ''}`);
  expect(result.events).toHaveLength(1);
  const [event] = result.events;
  if (event === undefined) throw new Error('no event');
  return event;
}

describe('normalizeSdkSessionEnd', () => {
  it('builds a main-thread session_end from the SDK with only the reason in the payload', () => {
    const event = only(
      normalizeSdkSessionEnd(
        { session_id: SESSION, reason: 'stopped' },
        { ...META, newEventId: createUuidV7Generator() },
      ),
    );
    expect(event).toEqual({
      event_id: event.event_id,
      schema_version: 1,
      source: 'sdk',
      session_id: SESSION,
      project_dir: 'C:\\proj',
      kind: 'session_end',
      ts: META.ts,
      redact_version: 'test-1',
      payload: { reason: 'stopped' },
    });
    expect(isUuidV7(event.event_id)).toBe(true);
    expect(event.agent_id).toBeUndefined();
    expect(NormalizedEventSchema.safeParse(event).success).toBe(true);
  });

  it('accepts every documented reason, and a null project_dir', () => {
    for (const reason of SDK_SESSION_END_REASONS) {
      const event = only(
        normalizeSdkSessionEnd({ session_id: SESSION, reason }, { ...META, project_dir: null }),
      );
      expect(event.payload).toEqual({ reason });
      expect(event.project_dir).toBeNull();
    }
  });

  it('refuses an invalid session_id, reason or meta with a typed error, never throwing', () => {
    for (const session_id of ['', 'curto', '../../etc/passwd', 'a b c d e f g h', 42, null]) {
      expect(
        normalizeSdkSessionEnd(
          { session_id: session_id as unknown as string, reason: 'stopped' },
          META,
        ),
      ).toEqual({ ok: false, code: 'MISSING_SESSION_ID', detail: 'session_id' });
    }
    expect(
      normalizeSdkSessionEnd(
        { session_id: SESSION, reason: 'texto livre' as unknown as SdkSessionEndReason },
        META,
      ),
    ).toEqual({ ok: false, code: 'INVALID_EVENT', detail: 'reason' });
    expect(
      normalizeSdkSessionEnd({ session_id: SESSION, reason: 'ended' }, { ...META, ts: 'ontem' }),
    ).toEqual({ ok: false, code: 'INVALID_META' });
    expect(
      normalizeSdkSessionEnd(
        { session_id: SESSION, reason: 'ended' },
        { ...META, newEventId: () => 'not-a-uuid' },
      ),
    ).toMatchObject({ ok: false, code: 'INVALID_EVENT' });
  });

  it('dedupKey: the same event repeated keeps one identity; a second, distinct end is not swallowed', () => {
    const newEventId = createUuidV7Generator();
    const first = only(
      normalizeSdkSessionEnd({ session_id: SESSION, reason: 'stopped' }, { ...META, newEventId }),
    );
    const resent = NormalizedEventSchema.parse(structuredClone(first));
    const second = only(
      normalizeSdkSessionEnd(
        { session_id: SESSION, reason: 'host_exited' },
        { ...META, newEventId },
      ),
    );
    // Same event delivered twice (retry, replay): same key, so the database keeps one row (UNIQUE event_id).
    expect(dedupKey(resent)).toBe(dedupKey(first));
    expect(dedupKey(first)).toBe(`event|${first.event_id}`);
    // A distinct end is a distinct event: kept (the producers send one per session; see eventos.md).
    expect(dedupKey(second)).not.toBe(dedupKey(first));
  });
});
