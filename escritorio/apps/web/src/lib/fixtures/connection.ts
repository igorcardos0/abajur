// `ConnectionState` of the fixture adapter, the same for `getConnectionState`, `onConnectionState` and
// `api.fixture.setConnection`. v1.2: `pendingEvents` (L-03, only while catching up, 0 otherwise) and `electronSupport` (L-14).
import type { IpcOutput } from '@escritorio/contracts';

import type { Runtime } from './runtime';

export function connectionState(
  rt: Pick<Runtime, 'world' | 'store'>,
): IpcOutput<'getConnectionState'> {
  const last = [...rt.world.sessions.values()]
    .map((s) => s.timeline.at(-1)?.ts ?? null)
    .filter((ts): ts is string => ts !== null)
    .sort()
    .at(-1);
  return {
    ingest: rt.store.ingest,
    controlServer: rt.store.controlServer,
    hooks: rt.store.hooks.state,
    lastEventAt: last ?? null,
    pendingEvents: rt.store.ingest === 'catching_up' ? rt.store.pendingEvents : 0,
    electronSupport: rt.store.electronSupport,
  };
}
