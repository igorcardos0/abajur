// Contract v1.3 (O3-CORR-2.2): `ConnectionState.lastErrorCode` (closed list) and `HOOKS_BINARIES_TAMPERED`. Only
// compatible additions: every v1.2 output stays valid.
import { describe, expect, it } from 'vitest';
import {
  ConnectionStateSchema,
  INGEST_ERROR_CODES,
  IPC_CONTRACT,
  PROBLEM_CATALOG,
  ProblemSchema,
  problem,
  toIngestErrorCode,
} from './ipc.ts';

const TS = '2026-10-28T12:00:00.000Z';
const v12 = {
  ingest: 'live',
  controlServer: 'up',
  hooks: 'installed',
  lastEventAt: TS,
  pendingEvents: 0,
  electronSupport: 'supported',
} as const;

describe('ConnectionState.lastErrorCode (v1.3)', () => {
  it('lists exactly the codes the ingestor produces', () => {
    expect([...INGEST_ERROR_CODES]).toEqual([
      'disk_low',
      'disk_critical',
      'disk_full',
      'io_error',
      'db_integrity_failed',
      'db_backup_failed',
      'db_open_failed',
      'worker_crashed',
    ]);
  });

  it('a v1.2 state (no lastErrorCode) stays valid in the output and the push', () => {
    expect(IPC_CONTRACT.getConnectionState.output.safeParse(v12).success).toBe(true);
    expect(IPC_CONTRACT.onConnectionState.payload.safeParse(v12).success).toBe(true);
  });

  it('accepts every known code and null', () => {
    for (const code of INGEST_ERROR_CODES) {
      expect(ConnectionStateSchema.safeParse({ ...v12, lastErrorCode: code }).success, code).toBe(
        true,
      );
    }
    expect(ConnectionStateSchema.safeParse({ ...v12, lastErrorCode: null }).success).toBe(true);
  });

  it('rejects a free code (AUT-R1-i2): unknown, empty, other case, a path, a number', () => {
    for (const bad of ['disk_exploded', '', 'DISK_FULL', 'C:\\x\\db.sqlite', 'io_error ', 42]) {
      expect(
        ConnectionStateSchema.safeParse({ ...v12, lastErrorCode: bad }).success,
        String(bad),
      ).toBe(false);
    }
  });

  it('toIngestErrorCode keeps known codes and turns anything else into null', () => {
    for (const code of INGEST_ERROR_CODES) expect(toIngestErrorCode(code)).toBe(code);
    for (const bad of [null, undefined, '', 'worker_restarted', 'Disk_full', 7, {}, ['disk_low']]) {
      expect(toIngestErrorCode(bad)).toBeNull();
    }
  });
});

describe('HOOKS_BINARIES_TAMPERED (v1.3, QA-210)', () => {
  it('is a 412 problem with the PT-BR title, valid with a safe detail', () => {
    expect(PROBLEM_CATALOG.HOOKS_BINARIES_TAMPERED).toEqual({
      status: 412,
      title: 'Os programas dos hooks foram alterados',
    });
    const p = problem('HOOKS_BINARIES_TAMPERED', {
      detail: 'Reinstale o Abajur para recuperar os programas originais.',
      errors: [{ path: 'hooks', code: 'SOURCE_HASH_MISMATCH', message: 'cópia do app alterada' }],
    });
    expect(p.type).toBe('urn:escritorio:problem:hooks-binaries-tampered');
    expect(ProblemSchema.safeParse(p).success).toBe(true);
    expect(ProblemSchema.safeParse({ ...p, detail: 'Arquivo C:/x/hook.exe' }).success).toBe(false);
  });
});
