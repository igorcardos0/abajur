import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createUuidV7Generator } from '@escritorio/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ControlState } from '../domain/control-state.ts';
import type { PersistedControlState } from '../domain/persisted-state.ts';
import type { ControlLogRecord } from '../shared/ports.ts';
import { MAX_STATE_FILE_BYTES, createStateFileStore } from './state-file.ts';

const T0 = 1_800_000_000_000;
const SECRET = 'segredo-que-nunca-pode-aparecer-em-log';

let root: string;
let dir: string;

beforeEach(async () => {
  root = await fsp.mkdtemp(path.join(tmpdir(), 'escritorio-state-'));
  dir = path.join(root, 'control');
});

afterEach(async () => {
  await fsp.rm(root, { recursive: true, force: true });
});

/** A valid state with `stops` stopped agents and one queued message that carries SECRET. */
function stateWith(stops: number, withSecret = false): PersistedControlState {
  const clock = { t: T0 };
  const state = new ControlState({
    now: () => clock.t,
    newId: createUuidV7Generator({ now: () => clock.t }),
  });
  for (let i = 0; i < stops; i++)
    state.stop({ sessionId: 'session-aaaaaaaa', agentId: `agent-${String(i)}` });
  if (withSecret) state.enqueueMessage({ sessionId: 'session-aaaaaaaa', agentId: null }, SECRET);
  return state.toPersisted();
}

async function readState(): Promise<unknown> {
  return JSON.parse(await fsp.readFile(path.join(dir, 'state.json'), 'utf8'));
}

async function names(): Promise<string[]> {
  return (await fsp.readdir(dir)).sort();
}

function logCollector(): { records: ControlLogRecord[]; sink: (r: ControlLogRecord) => void } {
  const records: ControlLogRecord[] = [];
  return { records, sink: (r) => records.push(r) };
}

describe('state file store: load', () => {
  it('reports a missing file and creates the directory', async () => {
    const store = createStateFileStore({ dir });
    expect(await store.load()).toEqual({ state: null, outcome: 'missing' });
    expect((await fsp.stat(dir)).isDirectory()).toBe(true);
  });

  it('round trips a state', async () => {
    const store = createStateFileStore({ dir });
    const state = stateWith(3, true);
    await store.save(state);
    expect(await store.load()).toEqual({ state, outcome: 'loaded' });
    expect(await names()).toEqual(['state.json']); // no tmp left behind
  });

  it('a second store instance reads what the first wrote (restart)', async () => {
    await createStateFileStore({ dir }).save(stateWith(2));
    const loaded = await createStateFileStore({ dir }).load();
    expect(loaded.outcome).toBe('loaded');
    expect(loaded.state?.stops).toHaveLength(2);
  });

  it('loads a version 1 file (before sessionStops) without loss and rewrites it as the current version', async () => {
    const v2 = stateWith(2, true);
    const v1 = { schema_version: 1, stops: v2.stops, messages: v2.messages };
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'state.json'), JSON.stringify(v1), 'utf8');
    const store = createStateFileStore({ dir });
    const loaded = await store.load();
    expect(loaded).toEqual({ state: { ...v2, sessionStops: [] }, outcome: 'loaded' });
    if (loaded.state === null) throw new Error('not loaded');
    const reloaded = new ControlState({
      now: () => T0,
      newId: createUuidV7Generator({ now: () => T0 }),
      initial: loaded.state,
    });
    expect(reloaded.isStopped({ sessionId: 'session-aaaaaaaa', agentId: 'agent-1' })).toBe(true);
    expect(reloaded.snapshot().messages.filter((m) => m.status === 'queued')).toHaveLength(1);
    await store.save(reloaded.toPersisted());
    expect(await readState()).toMatchObject({ schema_version: 2, sessionStops: [] });
  });

  it('a stop of a whole session survives a restart of the store', async () => {
    const state = new ControlState({
      now: () => T0,
      newId: createUuidV7Generator({ now: () => T0 }),
    });
    state.stopSession('session-aaaaaaaa');
    await createStateFileStore({ dir }).save(state.toPersisted());
    const loaded = await createStateFileStore({ dir }).load();
    if (loaded.state === null) throw new Error('not loaded');
    const reloaded = new ControlState({
      now: () => T0,
      newId: createUuidV7Generator({ now: () => T0 }),
      initial: loaded.state,
    });
    expect(
      reloaded.isStopped({ sessionId: 'session-aaaaaaaa', agentId: 'agent-nunca-visto' }),
    ).toBe(true);
  });

  it('ignores a stray tmp file left by a crash', async () => {
    const store = createStateFileStore({ dir });
    await store.save(stateWith(1));
    await fsp.writeFile(path.join(dir, 'state.json.tmp'), '{"half written', 'utf8');
    const loaded = await store.load();
    expect(loaded.outcome).toBe('loaded');
    expect(loaded.state?.stops).toHaveLength(1);
  });
});

