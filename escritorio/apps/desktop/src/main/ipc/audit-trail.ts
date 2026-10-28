// Audit trail of the user's privileged actions (RF-21, SR-040, IP-07, SD-10; O3-CORR-2.2 / QA-102).
//
// `record(entry)` never throws and never undoes the action. Two sinks:
//   - with a session: one `user_action` event, valid against `UserActionEventSchema` (`source: "app"`,
//     `redact_version = USER_ACTION_REDACT_VERSION`), handed to the ingestor (`submit([e], 'app')`), like the events of
//     the control API (runtime.ts, step 5);
//   - without one (`install_hooks`, `uninstall_hooks`, `set_api_key`, `remove_api_key`, `delete_project`, a
//     `create_session` that did not start): one JSON line in `<dataDir>/audit/app-actions.jsonl`, append only, strict
//     local schema (`AppActionLineSchema`), size cap with one rotated file. `delete_project` cannot live in `events`: the
//     deletion itself would erase it (docs/dados/ingestao.md §6).
// The payload carries only ids, enums, counters and flags: every string must be a token (`[A-Za-z0-9_.:-]`, no space,
// no slash), so free text, paths and messages cannot get in. The content of an action is represented by its SHA-256.
// The control API records its own commands (external sessions); the handlers mark those calls `delegated` so nothing
// is recorded twice (see `audited`).
import { appendFile, mkdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  EVENT_SCHEMA_VERSION,
  PROBLEM_CATALOG,
  TOOL_NAME_PATTERN,
  USER_ACTION_OUTCOMES,
  USER_ACTION_REDACT_VERSION,
  USER_ACTIONS,
  UserActionEventSchema,
  UtcTimestampSchema,
  uuidV7,
  type Result,
  type UserAction,
  type UserActionEvent,
} from '@escritorio/contracts';
import { z } from 'zod';

// ------------------------------------------------------------------------------------------ types

export type AuditOutcome = (typeof USER_ACTION_OUTCOMES)[number];
export type AuditConfirmation = 'none' | 'card' | 'native_dialog';
export type AuditScalar = string | number | boolean | null;
export type AuditPayload = Readonly<Record<string, AuditScalar>>;

export interface AuditEntry {
  readonly action: UserAction;
  readonly outcome: AuditOutcome;
  readonly confirmation: AuditConfirmation;
  /** Claude Code session id; `null` = the local record (actions without a session). */
  readonly sessionId: string | null;
  /** `null`/absent = the main thread. */
  readonly agentId?: string | null;
  readonly toolUseId?: string;
  readonly tool?: string;
  /** SHA-256 (hex) of the content the action carried; never the content. */
  readonly contentSha256?: string;
  /** Only for the `user_action` event (a session); never written to the local record. */
  readonly projectDir?: string | null;
  readonly payload: AuditPayload;
  /** Epoch ms of the action (default: when it is recorded). */
  readonly at?: number;
}

export interface AuditTrail {
  record(entry: AuditEntry): void;
  /** Waits for the local record's pending writes (shutdown, tests). Never rejects. */
  flush(): Promise<void>;
}

// ------------------------------------------------------------------------------------------ payload

/** A payload string is a token: ids, enums, problem codes, hashes. No space, slash or backslash (no text, no path). */
export const AUDIT_TOKEN_PATTERN = /^[A-Za-z0-9_.:-]{0,128}$/;
const PAYLOAD_KEY = /^[a-z][a-z0-9_]{0,31}$/;
export const MAX_AUDIT_PAYLOAD_KEYS = 16;

export const AuditPayloadSchema = z
  .record(
    z.string().regex(PAYLOAD_KEY),
    z.union([z.string().regex(AUDIT_TOKEN_PATTERN), z.number(), z.boolean(), z.null()]),
  )
  .refine((p) => Object.keys(p).length <= MAX_AUDIT_PAYLOAD_KEYS, {
    message: `at most ${String(MAX_AUDIT_PAYLOAD_KEYS)} keys`,
  });

const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

/** One line of `<dataDir>/audit/app-actions.jsonl` (strict; the same fields as the event, without the session). */
export const AppActionLineSchema = z.strictObject({
  v: z.literal(1),
  id: uuidV7,
  ts: UtcTimestampSchema,
  source: z.literal('app'),
  redact_version: z.literal(USER_ACTION_REDACT_VERSION),
  action: z.enum(USER_ACTIONS),
  outcome: z.enum(USER_ACTION_OUTCOMES),
  confirmation: z.enum(['none', 'card', 'native_dialog']),
  content_sha256: Sha256Hex.optional(),
  payload: AuditPayloadSchema,
});
export type AppActionLine = z.infer<typeof AppActionLineSchema>;

// ------------------------------------------------------------------------------------------ local record

