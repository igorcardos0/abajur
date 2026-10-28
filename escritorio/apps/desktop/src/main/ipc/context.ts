// Shared state of one IPC registration: the registries (interactions, folder tokens, hosted-session metadata, message
// statuses), the hooks status cache, the connection state and the helpers the handlers share. Built once by
// `registerIpc` (register.ts); everything is in memory (single main process).
import path from 'node:path';

import {
  resolveAgent,
  type IpcOutput,
  type MessageStatusPayloadSchema,
  type Result,
} from '@escritorio/contracts';
import type { z } from 'zod';

import type { HooksState } from '../hooks-config/ports.ts';
import type { SessionInfo } from '../../session-host/manager.ts';
import type { AuditTrail } from './audit-trail.ts';
import type { Confirm, DialogGate } from './confirm.ts';
import type { FolderTokens } from './folders.ts';
import type { InteractionRegistry } from './interactions.ts';
import type { Limiter } from './limits.ts';
import type { Pusher } from './push.ts';
import type { SoundSettingsStore } from './sound-settings.ts';
import type { IpcDeps, IpcFs } from './types.ts';

export type MessageStatusPayload = z.output<typeof MessageStatusPayloadSchema>;
export type ConnectionState = IpcOutput<'getConnectionState'>;

/** What the main remembers about a hosted session it started (L-08). */
export interface HostedMeta {
  readonly loadProjectSettings: boolean;
  readonly cwd: string;
}

export interface IpcContext {
  readonly deps: IpcDeps;
  readonly now: () => number;
  readonly newId: () => string;
  readonly warn: (code: string) => void;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fs: IpcFs;
  readonly confirm: Confirm;
  /** One native dialog at a time (confirmations and the folder picker). */
  readonly gate: DialogGate;
  readonly limiter: Limiter;
  readonly interactions: InteractionRegistry;
  readonly folderTokens: FolderTokens;
  readonly sound: SoundSettingsStore;
  readonly hosted: Map<string, HostedMeta>;
  readonly pusher: Pusher;
  /** RF-21/SR-040 trail of the privileged actions (`deps.audit`). */
  readonly audit: AuditTrail;
  /** Latest status per message id (control + host), bounded. */
  rememberStatus(payload: MessageStatusPayload): void;
  findStatus(messageId: string): MessageStatusPayload | undefined;
  /** Last known hooks state (refreshed at start, every 5 min and after install/uninstall). */
  hooksState(): HooksState;
  setHooksState(state: HooksState): void;
  refreshHooks(): Promise<void>;
  connectionState(): ConnectionState;
  /** Recomputes the connection state and pushes it when it changed. */
  checkConnection(): void;
  count(code: string): void;
  /** Hosted session (in the host's list) by its Claude Code session id. */
  hostedSession(sessionId: string): SessionInfo | undefined;
  /** "{projeto}" of the dialogs: name of the project folder of the session, from main-side data only. */
  projectLabel(sessionId: string): Promise<string>;
  /** "{sessão}" of the dialogs: the session title or a short id. */
  sessionLabel(sessionId: string): Promise<string>;
  /** "{nome}" of C7: label and technical name of the agent. */
  agentLabel(sessionId: string, agentId: string | null): Promise<string>;
}

const MAX_STATUSES = 10_000;
const FALLBACK_PROJECT = 'este projeto';

function basename(dir: string): string {
  const base = path.win32.basename(dir.replace(/[\\/]+$/, ''));
  return base.length > 0 ? base : dir;
}

export function createMessageStatusCache(): Pick<IpcContext, 'rememberStatus' | 'findStatus'> {
  const statuses = new Map<string, MessageStatusPayload>();
  return {
    rememberStatus(payload) {
      statuses.delete(payload.messageId);
      statuses.set(payload.messageId, payload);
      if (statuses.size > MAX_STATUSES) {
        const oldest = statuses.keys().next();
        if (oldest.done !== true) statuses.delete(oldest.value);
      }
    },
    findStatus(messageId) {
      return statuses.get(messageId);
    },
  };
}

/** Labels for the dialogs, built only from main-side data (database, host list, the main's own records). */
export function createLabels(
  deps: IpcDeps,
  hosted: Map<string, HostedMeta>,
  hostedSession: (sessionId: string) => SessionInfo | undefined,
): Pick<IpcContext, 'projectLabel' | 'sessionLabel' | 'agentLabel'> {
  async function unwrap<T>(p: Promise<Result<T>>): Promise<T | undefined> {
    try {
      const r = await p;
      return r.ok ? r.data : undefined;
    } catch {
      return undefined;
    }
  }
  return {
    async projectLabel(sessionId) {
      const info = hostedSession(sessionId);
      const meta = info === undefined ? undefined : hosted.get(info.hostedSessionId);
      if (meta !== undefined) return basename(meta.cwd);
      const ctx = await unwrap(deps.ingest.queries.getSessionContext({ sessionId }));
      return ctx?.projectDir == null || ctx.projectDir === ''
        ? FALLBACK_PROJECT
        : basename(ctx.projectDir);
    },
    async sessionLabel(sessionId) {
      const row = await unwrap(deps.ingest.queries.getSession({ sessionId }));
      const title = row?.title ?? null;
      return title !== null && title.trim() !== '' ? title : `sessão ${sessionId.slice(0, 8)}`;
    },
    async agentLabel(sessionId, agentId) {
      if (agentId === null) return 'TechLead';
      const agents = await unwrap(deps.ingest.queries.listAgents({ sessionId }));
      const agentType = agents?.find((a) => a.agentId === agentId)?.agentType ?? null;
      if (agentType === null) return `agente ${agentId}`;
      const resolved = resolveAgent(agentType);
      return resolved.kind === 'team' ? `${resolved.label} (${resolved.name})` : agentType;
    },
  };
}
