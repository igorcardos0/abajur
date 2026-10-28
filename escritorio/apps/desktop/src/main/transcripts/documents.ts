// Session documents (SR-045, SR-050): the wall board `<projectDir>\docs\techlead\status.md` and the agent reports
// `<projectDir>\docs\techlead\relatorios\*.md`. Nothing else is ever opened: `projectDir` must be an absolute local
// path (no UNC: a UNC path would make Windows authenticate to a remote host, IG-04), each component below it is
// checked for links/junctions, the real path must stay inside the real `projectDir`, at most 1 MiB is read, the text
// is masked with `redactText` and at most 64 KiB is returned. `relativePath` is always relative.
import fs from 'node:fs';
import path from 'node:path';

import { AGENT_ID_PATTERN, SESSION_ID_PATTERN, problem, type Result } from '@escritorio/contracts';
import { redactText } from '@escritorio/core/redact';

import { checkFile, isLocalAbsolute, realPolicyFs, type PolicyFs } from './path-policy.ts';
import type {
  DocumentOutcome,
  DocumentUnavailableReason,
  SessionDocumentRow,
  SessionDocuments,
  SessionDocumentsOptions,
} from './ports.ts';
import { DOCUMENT_READ_MAX_BYTES, capText, decodeUtf8 } from './text-cap.ts';