export const APP_ACTIONS_FILE = 'app-actions.jsonl';
export const APP_ACTIONS_ROTATED_FILE = 'app-actions.1.jsonl';
/** Size cap of the live file; at the cap it becomes `app-actions.1.jsonl` (the previous one is replaced). */
export const APP_ACTIONS_MAX_BYTES = 1024 * 1024;

export interface AppActionLogFs {
  mkdir(dir: string): Promise<void>;
  appendFile(file: string, data: string): Promise<void>;
  /** Size in bytes; rejects when the file does not exist. */
  size(file: string): Promise<number>;
  rename(from: string, to: string): Promise<void>;
}

export const nodeAppActionLogFs: AppActionLogFs = {
  mkdir: async (dir) => {
    await mkdir(dir, { recursive: true });
  },
  appendFile: (file, data) => appendFile(file, data, { encoding: 'utf8', flag: 'a' }),
  size: async (file) => (await stat(file)).size,
  rename: (from, to) => rename(from, to),
};

export interface AppActionLog {
  append(line: AppActionLine): void;
  flush(): Promise<void>;
}

/** Append-only JSONL with simple rotation. Writes are serialized; a disk failure is `warn(code)`, never a throw. */
export function createAppActionLog(options: {
  /** `<dataDir>/audit`. */
  readonly dir: string;
  readonly fs?: AppActionLogFs;
  readonly maxBytes?: number;
  readonly warn: (code: string) => void;
}): AppActionLog {
  const fs = options.fs ?? nodeAppActionLogFs;
  const maxBytes = options.maxBytes ?? APP_ACTIONS_MAX_BYTES;
  const file = path.join(options.dir, APP_ACTIONS_FILE);
  const rotated = path.join(options.dir, APP_ACTIONS_ROTATED_FILE);
  let size: number | null = null;
  let chain: Promise<void> = Promise.resolve();

  async function write(text: string): Promise<void> {
    const bytes = Buffer.byteLength(text, 'utf8');
    if (size === null) {
      await fs.mkdir(options.dir);
      try {
        size = await fs.size(file);
      } catch {
        size = 0;
      }
    }
    if (size > 0 && size + bytes > maxBytes) {
      try {
        await fs.rename(file, rotated);
        size = 0;
      } catch {
        options.warn('audit_local_rotate_failed');
      }
    }
    await fs.appendFile(file, text);
    size += bytes;
  }

  return {
    append(line) {
      const parsed = AppActionLineSchema.safeParse(line);
      if (!parsed.success) {
        options.warn('audit_local_line_invalid');
        return;
      }
      const text = `${JSON.stringify(parsed.data)}\n`;
      chain = chain
        .then(() => write(text))
        .catch(() => {
          // The next write retries the stat (the folder may have come back).
          size = null;
          options.warn('audit_local_write_failed');
        });
    },
    flush() {
      return chain;
    },
  };
}

// ------------------------------------------------------------------------------------------ trail

export interface AuditTrailOptions {
  /** The ingestor's `submit(events, 'app')`. */
  readonly submit: (events: readonly UserActionEvent[]) => void;
  readonly local: AppActionLog;
  readonly newId: () => string;
  readonly now: () => number;
  readonly warn: (code: string) => void;
}

const TOOL_NAME = new RegExp(TOOL_NAME_PATTERN.source);

function safePayload(
  payload: AuditPayload,
  warn: (code: string) => void,
): Record<string, AuditScalar> {
  const parsed = AuditPayloadSchema.safeParse(payload);
  if (parsed.success) return parsed.data;
  // A bug of a caller: the line still exists (the action happened), without the offending payload.
  warn('audit_payload_invalid');
  return { payload_invalid: true };
}

export function createAuditTrail(options: AuditTrailOptions): AuditTrail {
  const { warn } = options;

  function toEvent(entry: AuditEntry, sessionId: string): UserActionEvent | null {
    const tool = entry.tool !== undefined && TOOL_NAME.test(entry.tool) ? entry.tool : undefined;
    const candidate = {
      event_id: options.newId(),
      schema_version: EVENT_SCHEMA_VERSION,
      source: 'app',
      session_id: sessionId,
      project_dir: entry.projectDir ?? null,
      ...(entry.agentId == null ? {} : { agent_id: entry.agentId }),
      ...(entry.toolUseId === undefined ? {} : { tool_use_id: entry.toolUseId }),
      ...(tool === undefined ? {} : { tool }),
      ts: new Date(entry.at ?? options.now()).toISOString(),
      redact_version: USER_ACTION_REDACT_VERSION,
      payload: safePayload(entry.payload, warn),
      kind: 'user_action',
      action: entry.action,
      outcome: entry.outcome,
      confirmation: entry.confirmation,
      ...(entry.contentSha256 === undefined ? {} : { content_sha256: entry.contentSha256 }),
    };
    const parsed = UserActionEventSchema.safeParse(candidate);
    if (!parsed.success) {
      warn('audit_event_invalid');
      return null;
    }
    return parsed.data;
  }

  function toLine(entry: AuditEntry): AppActionLine {
    return {
      v: 1,
      id: options.newId(),
      ts: new Date(entry.at ?? options.now()).toISOString(),
      source: 'app',
      redact_version: USER_ACTION_REDACT_VERSION,
      action: entry.action,
      outcome: entry.outcome,
      confirmation: entry.confirmation,
      ...(entry.contentSha256 === undefined ? {} : { content_sha256: entry.contentSha256 }),
      payload: safePayload(entry.payload, warn),
    };
  }

  return {
    record(entry) {
      try {
        if (entry.sessionId === null) {
          options.local.append(toLine(entry));
          return;
        }
        const event = toEvent(entry, entry.sessionId);
        // An event the contract refuses still leaves a line, in the local record.
        if (event === null) options.local.append(toLine(entry));
        else options.submit([event]);
      } catch {
        warn('audit_record_failed');
      }
    },
    flush() {
      return options.local.flush().catch(() => undefined);
    },
  };
}

