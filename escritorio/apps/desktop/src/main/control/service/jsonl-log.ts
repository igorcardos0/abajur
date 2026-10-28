// Production log of the control server: `<dataDir>\logs\control.jsonl`, one ControlLogRecord per line (SR-033).
// Each record is rebuilt from the allowlist with type checks, so a caller can never smuggle a body, key or text into
// the file. Writes are asynchronous and serialized; a full queue drops records; a write error is swallowed. Logging
// never delays or changes a response. Size cap 5 MiB with a single rotation (`control.1.jsonl`).
import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

import type { ControlLogRecord, ControlLogSink } from '../shared/ports.ts';

export const LOG_MAX_BYTES = 5 * 1024 * 1024;
const MAX_QUEUED_LINES = 10_000;
const MAX_FIELD_UNITS = 256;

export interface JsonlLog {
  readonly sink: ControlLogSink;
  /** Resolves when everything queued so far is on disk (or dropped). */
  flush(): Promise<void>;
  /** Flushes and stops accepting records. */
  close(): Promise<void>;
}

const CODE = /^[A-Za-z0-9_.:-]{1,64}$/;

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value.slice(0, MAX_FIELD_UNITS) : undefined;
}
function strOrNull(value: unknown): string | null | undefined {
  return value === null ? null : str(value);
}
function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 1000) / 1000 : undefined;
}

/** Copies only the allowlisted fields of a record (never trusts the input object's shape). */
export function sanitizeLogRecord(record: ControlLogRecord): ControlLogRecord {
  const out: Record<string, string | number | null> = {};
  out.ts = str(record.ts) ?? new Date().toISOString();
  out.status = CODE.test(record.status) ? record.status : 'invalid-status';
  const ms = num(record.ms);
  if (ms !== undefined) out.ms = ms;
  for (const key of ['hook_event_name', 'tool_name', 'session_id', 'agent_id'] as const) {
    const value = strOrNull(record[key]);
    if (value !== undefined) out[key] = value;
  }
  const len = num(record.len);
  if (len !== undefined) out.len = len;
  if (typeof record.code === 'string' && CODE.test(record.code)) out.code = record.code;
  return out as unknown as ControlLogRecord;
}

export function createJsonlLog(opts: { file: string; maxBytes?: number }): JsonlLog {
  const file = opts.file;
  const rotated = path.join(path.dirname(file), `${path.basename(file, '.jsonl')}.1.jsonl`);
  const maxBytes = opts.maxBytes ?? LOG_MAX_BYTES;
  let queue: string[] = [];
  let size: number | null = null;
  let chain: Promise<void> = Promise.resolve();
  let scheduled = false;
  let closed = false;

  async function ensureSize(): Promise<number> {
    if (size !== null) return size;
    await mkdir(path.dirname(file), { recursive: true });
    try {
      size = (await stat(file)).size;
    } catch {
      size = 0;
    }
    return size;
  }

  async function writeBatch(lines: string[]): Promise<void> {
    const data = lines.join('');
    const bytes = Buffer.byteLength(data);
    try {
      const current = await ensureSize();
      if (current > 0 && current + bytes > maxBytes) {
        await rm(rotated, { force: true });
        await rename(file, rotated);
        size = 0;
      }
      await appendFile(file, data, 'utf8');
      size = (size ?? 0) + bytes;
    } catch {
      // Logging must never affect the server: drop the batch and re-read the size next time.
      size = null;
    }
  }

  function drain(): void {
    scheduled = false;
    if (queue.length === 0) return;
    const lines = queue;
    queue = [];
    chain = chain.then(() => writeBatch(lines));
  }

  const sink: ControlLogSink = (record) => {
    if (closed) return;
    try {
      if (queue.length >= MAX_QUEUED_LINES) return;
      queue.push(`${JSON.stringify(sanitizeLogRecord(record))}\n`);
      if (!scheduled) {
        scheduled = true;
        setImmediate(drain);
      }
    } catch {
      // never throws into the caller
    }
  };

  async function flush(): Promise<void> {
    drain();
    await chain;
  }

  return {
    sink,
    flush,
    async close() {
      await flush();
      closed = true;
    },
  };
}

/** Fans one record out to several sinks; a throwing sink never stops the others. */
export function teeLogSinks(...sinks: readonly (ControlLogSink | undefined)[]): ControlLogSink {
  const active = sinks.filter((s): s is ControlLogSink => s !== undefined);
  return (record) => {
    for (const s of active) {
      try {
        s(record);
      } catch {
        // ignore
      }
    }
  };
}
