// JSON persistence of the control state (stops + messages) until O2-BE-03c moves it to the database.
// <dir>/state.json is replaced atomically: state.json.tmp -> fsync -> rename -> fsync of the directory (when the
// platform allows it). Content of the file is never logged and never reaches an Error message.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import {
  PersistedControlStateSchema,
  type PersistedControlState,
} from '../domain/persisted-state.ts';
import type { ControlLogSink } from '../shared/ports.ts';

export type LoadOutcome = 'loaded' | 'missing' | 'corrupt_quarantined';

export interface StateFileStore {
  load(): Promise<{ state: PersistedControlState | null; outcome: LoadOutcome }>;
  /**
   * Writes atomically: <dir>/state.json.tmp -> fsync -> rename -> (fsync of the directory when possible).
   * Concurrent calls are serialised and coalesced (the last one wins); the Promise resolves when the given state (or a
   * newer one) is on disk.
   */
  save(state: PersistedControlState): Promise<void>;
}

export interface StateFileStoreOptions {
  readonly dir: string;
  readonly log?: ControlLogSink;
  /** Clock for log timestamps and quarantine names (epoch ms). Default Date.now. */
  readonly now?: () => number;
  /** Test hook: replace file operations (e.g. make `rename` fail to simulate a crash before the swap). */
  readonly ops?: Partial<Pick<typeof fsp, 'rename'>>;
}

/** A state file above this is refused as corrupt (SR-041 style limit; the real file is a few KiB). */
export const MAX_STATE_FILE_BYTES = 32 * 1024 * 1024;
export const STATE_FILE_NAME = 'state.json';
export const STATE_TMP_NAME = 'state.json.tmp';
/** Quarantined files kept per directory; older ones are deleted. */
const QUARANTINE_KEEP = 5;
const RENAME_RETRIES = 6;
const QUARANTINE_NAME = /^state\.corrupt-.+\.json$/;

