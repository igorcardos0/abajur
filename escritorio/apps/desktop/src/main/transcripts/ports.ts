// Integration port of the transcript reader and of the session documents (O2-BE-03c). Written by lead-backend #6 as the
// seam between the fronts; implemented by `backend-dados-cache` (transcripts/**), consumed by the IPC layer
// (`backend-api`) and wired by the runtime composition (`backend-async-integracoes`). Add optional members only.
import type { NormalizedEvent, Result, Unsubscribe } from '@escritorio/contracts';

import type { DataQueries, SubmitOrigin } from '../ingest/ports.ts';

/** Masked Markdown read from the session folder (SR-045/SR-050): at most 1 MiB read, at most 64 KiB returned. */
export interface SessionDocumentRow {
  /** Relative to the project folder (`docs/techlead/status.md`), never absolute; `null` = not from a file. */
  readonly relativePath: string | null;
  readonly markdown: string;
  readonly truncated: boolean;
  /** mtime of the file (or `ts` of the event), ISO UTC. */
  readonly updatedAt: string;
}

export type DocumentUnavailableReason =
  'no_file' | 'session_dir_unknown' | 'not_allowed' | 'unreadable';

export type DocumentOutcome<T> =
  | ({ readonly outcome: 'available' } & T)
  | { readonly outcome: 'unavailable'; readonly reason: DocumentUnavailableReason };

export interface SessionDocuments {
  /** `<projectDir>/docs/techlead/status.md` plus the wave parsed from a strict "Onda N de M" header (L-02). */
  getSessionBoard(input: { sessionId: string }): Promise<
    Result<
      DocumentOutcome<
        SessionDocumentRow & {
          readonly wave: { readonly current: number; readonly total: number } | null;
        }
      >
    >
  >;
  /**
   * The report file in `<projectDir>/docs/techlead/relatorios/*.md` matched to the agent (by task id / agent type),
   * else the `last_assistant_message` of its `SubagentStop`. `source` says which one.
   */
  getAgentReport(input: {
    sessionId: string;
    agentId: string | null;
  }): Promise<
    Result<
      DocumentOutcome<
        SessionDocumentRow & { readonly source: 'report_file' | 'last_assistant_message' }
      >
    >
  >;
}

export interface TranscriptReader {
  /**
   * Looks at freshly ingested events for `transcript_path` / `agent_transcript_path` (SR-044: only real paths inside
   * `<claude config dir>\projects\`), tails those files with a persisted checkpoint and submits the derived `usage`
   * events (tokens per message, `parent_agent_id` from `agent-<id>.meta.json`, spike §h) with origin `transcript`.
   */
  observe(events: readonly NormalizedEvent[]): void;
  start(): Promise<void>;
  stop(): Promise<void>;
  onError(listener: (code: string) => void): Unsubscribe;
}

export interface TranscriptReaderOptions {
  /** `CLAUDE_CONFIG_DIR` or `%USERPROFILE%\.claude` (production); a temporary folder in tests. Read-only, never written. */
  readonly claudeConfigDir: string;
  /**
   * Where the reader keeps its checkpoints (`<dataDir>\transcripts\checkpoints.json`) and the set of files it follows
   * (`followed.json`, QA-240: a file learned in a previous run is followed again at start).
   */
  readonly dataDir: string;
  readonly submit: (events: readonly unknown[], origin: SubmitOrigin) => void;
  /**
   * QA-240: like `submit`, and resolves `true` once the ingestor committed the events (or dropped them as invalid for
   * good), `false` when they were not stored. When present the reader moves its checkpoint past a read only after
   * `true` (on `false` it reads those bytes again); without it a submitted read counts as stored at once. The runtime
   * passes `IngestService.submitAndConfirm`.
   */
  readonly submitAndConfirm?: (events: readonly unknown[], origin: SubmitOrigin) => Promise<boolean>;
  readonly warn?: (code: string) => void;
  readonly now?: () => number;
}

export interface SessionDocumentsOptions {
  readonly queries: Pick<
    DataQueries,
    'getSessionContext' | 'listAgents' | 'getLastAssistantMessage' | 'getAgentTaskId'
  >;
  readonly now?: () => number;
}
