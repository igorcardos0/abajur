'use client';

// What the console says permanently about a hosted session (SR-114): its permission mode, how it accesses Claude, whether the
// settings of the project were loaded, and whether it is running, stopping or over. Contract v1.2 (L-08): it is read from
// `getHostedSessionInfo`, so it is right after a reload and for a session this window did not start. Nothing is kept in
// memory here anymore. `SESSION_NOT_FOUND` (or any failed read) leaves it unknown, and the indicator then says that the mode
// is not informed: never a guess.
import type { HostedPermissionMode, IpcOutput } from '@escritorio/contracts';

import { useIpcQuery } from '@/lib/ipc';

type Info = IpcOutput<'getHostedSessionInfo'>;

export interface HostedSessionInfo {
  readonly permissionMode: HostedPermissionMode;
  readonly access: Info['access'];
  /** The settings and MCP of the project were confirmed and loaded (SR-090). */
  readonly loadProjectSettings: boolean;
  /** `stopping` and `ended` feed the notices of the console. */
  readonly state: Info['state'];
  readonly startedAtMs: number;
}

export type HostedInfoState =
  | { readonly status: 'loading' }
  /** `SESSION_NOT_FOUND`, or the read failed: the indicator says "não informado". */
  | { readonly status: 'unknown'; readonly refetch: () => void }
  | { readonly status: 'ready'; readonly info: HostedSessionInfo; readonly refetch: () => void };

/** The info of one hosted session, refreshed when the session changes (a mode change, stopping, the end). */
export function useHostedSessionInfo(sessionId: string): HostedInfoState {
  const query = useIpcQuery(
    'getHostedSessionInfo',
    { sessionId },
    { refetchOnSessionsChanged: [sessionId] },
  );
  if (query.status === 'loading') return { status: 'loading' };
  if (query.status === 'error') return { status: 'unknown', refetch: query.refetch };
  const { data } = query;
  return {
    status: 'ready',
    refetch: query.refetch,
    info: {
      permissionMode: data.permissionMode,
      access: data.access,
      loadProjectSettings: data.projectSettingsLoaded,
      state: data.state,
      startedAtMs: Date.parse(data.startedAt),
    },
  };
}
