import { basename, dirname, join } from 'node:path';

import { errnoCode, HooksInstallError, type HooksErrorCode } from './errors.ts';
import { randomSuffix, realFs, writeFully, type FsOps } from './fs-ops.ts';

/**
 * Atomic file replacement (SR-013, HI-01).
 *
 * temp file in the SAME folder -> write -> fsync -> close -> rename over the original (retrying EPERM/EBUSY, which
 * antivirus and indexers cause on Windows) -> best-effort fsync of the folder. On any failure the temp file is
 * removed and the original is left untouched, so the file is always the old one or the new one.
 */

/** New attempts after the first `rename` failure (SR-013: up to 10). */
export const RENAME_MAX_RETRIES = 10;
/** Total time the retries may take (SR-013: <= 2 s). */
export const RENAME_BUDGET_MS = 2000;
const RETRY_DELAYS_MS = [10, 20, 40, 80, 160, 200, 200, 200, 200, 200];
const RETRYABLE = new Set(['EPERM', 'EBUSY']);

export interface AtomicWriteOptions {
  readonly fs?: FsOps;
  /** Error code used when the write fails. */
  readonly errorCode?: HooksErrorCode;
  /** Injectable for tests (default: real timers). */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Injectable monotonic clock in ms (default: `performance.now`). */
  readonly clock?: () => number;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export function tempPathFor(target: string): string {
  return join(dirname(target), `.${basename(target)}.escritorio-${randomSuffix()}.tmp`);
}

async function syncFolder(fs: FsOps, folder: string): Promise<void> {
  // Opening a folder is not supported everywhere (Windows refuses it): "when possible".
  try {
    const handle = await fs.open(folder, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close().catch(() => undefined);
    }
  } catch {
    /* best effort */
  }
}

export async function atomicWriteFile(
  target: string,
  data: Uint8Array,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const fs = options.fs ?? realFs;
  const sleep = options.sleep ?? defaultSleep;
  const clock = options.clock ?? (() => performance.now());
  const code = options.errorCode ?? 'WRITE_FAILED';
  const temp = tempPathFor(target);

  let tempCreated = false;
  try {
    const handle = await fs.open(temp, 'wx');
    tempCreated = true;
    try {
      await writeFully(handle, data);
      await handle.sync();
    } finally {
      await handle.close();
    }

    const started = clock();
    for (let retry = 0; ; retry++) {
      try {
        await fs.rename(temp, target);
        break;
      } catch (error) {
        const delay = RETRY_DELAYS_MS[retry];
        const outOfTime = clock() - started + (delay ?? 0) > RENAME_BUDGET_MS;
        const retryable = RETRYABLE.has(errnoCode(error) ?? '');
        if (!retryable || retry >= RENAME_MAX_RETRIES || delay === undefined || outOfTime)
          throw error;
        await sleep(delay);
      }
    }
    tempCreated = false;
  } catch (error) {
    if (tempCreated) await fs.unlink(temp).catch(() => undefined);
    throw new HooksInstallError(
      code,
      'could not write the file atomically; the original was left untouched',
      {
        path: target,
        cause: error,
      },
    );
  }
  await syncFolder(fs, dirname(target));
}
