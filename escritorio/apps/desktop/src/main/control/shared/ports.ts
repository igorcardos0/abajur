// Ports shared by the three fronts of O2-BE-03b (pipe server, domain/persistence, service/API).
// Types and constants only, plus one pure helper. Owner: lead-backend. Subagents import from here and never edit it;
// if something is missing, say so in the report instead of redefining it locally.
//
// Protocol: docs/contratos/controle-pipe.md v0.1 + docs/techlead/pedidos/O1-BE-02b.md (max_wait 570 000 ms, UTF-16).

/** Request JSON (message 3) at most this many bytes (contract §5). */
export const MAX_REQUEST_BYTES = 64 * 1024;
/** Response JSON (message 4) at most this many bytes (contract §5). */
export const MAX_RESPONSE_BYTES = 16 * 1024;
/** Whole delivered block (`additionalContext`), in UTF-16 code units (SR-035/SR-036; Claude Code cap is 10 000). */
export const MAX_CONTEXT_UNITS = 9_000;
/** User text typed in the app, in UTF-16 code units, validated when it is enqueued (SR-036). */
export const MAX_USER_TEXT_UNITS = 8_000;
/** `timeout` of the control hook in settings.json (REC-04). */
export const HOOK_TIMEOUT_MS = 600_000;
/** `max_wait_ms` of the client: it gives up waiting for the decision after this (REC-04 = timeout − 30 s). */
export const CLIENT_MAX_WAIT_MS = 570_000;
/** A held call is released at `receivedAt + CLIENT_MAX_WAIT_MS − RELEASE_MARGIN_MS` at the latest. */
export const RELEASE_MARGIN_MS = 5_000;
/** Longest pause the user can ask for (SR-037: always ≤ hook timeout − 30 s, with our margin). */
export const MAX_PAUSE_MS = CLIENT_MAX_WAIT_MS - RELEASE_MARGIN_MS;
/** Above this many held calls in one session, new calls get `none` at once (SR-037). */
export const MAX_HELD_PER_SESSION = 64;
/** Messages waiting (`queued`, not delivered yet) for one exact target; above it `enqueueMessage` is `queue_full`. */
export const MAX_QUEUED_PER_TARGET = 100;
/** Messages waiting across every target; above it `enqueueMessage` is `queue_full` (O2-BE-03b §2.3). */
export const MAX_QUEUED_TOTAL = 1_000;
/** Base name of the pipe: `\\.\pipe\escritorio-ctl-<user SID>` (contract §3). */
export const PIPE_BASE_NAME = 'escritorio-ctl';
/** Constant deny reason printed by the client itself (SR-038). Informative: the server never sends it. */
export const DENY_REASON =
  'Parado pelo usuário no Abajur. Não tente de novo: encerre o turno e espere ele retomar.';

/**
 * Request JSON sent by `escritorio-hook-ctl.exe` after the client HMAC (contract §5). Only these keys. `agent_id` and
 * `agent_type` are `null` on the main agent; any field the client could not read in the contract format is `null`.
 */
export interface ControlRequest {
  readonly v: 1;
  readonly hook_event_name: 'PreToolUse';
  readonly session_id: string;
  readonly agent_id: string | null;
  readonly agent_type: string | null;
  readonly tool_name: string | null;
  readonly tool_use_id: string | null;
  readonly truncated: boolean;
  readonly stdin_bytes: number;
}

/** The only three response bodies the server may ever send (contract §5, SR-035). Never allow/ask/updatedInput. */
export type ControlResponse =
  | { readonly action: 'none' }
  | { readonly action: 'message'; readonly text: string }
  | { readonly action: 'deny' };

/**
 * One authenticated, validated tool call waiting for its decision. The pipe server creates it after the client HMAC
 * and the request schema passed; whoever handles it calls `respond` exactly once (later calls return false).
 */
export interface PendingCall {
  readonly request: ControlRequest;
  /** `performance.now()` when the request was fully read. */
  readonly receivedAt: number;
  /** True once the client went away or the call was answered. */
  readonly closed: boolean;
  /** Sends message 4 and ends the connection. Returns false if the connection was already closed or answered. */
  respond(response: ControlResponse): boolean;
  /** Called once when the client closes the connection before an answer (e.g. the client hit its max_wait). */
  onClose(listener: () => void): void;
}

/** Exact target of a control action (SR-034): `agentId === null` is the main agent of the session. */
export interface AgentTarget {
  readonly sessionId: string;
  readonly agentId: string | null;
}

/** Stable map key for a target. */
export function targetKey(target: AgentTarget): string {
  return `${target.sessionId}\u0000${target.agentId ?? ''}`;
}

/**
 * Log record allowlist (SR-033): never the request body, the key, an HMAC, a nonce or the message text.
 * `status` is a short code (e.g. `none`, `message`, `deny`, `held`, `released`, `client-hmac-mismatch`,
 * `request-invalid`, `request-too-big`, `hello-invalid`, `hello-timeout`, `request-timeout`, `pipe-in-use`, `acl-applied`,
 * `truncated-deny`, `truncated-held`, `truncated-none`, `session-stopped`).
 */
export interface ControlLogRecord {
  readonly ts: string;
  readonly status: string;
  readonly ms?: number;
  readonly hook_event_name?: string | null;
  readonly tool_name?: string | null;
  readonly session_id?: string | null;
  readonly agent_id?: string | null;
  /** Byte length of a rejected request (never its content). */
  readonly len?: number;
  /** Error code (e.g. `EADDRINUSE`), never an error message that could carry data. */
  readonly code?: string;
}

export type ControlLogSink = (record: ControlLogRecord) => void;