describe('state file store: corrupt files (quarantine)', () => {
  const corrupt: [string, string | Buffer][] = [
    ['invalid JSON', '{"schema_version":1,'],
    ['empty file', ''],
    ['not an object', '[1,2,3]'],
    [
      'wrong schema_version',
      JSON.stringify({ schema_version: 3, stops: [], sessionStops: [], messages: [] }),
    ],
    [
      'version 2 without sessionStops',
      JSON.stringify({ schema_version: 2, stops: [], messages: [] }),
    ],
    [
      'extra key (strict)',
      JSON.stringify({ schema_version: 1, stops: [], messages: [], extra: true }),
    ],
    [
      'invalid session id',
      JSON.stringify({
        schema_version: 1,
        stops: [{ sessionId: 'x', agentId: null, stoppedAt: '2026-01-01T00:00:00.000Z' }],
        messages: [],
      }),
    ],
    ['binary garbage', Buffer.from([0xff, 0xfe, 0x00, 0x01, 0x80])],
  ];

  it.each(corrupt)('quarantines: %s', async (_name, content) => {
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'state.json'), content);
    const { records, sink } = logCollector();
    const store = createStateFileStore({ dir, log: sink, now: () => T0 });
    expect(await store.load()).toEqual({ state: null, outcome: 'corrupt_quarantined' });

    const files = await names();
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^state\.corrupt-20\d{6}T\d{9}Z\.json$/);
    // evidence preserved byte for byte
    expect(await fsp.readFile(path.join(dir, files[0] ?? ''))).toEqual(Buffer.from(content));
    expect(records.map((r) => r.status)).toContain('state-corrupt-quarantined');
    // the next start sees no file and the next save works
    expect((await store.load()).outcome).toBe('missing');
    await store.save(stateWith(1));
    expect((await store.load()).outcome).toBe('loaded');
  });

  it('refuses a file above 32 MiB without parsing it', async () => {
    await fsp.mkdir(dir, { recursive: true });
    const handle = await fsp.open(path.join(dir, 'state.json'), 'w');
    await handle.truncate(MAX_STATE_FILE_BYTES + 1); // sparse
    await handle.close();
    const store = createStateFileStore({ dir, now: () => T0 });
    expect(await store.load()).toEqual({ state: null, outcome: 'corrupt_quarantined' });
    expect((await names()).filter((n) => n.startsWith('state.corrupt-'))).toHaveLength(1);
  });

  it('treats a directory named state.json as corrupt', async () => {
    await fsp.mkdir(path.join(dir, 'state.json'), { recursive: true });
    const store = createStateFileStore({ dir, now: () => T0 });
    expect((await store.load()).outcome).toBe('corrupt_quarantined');
  });

  it('never logs the content of the file', async () => {
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'state.json'), `{"stops":"${SECRET}"`, 'utf8');
    const { records, sink } = logCollector();
    await createStateFileStore({ dir, log: sink }).load();
    expect(records.length).toBeGreaterThan(0);
    expect(JSON.stringify(records)).not.toContain(SECRET);
    for (const r of records)
      expect(Object.keys(r).every((k) => ['ts', 'status', 'len', 'code'].includes(k))).toBe(true);
  });

  it('keeps at most 5 quarantined files, newest first', async () => {
    let now = T0;
    const store = createStateFileStore({ dir, now: () => now });
    for (let i = 0; i < 8; i++) {
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(path.join(dir, 'state.json'), `bad ${String(i)}`, 'utf8');
      now += 1000;
      await store.load();
    }
    const files = (await names()).filter((n) => n.startsWith('state.corrupt-'));
    expect(files).toHaveLength(5);
    const contents = await Promise.all(files.map((f) => fsp.readFile(path.join(dir, f), 'utf8')));
    expect(contents).toEqual(['bad 3', 'bad 4', 'bad 5', 'bad 6', 'bad 7']);
  });

  it('gives distinct names when two files are quarantined in the same millisecond', async () => {
    const store = createStateFileStore({ dir, now: () => T0 });
    for (let i = 0; i < 3; i++) {
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(path.join(dir, 'state.json'), `bad ${String(i)}`, 'utf8');
      await store.load();
    }
    expect((await names()).filter((n) => n.startsWith('state.corrupt-'))).toHaveLength(3);
  });
});

