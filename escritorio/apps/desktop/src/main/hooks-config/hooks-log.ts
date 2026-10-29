// USO-01 / USO-12: a log of what the main did to the hooks configuration on its own (the start-up reconcile), in
// `<dataDir>\logs\hooks.jsonl`. Codes only: never a path, never the content of `escritorio-hook.json` or of the user's
// `settings.json`. Append, at most HOOKS_LOG_MAX_BYTES with one rotation (`hooks.1.jsonl`); it never throws (a log that
// cannot be written must not stop the app).
import { appendFile, mkdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';

export const HOOKS_LOG_FILE = 'hooks.jsonl';
export const HOOKS_LOG_ROTATED_FILE = 'hooks.1.jsonl';
export const HOOKS_LOG_MAX_BYTES = 1024 * 1024;

/** Only stable codes: `[a-z0-9_]{1,64}`. Anything else is dropped from the line. */
const CODE = /^[a-z0-9_]{1,64}$/;

export interface HooksLogEntry {
  readonly event: 'hooks_config_reconcile';
  readonly outcome: string;
  readonly previous?: string;
}

export async function appendHooksLog(
  dataDir: string,
  entry: HooksLogEntry,
  now: () => Date = () => new Date(),
): Promise<void> {
  try {
    const record: Record<string, string> = { ts: now().toISOString(), event: entry.event };
    if (CODE.test(entry.outcome)) record.outcome = entry.outcome;
    if (entry.previous !== undefined && CODE.test(entry.previous)) record.previous = entry.previous;
    const line = `${JSON.stringify(record)}\n`;
    const dir = path.join(dataDir, 'logs');
    const file = path.join(dir, HOOKS_LOG_FILE);
    await mkdir(dir, { recursive: true });
    const size = await stat(file).then(
      (s) => s.size,
      () => 0,
    );
    if (size + Buffer.byteLength(line) > HOOKS_LOG_MAX_BYTES) {
      await rename(file, path.join(dir, HOOKS_LOG_ROTATED_FILE));
    }
    await appendFile(file, line, 'utf8');
  } catch {
    /* never throws */
  }
}
