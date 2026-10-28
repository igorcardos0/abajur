// What the app knows about a hosted session beyond the contract: its permission mode, access and whether the project
// settings were loaded. The contract has no method to read this from an existing session (gap L-08, proposal:
// `getHostedSessionInfo(sessionId)` -> `{ permissionMode, access, loadProjectSettings, projectItems }`), so the only source is
// what this window sent in `createHostedSession` and `setSessionPermissionMode`. It lives in memory, per window: after a
// reload the indicator says the mode is not informed (never a guess).
import type { HostedPermissionMode } from '@escritorio/contracts';
import { useSyncExternalStore } from 'react';

// TODO(contrato): L-08 replace this store by `getHostedSessionInfo` when the contract has it.
export interface HostedSessionInfo {
  readonly permissionMode: HostedPermissionMode | null;
  /** `null` = not known in this window. */
  readonly access: 'claude-login' | 'api-key' | null;
  readonly loadProjectSettings: boolean | null;
  /** Names of what the project settings brought (hooks, MCP, rules...), for the tooltip; empty when unknown. */
  readonly projectItems: readonly string[];
}

const infos = new Map<string, HostedSessionInfo>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function rememberHostedSession(sessionId: string, info: HostedSessionInfo): void {
  infos.set(sessionId, info);
  notify();
}

export function rememberPermissionMode(sessionId: string, mode: HostedPermissionMode): void {
  const current = infos.get(sessionId) ?? {
    permissionMode: null,
    access: null,
    loadProjectSettings: null,
    projectItems: [],
  };
  infos.set(sessionId, { ...current, permissionMode: mode });
  notify();
}

export function recallHostedSession(sessionId: string): HostedSessionInfo | null {
  return infos.get(sessionId) ?? null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The known info of one hosted session, or `null` (after a reload, or for a session created elsewhere). */
export function useHostedSessionInfo(sessionId: string): HostedSessionInfo | null {
  return useSyncExternalStore(
    subscribe,
    () => infos.get(sessionId) ?? null,
    () => null,
  );
}

/** Tests only. */
export function resetHostedInfo(): void {
  infos.clear();
  notify();
}
