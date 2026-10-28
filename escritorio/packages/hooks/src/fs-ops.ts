import { createHash, randomBytes } from 'node:crypto';
import * as fsp from 'node:fs/promises';

/**
 * The slice of `node:fs/promises` the installer uses, as an injectable object. Production code passes {@link realFs};
 * tests pass wrappers that fail on purpose (atomic write, backup, rollback, race).
 */

export interface FileHandleOps {
  write(data: Uint8Array): Promise<{ bytesWritten: number }>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

export interface StatOps {
  readonly size: number;
  readonly mtimeMs: number;
  isDirectory(): boolean;
  isFile(): boolean;
}

export interface FsOps {
  readFile(path: string): Promise<Uint8Array>;
  /** `flags` as in `fs.open` (`'wx'` = create new, `'r'` = read; a folder can be opened with `'r'` to sync it). */
  open(path: string, flags: string): Promise<FileHandleOps>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  /** Creates the folder and its parents; no error when it exists. */
  mkdir(path: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  stat(path: string): Promise<StatOps>;
}

export const realFs: FsOps = {
  readFile: (path) => fsp.readFile(path),
  open: async (path, flags) => {
    const handle = await fsp.open(path, flags);
    return {
      write: (data) => handle.write(data),
      sync: () => handle.sync(),
      close: () => handle.close(),
    };
  },
  rename: (from, to) => fsp.rename(from, to),
  unlink: (path) => fsp.unlink(path),
  mkdir: async (path) => {
    await fsp.mkdir(path, { recursive: true });
  },
  readdir: (path) => fsp.readdir(path),
  stat: (path) => fsp.stat(path),
};

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function randomSuffix(): string {
  return randomBytes(6).toString('hex');
}

/** Writes all of `data` to the handle (a single `write` may be partial). */
export async function writeFully(handle: FileHandleOps, data: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < data.length) {
    const { bytesWritten } = await handle.write(data.subarray(offset));
    if (bytesWritten <= 0) throw new Error('write made no progress');
    offset += bytesWritten;
  }
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && Buffer.compare(a, b) === 0;
}
