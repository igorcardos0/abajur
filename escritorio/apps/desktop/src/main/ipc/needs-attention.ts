// "Precisa de você" of the hosted sessions (QA-230, RF-19, F4 passo 8). The session host reports every pending request
// (`interaction`: a question, a permission, a plan) and its end (`interaction_resolved`: answered, denied, expired,
// aborted, session closed; and the end of the hosted session itself). While a session has at least one pending request
// its `needs_attention` is ON in the database (`setSessionLiveState`, written through the ingestor, which owns the
// handle); when the last one ends it is turned OFF. The renderer reads the flag from `listSessions`: the window title
// "(1) ...", the counter "N sessão precisa de você" and the building card; every write that lands is therefore followed
// by `changed(sessionId)` (the IPC layer pushes `onSessionsChanged`).
//
// Writes are serialized per session and coalesced (only the latest wanted value is written). A session that has no row
// yet (its first event is still in the ingestor's batch window) is written again when the ingestor reports it; a failed
// write is retried a few times. The runtime clears the flag of every hosted session at start (none survives a restart,
// a crash may have left one on) and awaits `flush()` before stopping the ingestor, so the last OFF lands.
import { problem, type Result } from '@escritorio/contracts';

import type { ManagerEvent } from '../../session-host/manager.ts';

export interface NeedsAttentionOptions {
  /** `IngestService.setNeedsAttention`. `applied: false` = no row for the session yet. */
  readonly write: (
    sessionId: string,
    needsAttention: boolean,
  ) => Promise<Result<{ readonly applied: boolean }>>;
  /** A write landed (the IPC layer pushes `onSessionsChanged` for the session). */
  readonly changed: (sessionId: string) => void;
  /** Stable codes only. */
  readonly warn: (code: string) => void;
  /** Delay before retrying a failed write (doubles each time). Default 1 s. */
  readonly retryMs?: number;
}

export interface NeedsAttention {
  /** Every event of the session host bridge. */
  onHostEvent(event: ManagerEvent): void;
  /** Sessions of a batch the ingestor stored: a write waiting for the session's row goes now. */
  onSessionsIngested(sessionIds: readonly string[]): void;
  /** Requests still pending for the session (diagnostics and tests). */
  pending(sessionId: string): number;
  /** Resolves when the writes issued so far finished (shutdown, before the ingestor stops). Never rejects. */
  flush(): Promise<void>;
  /** Stops the retries and ignores later events. */
  dispose(): void;
}

/** Pending requests tracked at most (the IPC registry keeps the same bound). */
const MAX_REQUESTS = 1_000;
/** Failed writes retried this many times per session before giving up until the next change. */
const MAX_ATTEMPTS = 5;
const DEFAULT_RETRY_MS = 1_000;

