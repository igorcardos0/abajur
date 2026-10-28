// SEC-054 (O3-CORR ciclo 2, SR-129): `saveSnapshot` fails closed at runtime for a state that `createSnapshot` did not
// produce (a cast compiles only with `as unknown as RedactedState`, and is refused with NOT_REDACTED). Also pins the
// type side of the other write APIs: raw text for the session title and raw output of the reprocess do not compile.
import type { RedactedState } from '@escritorio/core';
import { createOfficeState, createSnapshot } from '@escritorio/core';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type EscritorioDb } from '../client.ts';
import { counterIds, ingestTrusted, makeEvent, sessionId } from '../ingest/test-utils.ts';
import type { RedactFn } from '../reprocess/reprocess.ts';
import { RepoError } from './errors.ts';
import type { LiveStateChange, RegisterSessionInput } from './sessions.ts';
import { listSnapshots, saveSnapshot } from './snapshots.ts';

const opened: EscritorioDb[] = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

function seeded(): { db: EscritorioDb; anchor: number } {
  const db = openDatabase({ path: ':memory:' });
  opened.push(db);
  ingestTrusted(db, [makeEvent({ session: 1, n: 1 })], {
    newId: counterIds(),
    now: () => 1_800_000_000_000,
  });
  const anchor = db.sqlite.prepare('SELECT max(seq) FROM events').pluck().get() as number;
  return { db, anchor };
}

describe('saveSnapshot runtime check (SEC-054)', () => {
  it('a cast state is refused with NOT_REDACTED and nothing is written', () => {
    const { db, anchor } = seeded();
    const cast = { texto: 'password=EXEMPLOFALSO' } as unknown as RedactedState;
    let code = 'NO_ERROR';
    try {
      saveSnapshot(db, {
        sessionId: sessionId(1),
        anchorSeq: anchor,
        stateVersion: 1,
        state: cast,
      });
    } catch (error) {
      if (error instanceof RepoError) code = error.code;
    }
    expect(code).toBe('NOT_REDACTED');
    expect(listSnapshots(db, { sessionId: sessionId(1), withState: false }).items).toHaveLength(0);
  });

  it('a state made by createSnapshot is stored', () => {
    const { db, anchor } = seeded();
    const state = createSnapshot(createOfficeState());
    saveSnapshot(db, { sessionId: sessionId(1), anchorSeq: anchor, stateVersion: 1, state });
    expect(listSnapshots(db, { sessionId: sessionId(1), withState: false }).items).toHaveLength(1);
  });
});

describe('type barrier of the other writers (SEC-054)', () => {
  it('raw title, project dir and reprocess output do not compile', () => {
    const raw = 'password=EXEMPLOFALSO';
    // @ts-expect-error SR-051: registerSession takes only RedactedString
    const input: RegisterSessionInput = { sessionId: sessionId(2), projectDir: raw, title: raw };
    // @ts-expect-error SR-051: setSessionLiveState takes only RedactedString
    const change: LiveStateChange = { title: raw };
    // @ts-expect-error SR-051: the reprocess redact must return branded values
    const redact: RedactFn = () => ({ target: raw, payload: { t: raw } });
    expect([input, change, redact]).toHaveLength(3);
  });
});