class StateFileError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = 'StateFileError';
    this.code = code;
  }
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return 'UNKNOWN';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function createStateFileStore(opts: StateFileStoreOptions): StateFileStore {
  const { dir, log } = opts;
  const now = opts.now ?? Date.now;
  const rename = opts.ops?.rename ?? fsp.rename.bind(fsp);
  const file = path.join(dir, STATE_FILE_NAME);
  const tmp = path.join(dir, STATE_TMP_NAME);

  function emit(status: string, extra: { len?: number; code?: string } = {}): void {
    if (!log) return;
    try {
      log({ ts: new Date(now()).toISOString(), status, ...extra });
    } catch {
      // A failing sink must never break persistence.
    }
  }

  async function quarantine(len: number): Promise<{ state: null; outcome: 'corrupt_quarantined' }> {
    const stamp = new Date(now()).toISOString().replace(/[-:.]/g, '');
    let target = path.join(dir, `state.corrupt-${stamp}.json`);
    for (let n = 1; n < 100; n++) {
      try {
        await fsp.stat(target);
      } catch {
        break; // does not exist: free to use
      }
      target = path.join(dir, `state.corrupt-${stamp}-${String(n)}.json`);
    }
    try {
      await rename(file, target);
    } catch (error) {
      // Could not move it aside: the next save replaces it anyway. The state is unusable either way.
      emit('state-quarantine-failed', { len, code: errorCode(error) });
    }
    emit('state-corrupt-quarantined', { len });
    await pruneQuarantine();
    return { state: null, outcome: 'corrupt_quarantined' };
  }

  async function pruneQuarantine(): Promise<void> {
    try {
      const names = (await fsp.readdir(dir)).filter((name) => QUARANTINE_NAME.test(name)).sort();
      for (const name of names.slice(0, Math.max(0, names.length - QUARANTINE_KEEP))) {
        await fsp.rm(path.join(dir, name), { force: true });
      }
    } catch {
      // Best effort.
    }
  }

  async function load(): Promise<{ state: PersistedControlState | null; outcome: LoadOutcome }> {
    try {
      await fsp.mkdir(dir, { recursive: true });
    } catch (error) {
      emit('state-read-failed', { code: errorCode(error) });
      throw new StateFileError(`control state: cannot create directory (${errorCode(error)})`, errorCode(error));
    }

    let size: number;
    let isFile: boolean;
    try {
      const stat = await fsp.stat(file);
      size = stat.size;
      isFile = stat.isFile();
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        emit('state-missing');
        return { state: null, outcome: 'missing' };
      }
      emit('state-read-failed', { code: errorCode(error) });
      throw new StateFileError(`control state: cannot read file (${errorCode(error)})`, errorCode(error));
    }
    if (!isFile || size > MAX_STATE_FILE_BYTES) return quarantine(size);

    let raw: Buffer;
    try {
      raw = await fsp.readFile(file);
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        emit('state-missing');
        return { state: null, outcome: 'missing' };
      }
      emit('state-read-failed', { code: errorCode(error) });
      throw new StateFileError(`control state: cannot read file (${errorCode(error)})`, errorCode(error));
    }
    if (raw.length > MAX_STATE_FILE_BYTES) return quarantine(raw.length);

    let json: unknown;
    try {
      json = JSON.parse(raw.toString('utf8'));
    } catch {
      return quarantine(raw.length);
    }
    const parsed = PersistedControlStateSchema.safeParse(json);
    if (!parsed.success) return quarantine(raw.length);
    emit('state-loaded', { len: raw.length });
    return { state: parsed.data, outcome: 'loaded' };
  }

  async function renameWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(from, to);
        return;
      } catch (error) {
        const code = errorCode(error);
        // Windows: an antivirus or indexer may hold the destination for a moment.
        const transient = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
        if (!transient || attempt >= RENAME_RETRIES) throw error;
        await sleep(15 * 2 ** attempt);
      }
    }
  }

  async function syncDirectory(): Promise<void> {
    try {
      const handle = await fsp.open(dir, 'r');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch {
      // Windows cannot open a directory for fsync; the rename is still atomic.
    }
  }

  async function writeAtomic(json: string): Promise<void> {
    await fsp.mkdir(dir, { recursive: true });
    try {
      const handle = await fsp.open(tmp, 'w');
      try {
        await handle.writeFile(json, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await renameWithRetry(tmp, file);
    } catch (error) {
      await fsp.rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
    await syncDirectory();
  }

  // --- save: one writer at a time, newest state wins ---------------------------------------------------------------
  interface Waiter {
    readonly resolve: () => void;
    readonly reject: (error: unknown) => void;
  }
  let pending: { json: string; waiters: Waiter[] } | null = null;
  let draining = false;

  async function drain(): Promise<void> {
    draining = true;
    try {
      while (pending) {
        const job = pending;
        pending = null;
        try {
          await writeAtomic(job.json);
          for (const waiter of job.waiters) waiter.resolve();
        } catch (error) {
          const code = errorCode(error);
          emit('state-save-failed', { code });
          const failure = new StateFileError(`control state: save failed (${code})`, code);
          for (const waiter of job.waiters) waiter.reject(failure);
        }
      }
    } finally {
      draining = false;
    }
  }

  function save(state: PersistedControlState): Promise<void> {
    let json: string;
    try {
      // Never write something the loader would refuse (it would be quarantined and the stops lost on next start).
      const checked = PersistedControlStateSchema.safeParse(state);
      if (!checked.success) throw new StateFileError('control state: refusing to save an invalid state', 'INVALID_STATE');
      json = JSON.stringify(checked.data);
      if (Buffer.byteLength(json, 'utf8') > MAX_STATE_FILE_BYTES) {
        throw new StateFileError('control state: state too large to save', 'TOO_LARGE');
      }
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new StateFileError('control state: save failed', 'UNKNOWN'));
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject };
      if (pending) {
        pending.json = json;
        pending.waiters.push(waiter);
      } else {
        pending = { json, waiters: [waiter] };
      }
      if (!draining) void drain();
    });
  }

  return { load, save };
}