describe('state file store: save', () => {
  it('100 saves without await: every promise resolves, the file is the last state and valid JSON', async () => {
    let renames = 0;
    const store = createStateFileStore({
      dir,
      ops: {
        rename: async (from, to) => {
          renames++;
          await fsp.rename(from, to);
        },
      },
    });
    const states = Array.from({ length: 100 }, (_, i) => stateWith((i % 7) + 1, i === 99));
    const results = await Promise.allSettled(states.map((s) => store.save(s)));
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await readState()).toEqual(states[99]);
    expect(await names()).toEqual(['state.json']);
    expect(renames).toBeLessThanOrEqual(3); // coalesced: first write + the newest pending one
    expect((await store.load()).state).toEqual(states[99]);
  });

  it('a save that resolves means that state (or a newer one) is on disk', async () => {
    const store = createStateFileStore({ dir });
    const a = stateWith(1);
    const b = stateWith(2);
    const pa = store.save(a);
    const pb = store.save(b);
    await pa;
    const onDisk = (await readState()) as PersistedControlState;
    expect([1, 2]).toContain(onDisk.stops.length);
    await pb;
    expect(await readState()).toEqual(b);
  });

  it('keeps writing after a failed save', async () => {
    let fail = true;
    const store = createStateFileStore({
      dir,
      ops: {
        rename: async (from, to) => {
          if (fail) throw Object.assign(new Error(`boom ${SECRET}`), { code: 'EIO' });
          await fsp.rename(from, to);
        },
      },
    });
    await expect(store.save(stateWith(1))).rejects.toThrow(/save failed \(EIO\)/);
    fail = false;
    await store.save(stateWith(2));
    expect(((await readState()) as PersistedControlState).stops).toHaveLength(2);
  });

  it('retries a transient EPERM/EBUSY on rename (antivirus, indexer)', async () => {
    let attempts = 0;
    const store = createStateFileStore({
      dir,
      ops: {
        rename: async (from, to) => {
          attempts++;
          if (attempts <= 2)
            throw Object.assign(new Error('busy'), { code: attempts === 1 ? 'EPERM' : 'EBUSY' });
          await fsp.rename(from, to);
        },
      },
    });
    await store.save(stateWith(1));
    expect(attempts).toBe(3);
    expect((await store.load()).outcome).toBe('loaded');
  });

  it('refuses to save an invalid state and leaves the file alone', async () => {
    const store = createStateFileStore({ dir });
    const good = stateWith(1);
    await store.save(good);
    const bad = {
      ...good,
      stops: [{ sessionId: 'x', agentId: null, stoppedAt: 'nope' }],
    } as PersistedControlState;
    await expect(store.save(bad)).rejects.toThrow(/invalid state/);
    expect(await readState()).toEqual(good);
  });

  it('crash between the tmp file and the rename: the previous state.json is still valid', async () => {
    const previous = stateWith(1);
    await createStateFileStore({ dir }).save(previous);

    // "Process dies" right before the rename: the new content only exists in state.json.tmp.
    const crashing = createStateFileStore({
      dir,
      ops: {
        rename: () => Promise.reject(Object.assign(new Error('killed'), { code: 'ECRASH' })),
      },
    });
    await expect(crashing.save(stateWith(5, true))).rejects.toThrow();
    expect(await readState()).toEqual(previous);

    // Simulate the kill leaving a half-written tmp behind, then restart.
    await fsp.writeFile(path.join(dir, 'state.json.tmp'), '{"schema_version":1,"sto', 'utf8');
    const restarted = createStateFileStore({ dir });
    expect(await restarted.load()).toEqual({ state: previous, outcome: 'loaded' });

    // The next save replaces the stray tmp and lands.
    const next = stateWith(2);
    await restarted.save(next);
    expect(await names()).toEqual(['state.json']);
    expect(await readState()).toEqual(next);
  });

  it('creates the directory on the first save', async () => {
    const nested = path.join(root, 'a', 'b', 'control');
    await createStateFileStore({ dir: nested }).save(stateWith(1));
    expect((await fsp.stat(path.join(nested, 'state.json'))).isFile()).toBe(true);
  });

  it('the error of a failed save carries a code, not the content', async () => {
    const store = createStateFileStore({
      dir,
      ops: { rename: () => Promise.reject(Object.assign(new Error(SECRET), { code: 'EACCES_X' })) },
    });
    const error = await store.save(stateWith(1, true)).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain(SECRET);
    expect((error as Error).stack ?? '').not.toContain(SECRET);
  });

  it('log records of a failed save have only the allowlisted fields', async () => {
    const { records, sink } = logCollector();
    const store = createStateFileStore({
      dir,
      log: sink,
      ops: { rename: () => Promise.reject(Object.assign(new Error(SECRET), { code: 'EIO' })) },
    });
    await store.save(stateWith(1, true)).catch(() => undefined);
    expect(records).toEqual([
      expect.objectContaining({ status: 'state-save-failed', code: 'EIO' }),
    ]);
    expect(JSON.stringify(records)).not.toContain(SECRET);
  });
});
