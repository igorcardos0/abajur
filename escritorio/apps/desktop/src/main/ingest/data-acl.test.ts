// SR-012 wiring of the ingestor (O2-BE-03d.2): the guard runs right after `ensureDataDirs` on the root and the spool,
// on the main thread in worker mode and inside the engine in inline mode; with the real guard the folders end up with a
// protected DACL and the REAL native hook (escritorio-hook.exe observe, same user, Medium) still writes to the spool.
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  getDataAclFindings,
  resetDataAclFindings,
  type DataAclFinding,
  type DataAclGuard,
  type DataDirTarget,
} from '../secrets/data-acl.ts';
import { parseSddl, readSddlByIcacls } from '../secrets/win-security.ts';
import { InlineIngestService, WorkerIngestService } from './service.ts';
import {
  pinnedHookExe,
  HOOK_FIXTURES,
  WORKER_ENTRY,
  dbCounts,
  removeDir,
  tempDir,
  until,
} from './test-support.ts';

const dirs: string[] = [];
const services: (InlineIngestService | WorkerIngestService)[] = [];
beforeEach(() => {
  resetDataAclFindings();
});
afterEach(async () => {
  for (const s of services.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

/** Records each call and whether the spool already existed when the guard ran (= after ensureDataDirs). */
function fakeGuard(): DataAclGuard & {
  calls: { targets: DataDirTarget[]; spoolExisted: boolean }[];
} {
  const guard = {
    calls: [] as { targets: DataDirTarget[]; spoolExisted: boolean }[],
    secure(
      targets: readonly DataDirTarget[],
      warn?: (code: string) => void,
    ): Promise<readonly DataAclFinding[]> {
      const spool = targets.find((t) => t.role === 'spool');
      guard.calls.push({
        targets: [...targets],
        spoolExisted: spool !== undefined && fs.existsSync(spool.path),
      });
      warn?.('data_acl_broad');
      return Promise.resolve(
        targets.map((t) => ({
          role: t.role,
          status: 'broad',
          sids: ['S-1-5-32-545'],
          protected: false,
          checkedAt: 0,
        })),
      );
    },
  };
  return guard;
}

function inline(dataDir: string, dataAcl?: DataAclGuard | null) {
  const warnings: string[] = [];
  const service = new InlineIngestService(
    {
      dataDir,
      databasePath: path.join(dataDir, 'escritorio.db'),
      mode: 'inline',
      warn: (c) => warnings.push(c),
    },
    {
      engine: { watch: false, tuning: { scanIntervalMs: 20, batchWindowMs: 10 } },
      ...(dataAcl === undefined ? {} : { dataAcl }),
    },
  );
  services.push(service);
  return { service, warnings };
}

function worker(dataDir: string, dataAcl?: DataAclGuard | null) {
  const warnings: string[] = [];
  const service = new WorkerIngestService(
    {
      dataDir,
      databasePath: path.join(dataDir, 'escritorio.db'),
      mode: 'worker',
      workerPath: WORKER_ENTRY,
      warn: (c) => warnings.push(c),
    },
    dataAcl === undefined ? {} : { dataAcl },
  );
  services.push(service);
  return { service, warnings };
}

async function expectProtected(target: string): Promise<void> {
  const sddl = await readSddlByIcacls(target);
  const dacl = sddl === null ? undefined : parseSddl(sddl)?.dacl;
  if (dacl === undefined || dacl === 'null') throw new Error('no DACL');
  expect(dacl.flags).toContain('P');
  expect(dacl.aces).toHaveLength(3);
  expect(dacl.aces.map((a) => a.sid)).toEqual(expect.arrayContaining(['S-1-5-18', 'S-1-5-32-544']));
  for (const sid of ['S-1-1-0', 'S-1-5-32-545', 'S-1-5-11', 'S-1-5-32-546']) {
    expect(dacl.aces.some((a) => a.sid === sid)).toBe(false);
  }
}

describe('ingestor → SR-012 guard', { timeout: 60_000 }, () => {
  it('inline: the engine calls the guard once, after ensureDataDirs, with [root, spool]; broad is a code, not a crash', async () => {
    const dataDir = tempDir('acl-inline');
    dirs.push(dataDir);
    const guard = fakeGuard();
    const { service, warnings } = inline(dataDir, guard);
    await service.start();
    expect(guard.calls).toEqual([
      {
        targets: [
          { role: 'root', path: dataDir },
          { role: 'spool', path: path.join(dataDir, 'spool') },
        ],
        spoolExisted: true,
      },
    ]);
    expect(warnings).toContain('data_acl_broad');
    expect(service.stats().counters.data_acl_broad).toBe(1);
    expect(service.getState().ingest).not.toBe('stopped');
  });

  it('worker: the facade calls the guard on the main thread before spawning (the worker engine gets none)', async () => {
    const dataDir = tempDir('acl-worker');
    dirs.push(dataDir);
    const guard = fakeGuard();
    const { service, warnings } = worker(dataDir, guard);
    await service.start();
    expect(guard.calls).toHaveLength(1);
    expect(guard.calls[0]?.spoolExisted).toBe(true);
    expect(guard.calls[0]?.targets.map((t) => t.role)).toEqual(['root', 'spool']);
    expect(warnings).toContain('data_acl_broad');
  });

  it('dataAcl: null skips it (both modes)', async () => {
    const a = tempDir('acl-null-a');
    const b = tempDir('acl-null-b');
    dirs.push(a, b);
    const ia = inline(a, null);
    await ia.service.start();
    const wb = worker(b, null);
    await wb.service.start();
    expect(getDataAclFindings()).toEqual([]);
    expect([...ia.warnings, ...wb.warnings].filter((w) => w.startsWith('data_acl'))).toEqual([]);
  });

  it('default guard (real icacls): root and spool protected; findings readable by role', async () => {
    const dataDir = tempDir('acl-real');
    dirs.push(dataDir);
    const { service, warnings } = inline(dataDir);
    await service.start();
    await expectProtected(dataDir);
    await expectProtected(path.join(dataDir, 'spool'));
    expect(getDataAclFindings().map((f) => [f.role, f.status, f.protected])).toEqual([
      ['root', 'ok', true],
      ['spool', 'ok', true],
    ]);
    expect(warnings.filter((w) => w.startsWith('data_acl'))).toEqual([]);
  });

  it('a broad spool (Users:R) is reported by the real guard and left as is; the ingestor keeps running', async () => {
    const dataDir = tempDir('acl-broad');
    dirs.push(dataDir);
    const spool = path.join(dataDir, 'spool');
    fs.mkdirSync(spool, { recursive: true });
    await new Promise<void>((resolve, reject) => {
      execFile(
        path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'),
        [spool, '/grant', '*S-1-5-32-545:R'],
        { windowsHide: true, timeout: 20_000 },
        (e) => {
          if (e) reject(new Error('icacls failed'));
          else resolve();
        },
      );
    });
    const { service, warnings } = inline(dataDir);
    await service.start();
    expect(warnings).toContain('data_acl_broad');
    expect(getDataAclFindings().find((f) => f.role === 'spool')).toMatchObject({
      status: 'broad',
      sids: ['S-1-5-32-545'],
    });
    expect(service.getState().ingest).not.toBe('stopped');
  });

  it('the REAL hook (escritorio-hook.exe observe) still writes into the protected spool, and it is ingested', async () => {
    expect(fs.existsSync(pinnedHookExe())).toBe(true);
    const local = tempDir('acl-hook');
    dirs.push(local);
    const dataDir = path.join(local, 'Escritorio');
    const projectDir = path.join(local, 'proj');
    fs.mkdirSync(projectDir);
    const { service } = inline(dataDir);
    await service.start();
    await expectProtected(path.join(dataDir, 'spool'));
    const fixtures = fs.readdirSync(HOOK_FIXTURES).filter((f) => f.endsWith('.json'));
    expect(fixtures.length).toBeGreaterThan(0);
    for (const fixture of fixtures) {
      const r = spawnSync(pinnedHookExe(), ['observe'], {
        input: fs.readFileSync(path.join(HOOK_FIXTURES, fixture)),
        env: {
          SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
          LOCALAPPDATA: local,
          CLAUDE_PROJECT_DIR: projectDir,
        },
        windowsHide: true,
        timeout: 10_000,
      });
      expect(r.status).toBe(0);
    }
    // Files exist under the protected spool (inherited DACL) and every line reached the database.
    const written = fs
      .readdirSync(path.join(dataDir, 'spool'), { recursive: true })
      .filter((n) => String(n).endsWith('.jsonl'));
    expect(written.length).toBeGreaterThan(0);
    await until(
      () => dbCounts(path.join(dataDir, 'escritorio.db')).events === fixtures.length,
      20_000,
    );
  });
});
