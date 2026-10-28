import type { EscritorioApi } from '@escritorio/contracts';
import { problem } from '@escritorio/contracts';
import { describe, expect, it, vi } from 'vitest';

import { pushChannel } from '@/components/confirm/test-support';

import { watchSessionArrival } from './session-arrival';

const HOSTED = '0198a000-0000-7000-8000-000000000001';
const MINE = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
const EXTERNAL = 'cccccccc-3333-4333-8333-cccccccccccc';

function fakeApi(options: { listing?: string[]; hostedOf?: Record<string, string> } = {}) {
  const changed = pushChannel<{ sessionIds: string[] }>();
  const hostedOf = options.hostedOf ?? { [MINE]: HOSTED, [OTHER]: '0198a000-0000-7000-8000-000000000002' };
  const api = {
    onSessionsChanged: changed.subscribe,
    listSessions: vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        data: {
          nextCursor: null,
          items: (options.listing ?? []).map((sessionId) => ({
            sessionId,
            origin: 'hosted' as const,
          })),
        },
      }),
    ),
    getHostedSessionInfo: vi.fn(({ sessionId }: { sessionId: string }) => {
      const hostedSessionId = hostedOf[sessionId];
      return Promise.resolve(
        hostedSessionId === undefined
          ? { ok: false as const, error: problem('SESSION_NOT_FOUND') }
          : { ok: true as const, data: { hostedSessionId } },
      );
    }),
  };
  return { api: api as unknown as EscritorioApi, raw: api, changed };
}

describe('watchSessionArrival', () => {
  it('recognises the session by hostedSessionId, not by being the newest or the only one', async () => {
    const { api, raw, changed } = fakeApi();
    const arrival = watchSessionArrival(api);
    const found = arrival.find(HOSTED, 5_000);
    changed.emit({ sessionIds: [EXTERNAL, OTHER] });
    changed.emit({ sessionIds: [MINE] });
    await expect(found).resolves.toBe(MINE);
    expect(raw.getHostedSessionInfo).toHaveBeenCalledWith({ sessionId: OTHER });
    arrival.stop();
    expect(changed.count()).toBe(0);
  });

  it('finds a session that was announced before find() was called (the push can beat the answer)', async () => {
    const { api, changed } = fakeApi();
    const arrival = watchSessionArrival(api);
    changed.emit({ sessionIds: [MINE] });
    await expect(arrival.find(HOSTED, 5_000)).resolves.toBe(MINE);
    arrival.stop();
  });

  it('finds it in the listing when no push ever came', async () => {
    const { api } = fakeApi({ listing: [OTHER, MINE] });
    const arrival = watchSessionArrival(api);
    await expect(arrival.find(HOSTED, 5_000)).resolves.toBe(MINE);
    arrival.stop();
  });

  it('gives up with null at the deadline and never opens another hosted session', async () => {
    const { api, changed } = fakeApi();
    const arrival = watchSessionArrival(api);
    const found = arrival.find('0198a000-0000-7000-8000-0000000000ff', 250);
    changed.emit({ sessionIds: [MINE, OTHER] });
    await expect(found).resolves.toBeNull();
    arrival.stop();
  });

  it('stop() releases the subscription and ends a pending wait', async () => {
    const { api, changed } = fakeApi();
    const arrival = watchSessionArrival(api);
    const found = arrival.find(HOSTED, 5_000);
    arrival.stop();
    await expect(found).resolves.toBeNull();
    expect(changed.count()).toBe(0);
  });
});
