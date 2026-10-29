// R29 (2026-10-29): a session stopped as a whole from the app ("Parar a sessão") is lifted by itself when the user sends
// a new prompt in it from Claude Code. The human is back in charge there, and the stop was blocking the session forever
// (the user's TechLead session got stuck that way). The prompt comes from the hooks spool (`kind: "prompt"`, `source:
// "hook"`): only Claude Code writes it, after the user submitted the text. Nothing of the prompt is read here.
import type { RedactedEvent } from '@escritorio/core';

import type { IngestService } from '../../ingest/ports.ts';
import type { ControlApi } from './control-api.ts';

export interface PromptResumeDeps {
  readonly control: Pick<ControlApi, 'getState' | 'resumeSession'>;
  readonly ingest: Pick<IngestService, 'onIngested'>;
  readonly warn: (code: string) => void;
}

/** Sessions of the batch whose user sent a prompt (hooks only), in order of first appearance. */
export function promptedSessions(events: readonly RedactedEvent[]): string[] {
  const out: string[] = [];
  for (const e of events) {
    if (e.kind !== 'prompt' || e.source !== 'hook') continue;
    if (!out.includes(e.session_id)) out.push(e.session_id);
  }
  return out;
}

/** Subscribes to the ingest; returns the unsubscribe. */
export function attachPromptResume(deps: PromptResumeDeps): () => void {
  return deps.ingest.onIngested((batch) => {
    let stopped: ReadonlySet<string>;
    try {
      const sessions = promptedSessions(batch.events);
      if (sessions.length === 0) return;
      stopped = new Set(deps.control.getState().stoppedSessions.map((s) => s.sessionId));
      for (const sessionId of sessions) {
        if (!stopped.has(sessionId)) continue;
        void deps.control
          .resumeSession({ sessionId, source: 'prompt' })
          .then((r) => {
            if (!r.ok) deps.warn('prompt_resume_failed');
          })
          .catch(() => {
            deps.warn('prompt_resume_failed');
          });
      }
    } catch {
      deps.warn('prompt_resume_failed');
    }
  });
}