const BOARD_RELATIVE = 'docs/techlead/status.md';
const REPORTS_RELATIVE = 'docs/techlead/relatorios';
const MD = ['.md'];
/** Report file name: `<task id>-<agent type>.md` with a conservative alphabet. */
const REPORT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}\.md$/;
const AGENT_TYPE = /^[A-Za-z0-9_-]{1,64}$/;
const TASK_ID = /^O\d+-[A-Z]{2}-\d+[a-z]?(?:\.\d+)?$/;
/** "Onda N de M" at the start of a line (markdown emphasis/heading markers allowed before it). */
const WAVE_LINE = /^(?:[#>*_\-\s]|\*\*)*Onda\s+(\d{1,3})\s+de\s+(\d{1,3})\b/;
const WAVE_SCAN_LINES = 10;
/** Tolerance between the clock of the agent start and the mtime of its report. */
const MTIME_SLACK_MS = 2_000;

type Board = DocumentOutcome<
  SessionDocumentRow & {
    readonly wave: { readonly current: number; readonly total: number } | null;
  }
>;
type Report = DocumentOutcome<
  SessionDocumentRow & { readonly source: 'report_file' | 'last_assistant_message' }
>;

function unavailable(reason: DocumentUnavailableReason): {
  outcome: 'unavailable';
  reason: DocumentUnavailableReason;
} {
  return { outcome: 'unavailable', reason };
}

/** Wave from a strict "Onda N de M" among the first non-empty lines; `null` otherwise. */
export function parseWave(markdown: string): { current: number; total: number } | null {
  let seen = 0;
  for (const raw of markdown.split(/\r?\n/)) {
    if (raw.trim() === '') continue;
    seen += 1;
    if (seen > WAVE_SCAN_LINES) break;
    const match = WAVE_LINE.exec(raw);
    if (match === null) continue;
    const current = Number(match[1]);
    const total = Number(match[2]);
    if (current >= 1 && total >= 1 && current <= total) return { current, total };
    return null;
  }
  return null;
}

interface ReadDoc {
  readonly markdown: string;
  readonly truncated: boolean;
  readonly updatedAt: string;
}

type ReadOutcome = { ok: true; doc: ReadDoc } | { ok: false; reason: DocumentUnavailableReason };

export interface SessionDocumentsInternals {
  readonly fs?: PolicyFs;
}

export function createSessionDocuments(
  options: SessionDocumentsOptions,
  internals: SessionDocumentsInternals = {},
): SessionDocuments {
  const fsx = internals.fs ?? realPolicyFs;
  const queries: SessionDocumentsOptions['queries'] = options.queries;

  function readUnder(projectDir: string, relative: string): ReadOutcome {
    const target = path.win32.join(projectDir, ...relative.split('/'));
    const checked = checkFile(projectDir, target, MD, fsx);
    if (!checked.ok) {
      return { ok: false, reason: checked.reason === 'missing' ? 'no_file' : 'not_allowed' };
    }
    let fd: number;
    try {
      fd = fs.openSync(checked.path, 'r');
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
    try {
      const info = fs.fstatSync(fd);
      if (!info.isFile()) return { ok: false, reason: 'not_allowed' };
      const length = Math.min(info.size, DOCUMENT_READ_MAX_BYTES);
      const buffer = Buffer.alloc(length);
      let read = 0;
      while (read < length) {
        const n = fs.readSync(fd, buffer, read, length - read, read);
        if (n <= 0) break;
        read += n;
      }
      const cutRead = info.size > DOCUMENT_READ_MAX_BYTES;
      const masked = redactText(decodeUtf8(buffer.subarray(0, read), cutRead));
      const capped = capText(masked);
      return {
        ok: true,
        doc: {
          markdown: capped.text,
          truncated: cutRead || capped.truncated,
          updatedAt: new Date(info.mtimeMs).toISOString(),
        },
      };
    } catch {
      return { ok: false, reason: 'unreadable' };
    } finally {
      fs.closeSync(fd);
    }
  }

  async function projectDirOf(
    sessionId: string,
  ): Promise<{ ok: true; dir: string | null } | { ok: false; result: Result<never> }> {
    if (!SESSION_ID_PATTERN.test(sessionId)) {
      return { ok: false, result: { ok: false, error: problem('VALIDATION_FAILED') } };
    }
    const ctx = await queries.getSessionContext({ sessionId });
    if (!ctx.ok) return { ok: false, result: ctx };
    return { ok: true, dir: ctx.data.projectDir };
  }

  /** Report files in `relatorios/` named `*-<agentType>.md`, newest first, mtime >= `since`. */
  function reportCandidates(projectDir: string, agentType: string, since: number): string[] {
    const dir = path.win32.join(projectDir, 'docs', 'techlead', 'relatorios');
    // The folder itself goes through the same policy (no link/junction on the way).
    const probe = checkFile(projectDir, path.win32.join(dir, 'x.md'), MD, fsx);
    if (!probe.ok && probe.reason !== 'missing') return [];
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const suffix = `-${agentType}.md`.toLowerCase();
    const found: { name: string; mtime: number }[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      if (!REPORT_NAME.test(entry.name) || !entry.name.toLowerCase().endsWith(suffix)) continue;
      const checked = checkFile(projectDir, path.win32.join(dir, entry.name), MD, fsx);
      if (!checked.ok || checked.mtimeMs + MTIME_SLACK_MS < since) continue;
      found.push({ name: entry.name, mtime: checked.mtimeMs });
    }
    found.sort((a, b) => b.mtime - a.mtime);
    return found.map((f) => f.name);
  }

  async function fallbackMessage(
    sessionId: string,
    agentId: string | null,
  ): Promise<Result<Report>> {
    const last = await queries.getLastAssistantMessage({ sessionId, agentId });
    if (!last.ok) return last;
    if (last.data === null) return { ok: true, data: unavailable('no_file') };
    const capped = capText(redactText(last.data.text));
    return {
      ok: true,
      data: {
        outcome: 'available',
        relativePath: null,
        markdown: capped.text,
        truncated: capped.truncated,
        updatedAt: last.data.ts,
        source: 'last_assistant_message',
      },
    };
  }

  return {
    async getSessionBoard({ sessionId }): Promise<Result<Board>> {
      const dir = await projectDirOf(sessionId);
      if (!dir.ok) return dir.result;
      if (dir.dir === null) return { ok: true, data: unavailable('session_dir_unknown') };
      if (!isLocalAbsolute(dir.dir)) return { ok: true, data: unavailable('not_allowed') };
      const read = readUnder(dir.dir, BOARD_RELATIVE);
      if (!read.ok) return { ok: true, data: unavailable(read.reason) };
      return {
        ok: true,
        data: {
          outcome: 'available',
          relativePath: BOARD_RELATIVE,
          markdown: read.doc.markdown,
          truncated: read.doc.truncated,
          updatedAt: read.doc.updatedAt,
          wave: parseWave(read.doc.markdown),
        },
      };
    },

    async getAgentReport({ sessionId, agentId }): Promise<Result<Report>> {
      if (agentId !== null && !AGENT_ID_PATTERN.test(agentId)) {
        return { ok: false, error: problem('VALIDATION_FAILED') };
      }
      const dir = await projectDirOf(sessionId);
      if (!dir.ok) return dir.result;
      const agents = await queries.listAgents({ sessionId });
      if (!agents.ok) return agents;
      const agent = agents.data.find((a) => a.agentId === agentId);
      if (agent === undefined) return { ok: false, error: problem('AGENT_NOT_FOUND') };
      const projectDir = dir.dir;
      const agentType = agent.agentType;
      if (
        agentId !== null &&
        projectDir !== null &&
        isLocalAbsolute(projectDir) &&
        agentType !== null &&
        AGENT_TYPE.test(agentType)
      ) {
        let taskId: string | null = null;
        if (queries.getAgentTaskId !== undefined) {
          const task = await queries.getAgentTaskId({ sessionId, agentId });
          if (task.ok && task.data !== null && TASK_ID.test(task.data)) taskId = task.data;
        }
        const names: string[] = [];
        if (taskId !== null) names.push(`${taskId}-${agentType}.md`);
        for (const name of reportCandidates(projectDir, agentType, Date.parse(agent.firstAt))) {
          if (!names.includes(name)) names.push(name);
        }
        for (const name of names) {
          const relative = `${REPORTS_RELATIVE}/${name}`;
          const read = readUnder(projectDir, relative);
          if (!read.ok) continue;
          return {
            ok: true,
            data: {
              outcome: 'available',
              relativePath: relative,
              markdown: read.doc.markdown,
              truncated: read.doc.truncated,
              updatedAt: read.doc.updatedAt,
              source: 'report_file',
            },
          };
        }
      }
      return fallbackMessage(sessionId, agentId);
    },
  };
}