export function createNeedsAttention(options: NeedsAttentionOptions): NeedsAttention {
  const retryMs = options.retryMs ?? DEFAULT_RETRY_MS;
  /** requestId -> the session it belongs to. */
  const requests = new Map<string, { readonly sessionId: string; readonly hostedSessionId: string }>();
  /** sessionId -> pending request ids. */
  const bySession = new Map<string, Set<string>>();
  /** Value last stored by us (absent = OFF: the runtime cleared every hosted session at start). */
  const stored = new Map<string, boolean>();
  const inflight = new Map<string, Promise<void>>();
  /** The wanted value changed while a write was in flight. */
  const again = new Set<string>();
  /** No row yet: written again when the ingestor reports the session. */
  const waitingRow = new Set<string>();
  const attempts = new Map<string, number>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let disposed = false;

  const wanted = (sessionId: string): boolean => (bySession.get(sessionId)?.size ?? 0) > 0;

  function forgetIfIdle(sessionId: string): void {
    if (wanted(sessionId) || inflight.has(sessionId) || timers.has(sessionId)) return;
    if (!(stored.get(sessionId) ?? false)) {
      stored.delete(sessionId);
      attempts.delete(sessionId);
      waitingRow.delete(sessionId);
    }
  }

  function scheduleRetry(sessionId: string): void {
    const attempt = (attempts.get(sessionId) ?? 0) + 1;
    attempts.set(sessionId, attempt);
    if (attempt > MAX_ATTEMPTS) {
      options.warn('needs_attention_gave_up');
      return;
    }
    if (timers.has(sessionId) || disposed) return;
    const timer = setTimeout(
      () => {
        timers.delete(sessionId);
        sync(sessionId);
      },
      retryMs * 2 ** (attempt - 1),
    );
    (timer as { unref?: () => void }).unref?.();
    timers.set(sessionId, timer);
  }

  function landed(sessionId: string, value: boolean, result: Result<{ applied: boolean }>): void {
    if (result.ok && result.data.applied) {
      stored.set(sessionId, value);
      waitingRow.delete(sessionId);
      attempts.delete(sessionId);
      try {
        options.changed(sessionId);
      } catch {
        options.warn('needs_attention_changed_failed');
      }
      return;
    }
    if (result.ok) {
      // The session's first event is not stored yet: written when the ingestor reports the session.
      waitingRow.add(sessionId);
      return;
    }
    options.warn('needs_attention_write_failed');
    waitingRow.add(sessionId);
    scheduleRetry(sessionId);
  }

  function sync(sessionId: string): void {
    if (disposed) return;
    if (inflight.has(sessionId)) {
      again.add(sessionId);
      return;
    }
    const value = wanted(sessionId);
    if ((stored.get(sessionId) ?? false) === value) {
      waitingRow.delete(sessionId);
      forgetIfIdle(sessionId);
      return;
    }
    let work: Promise<Result<{ readonly applied: boolean }>>;
    try {
      work = options.write(sessionId, value);
    } catch {
      work = Promise.resolve({ ok: false, error: problem('INTERNAL_ERROR') });
    }
    const done = work
      .then(
        (result) => {
          landed(sessionId, value, result);
        },
        () => {
          options.warn('needs_attention_write_failed');
          waitingRow.add(sessionId);
          scheduleRetry(sessionId);
        },
      )
      .finally(() => {
        inflight.delete(sessionId);
        if (again.delete(sessionId)) sync(sessionId);
        else forgetIfIdle(sessionId);
      });
    inflight.set(sessionId, done);
  }

  function add(requestId: string, sessionId: string, hostedSessionId: string): void {
    if (requests.has(requestId)) return;
    if (requests.size >= MAX_REQUESTS) {
      options.warn('needs_attention_limit');
      return;
    }
    requests.set(requestId, { sessionId, hostedSessionId });
    let set = bySession.get(sessionId);
    if (set === undefined) {
      set = new Set();
      bySession.set(sessionId, set);
    }
    set.add(requestId);
    attempts.delete(sessionId);
    sync(sessionId);
  }

  function remove(requestId: string): void {
    const request = requests.get(requestId);
    if (request === undefined) return;
    requests.delete(requestId);
    const set = bySession.get(request.sessionId);
    set?.delete(requestId);
    if (set?.size === 0) bySession.delete(request.sessionId);
    attempts.delete(request.sessionId);
    sync(request.sessionId);
  }

  function dropHosted(hostedSessionId: string): void {
    for (const [requestId, request] of [...requests]) {
      if (request.hostedSessionId === hostedSessionId) remove(requestId);
    }
  }

  return {
    onHostEvent(event) {
      if (disposed) return;
      const m = event.message;
      switch (m.type) {
        case 'interaction':
          add(m.interaction.requestId, m.interaction.sessionId, event.hostedSessionId);
          return;
        case 'interaction_resolved':
          remove(m.resolved.requestId);
          return;
        case 'status':
          if (m.state === 'ended' || m.state === 'stopped') dropHosted(event.hostedSessionId);
          return;
        case 'exited':
        case 'fatal':
          dropHosted(event.hostedSessionId);
          return;
        default:
          return;
      }
    },
    onSessionsIngested(sessionIds) {
      if (disposed || waitingRow.size === 0) return;
      for (const sessionId of sessionIds) {
        if (waitingRow.has(sessionId) && !timers.has(sessionId)) sync(sessionId);
      }
    },
    pending(sessionId) {
      return bySession.get(sessionId)?.size ?? 0;
    },
    async flush() {
      while (inflight.size > 0) {
        await Promise.allSettled([...inflight.values()]);
      }
    },
    dispose() {
      disposed = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