// ------------------------------------------------------------------------------------------ handler helper

/** What a handler learns while it runs; `audited` turns it into one entry when the handler returns. */
export interface AuditNote {
  /** `native_dialog` once a native dialog was shown (confirmed or cancelled); `card` for card decisions. */
  confirmation: AuditConfirmation;
  /** The call reached a layer that records it itself (the control API): nothing is recorded here. */
  delegated: boolean;
  action: UserAction;
  sessionId: string | null;
  agentId?: string | null;
  toolUseId?: string;
  tool?: string;
  contentSha256?: string;
  projectDir?: string | null;
  /** Outcome of a successful result (default `applied`; `cancelled` comes from `{ outcome: 'cancelled' }`). */
  okOutcome?: AuditOutcome;
  /**
   * Epoch ms of the command, when it must precede what it causes: the database orders the session status by `ts`, so
   * a hosted `stop_session` stamped after the SDK's own `session_end` would turn `ended` back into `stopped`.
   */
  at?: number;
  readonly payload: Record<string, AuditScalar>;
}

export interface AuditBase {
  readonly action: UserAction;
  readonly sessionId: string | null;
  readonly agentId?: string | null;
  readonly confirmation?: AuditConfirmation;
  readonly payload?: AuditPayload;
}

function isCancelled(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { outcome?: unknown }).outcome === 'cancelled'
  );
}

/** Problems of the catalog with status >= 500 are infrastructure failures (`failed`); the rest are refusals. */
export function outcomeOfProblem(code: string): 'rejected' | 'failed' {
  const entry = (PROBLEM_CATALOG as Readonly<Record<string, { status: number } | undefined>>)[code];
  return entry === undefined || entry.status >= 500 ? 'failed' : 'rejected';
}

/**
 * Runs a privileged handler and records exactly one entry for it (unless the note says `delegated`): the outcome
 * comes from the result (`ok` -> `applied`/`okOutcome`, `{ outcome: 'cancelled' }` -> `cancelled`, a problem ->
 * `rejected`/`failed` with `payload.error = <code>`, a throw -> `failed` and the throw goes on).
 */
export async function audited<T>(
  trail: AuditTrail,
  base: AuditBase,
  run: (note: AuditNote) => Promise<Result<T>>,
): Promise<Result<T>> {
  const note: AuditNote = {
    confirmation: base.confirmation ?? 'none',
    delegated: false,
    action: base.action,
    sessionId: base.sessionId,
    ...(base.agentId === undefined ? {} : { agentId: base.agentId }),
    payload: { ...base.payload },
  };
  const write = (outcome: AuditOutcome): void => {
    if (note.delegated) return;
    trail.record({
      action: note.action,
      outcome,
      confirmation: note.confirmation,
      sessionId: note.sessionId,
      ...(note.agentId === undefined ? {} : { agentId: note.agentId }),
      ...(note.toolUseId === undefined ? {} : { toolUseId: note.toolUseId }),
      ...(note.tool === undefined ? {} : { tool: note.tool }),
      ...(note.contentSha256 === undefined ? {} : { contentSha256: note.contentSha256 }),
      ...(note.projectDir === undefined ? {} : { projectDir: note.projectDir }),
      ...(note.at === undefined ? {} : { at: note.at }),
      payload: note.payload,
    });
  };
  let result: Result<T>;
  try {
    result = await run(note);
  } catch (error) {
    note.payload.error = 'INTERNAL_ERROR';
    write('failed');
    throw error;
  }
  if (result.ok) {
    write(isCancelled(result.data) ? 'cancelled' : (note.okOutcome ?? 'applied'));
  } else {
    note.payload.error = result.error.code;
    write(outcomeOfProblem(result.error.code));
  }
  return result;
}
