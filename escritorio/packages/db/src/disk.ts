import { statfsSync } from 'node:fs';
import { dirname } from 'node:path';

/*
 * Free-disk levels of the data folder (SR-126, DB-05). The ingestion itself never looks at the disk: the caller
 * (the main process, once per batch or on a timer) asks {@link diskSpaceLevel} and acts on the answer:
 *  - 'low'      (< 2 GiB free): warn in the UI;
 *  - 'critical' (< 500 MiB free): pass `metadataOnly: true` to `ingestBatch` (payloads are not stored) and notify.
 */

export const DISK_LOW_BYTES = 2 * 1024 * 1024 * 1024;
export const DISK_CRITICAL_BYTES = 500 * 1024 * 1024;

export type DiskLevel = 'ok' | 'low' | 'critical';

export interface DiskStatus {
  readonly level: DiskLevel;
  /** Free bytes available to this user on the volume of the database file; `null` when it could not be read. */
  readonly freeBytes: number | null;
}

export interface DiskOptions {
  /** Test seam: bytes free instead of the real `statfs`. */
  readonly freeBytes?: () => number;
}

export function levelOf(freeBytes: number): DiskLevel {
  if (freeBytes < DISK_CRITICAL_BYTES) return 'critical';
  if (freeBytes < DISK_LOW_BYTES) return 'low';
  return 'ok';
}

/** Level of the volume that holds `databasePath`. A volume that cannot be read reports `ok` with `freeBytes: null`. */
export function diskSpaceLevel(databasePath: string, options: DiskOptions = {}): DiskStatus {
  try {
    const free =
      options.freeBytes?.() ?? (() => {
        const stats = statfsSync(dirname(databasePath));
        return stats.bavail * stats.bsize;
      })();
    return { level: levelOf(free), freeBytes: free };
  } catch {
    return { level: 'ok', freeBytes: null };
  }
}
