// USO-01: the spool roots of the ingestor (spool-roots.ts) against real temporary folders (never the real profile nor
// the real %LOCALAPPDATA%): `<hooksDir>\spool` (prefix `abajur/`), `<dataDir>\spool` (no prefix, as before) and the
// spools left inside MSIX packages (prefix `msix-<package>/`, imported once, read only, never cleaned).
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { MainToWorkerSchema, INGEST_PROTOCOL_VERSION } from './protocol.ts';
import { InlineIngestService, WorkerIngestService } from './service.ts';
import { dataAclTargets, type EngineTuning } from './engine.ts';
import { discoverImportRoots, MAX_SPOOL_KEY_LENGTH } from './spool-roots.ts';
import type { DataAclFinding, DataAclGuard, DataDirTarget } from '../secrets/data-acl.ts';
import {
  WORKER_ENTRY,
  dbCounts,
  removeDir,
  sessionId,
  spoolLine,
  tempDir,
  toolPayload,
  until,
} from './test-support.ts';

const dirs: string[] = [];
const services: (InlineIngestService | WorkerIngestService)[] = [];
afterEach(async () => {
  for (const s of services.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

const FAST: Partial<EngineTuning> = {
  scanIntervalMs: 20,
  batchWindowMs: 10,
  idleJobDelayMs: 10,
  retryFirstMs: 20,
  retryMaxMs: 50,
};

const TODAY = new Date().toISOString().slice(0, 10);
/** A past day: the normal cleanup retires such a file at once, so a file of that day that stays proves "no cleanup". */
const PAST_DAY = '2026-01-02';
const PACKAGE = 'Claude_teste';

interface Layout {
  readonly root: string;
  readonly dataDir: string;
  readonly databasePath: string;
  /** `<root>\profile\.abajur` (stands for `%USERPROFILE%\.abajur`). */
  readonly hooksDir: string;
  /** `<root>\Packages` (stands for `%LOCALAPPDATA%\Packages`). */
  readonly packagesDir: string;
}

function layout(prefix: string): Layout {
  const root = tempDir(prefix);
  dirs.push(root);
  const dataDir = path.join(root, 'local', 'Escritorio');
  fs.mkdirSync(path.join(root, 'profile'), { recursive: true });
  fs.mkdirSync(path.join(root, 'Packages'), { recursive: true });
  return {
    root,
    dataDir,
    databasePath: path.join(dataDir, 'escritorio.db'),
    hooksDir: path.join(root, 'profile', '.abajur'),
    packagesDir: path.join(root, 'Packages'),
  };
}

function day(spoolDir: string, name = TODAY): string {
  const dir = path.join(spoolDir, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** `<packagesDir>\<package>\LocalCache\Local\Escritorio\spool`. */
function packageSpool(l: Layout, pkg = PACKAGE): string {
  return path.join(l.packagesDir, pkg, 'LocalCache', 'Local', 'Escritorio', 'spool');
}

function writeLines(file: string, session: string, from: number, count: number): string[] {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lines: string[] = [];
  for (let i = from; i < from + count; i += 1) {
    const line = spoolLine(toolPayload(session, i));
    fs.appendFileSync(file, line);
    lines.push(line);
  }
  return lines;
}

function checkpointKeys(l: Layout): string[] {
  const file = path.join(l.dataDir, 'ingest', 'checkpoints.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { files: Record<string, unknown> };
  return Object.keys(saved.files).sort();
}

function inline(
  l: Layout,
  opts: {
    hooksDir?: string | null;
    packagesDir?: string | null;
    tuning?: Partial<EngineTuning>;
    dataAcl?: DataAclGuard | null;
  } = {},
) {
  const warnings: string[] = [];
  const hooksDir = opts.hooksDir === undefined ? l.hooksDir : opts.hooksDir;
  const packagesDir = opts.packagesDir === undefined ? l.packagesDir : opts.packagesDir;
  const service = new InlineIngestService(
    {
      dataDir: l.dataDir,
      ...(hooksDir === null ? {} : { hooksDir }),
      ...(packagesDir === null ? {} : { packagesDir }),
      databasePath: l.databasePath,
      mode: 'inline',
      warn: (code) => warnings.push(code),
    },
    {
      engine: { watch: false, tuning: { ...FAST, ...opts.tuning } },
      dataAcl: opts.dataAcl === undefined ? null : opts.dataAcl,
    },
  );
  services.push(service);
  return { service, warnings };
}

async function stop(service: InlineIngestService | WorkerIngestService): Promise<void> {
  await service.stop();
  services.splice(services.indexOf(service), 1);
}

/** Records the folders the SR-012 guard is asked to protect. */
function recordingGuard(): DataAclGuard & { calls: DataDirTarget[][] } {
  const guard = {
    calls: [] as DataDirTarget[][],
    secure(targets: readonly DataDirTarget[]): Promise<readonly DataAclFinding[]> {
      guard.calls.push([...targets]);
      return Promise.resolve([]);
    },
  };
  return guard;
}

function junction(target: string, link: string): void {
  fs.mkdirSync(target, { recursive: true });
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(target, link, 'junction');
}

describe(
  'USO-01 spool roots: main (<hooksDir>\\spool) and legacy (<dataDir>\\spool)',
  { timeout: 60_000 },
  () => {
    it('lines of both roots go in; keys with and without the prefix; the same session name does not collide', async () => {
      const l = layout('roots-both');
      const { service } = inline(l);
      await service.start();
      // ensureHooksDirs made the folders of the hooks.
      for (const name of ['spool', 'control', 'diag'])
        expect(fs.statSync(path.join(l.hooksDir, name)).isDirectory()).toBe(true);
      const name = `${sessionId(1)}.jsonl`;
      writeLines(path.join(day(path.join(l.hooksDir, 'spool')), name), sessionId(1), 0, 7);
      writeLines(path.join(day(path.join(l.dataDir, 'spool')), name), sessionId(1), 100, 5);
      await until(() => dbCounts(l.databasePath).events === 12);
      await until(() => service.getState().ingest === 'live');
      await stop(service);
      expect(checkpointKeys(l)).toEqual([`${TODAY}/${name}`, `abajur/${TODAY}/${name}`].sort());
      expect(dbCounts(l.databasePath)).toMatchObject({ events: 12, distinctIds: 12, sessions: 1 });
    });

    it('without hooksDir the engine is the one before USO-01: one root, keys without prefix', async () => {
      const l = layout('roots-none');
      const { service } = inline(l, { hooksDir: null, packagesDir: null });
      await service.start();
      expect(fs.existsSync(l.hooksDir)).toBe(false);
      const name = `${sessionId(2)}.jsonl`;
      writeLines(path.join(day(path.join(l.dataDir, 'spool')), name), sessionId(2), 0, 4);
      await until(() => dbCounts(l.databasePath).events === 4);
      await stop(service);
      expect(checkpointKeys(l)).toEqual([`${TODAY}/${name}`]);
    });

    it('an old checkpoint (no prefix) at half of a file of the legacy root: only the other half is read', async () => {
      const l = layout('roots-ckpt');
      const name = `${sessionId(3)}.jsonl`;
      const lines = writeLines(
        path.join(day(path.join(l.dataDir, 'spool')), name),
        sessionId(3),
        0,
        10,
      );
      const half = lines.slice(0, 5).reduce((n, line) => n + Buffer.byteLength(line), 0);
      fs.mkdirSync(path.join(l.dataDir, 'ingest'), { recursive: true });
      fs.writeFileSync(
        path.join(l.dataDir, 'ingest', 'checkpoints.json'),
        JSON.stringify({ version: 1, files: { [`${TODAY}/${name}`]: { o: half, b: 0 } } }),
      );
      const { service } = inline(l);
      await service.start();
      await until(() => dbCounts(l.databasePath).events === 5);
      await until(() => service.getState().ingest === 'live');
      expect(dbCounts(l.databasePath).events).toBe(5);
      const page = await service.queries.getSessionTimeline({ sessionId: sessionId(3), limit: 50 });
      expect(page.ok).toBe(true);
      if (!page.ok) return;
      const uses = page.data.items.map((e) => e.tool_use_id).sort();
      expect(uses).toEqual([5, 6, 7, 8, 9].map((n) => `toolu_${String(n).padStart(8, '0')}`));
    });

    it('hooksDir that is a junction: the main root is not read (hooks_dir_unsafe), the legacy one still is', async () => {
      const l = layout('roots-unsafe');
      const elsewhere = path.join(l.root, 'elsewhere');
      junction(elsewhere, l.hooksDir);
      // Lines "inside" the junction: they would be read through it if the root were used.
      writeLines(
        path.join(day(path.join(elsewhere, 'spool')), `${sessionId(4)}.jsonl`),
        sessionId(4),
        0,
        3,
      );
      const guard = recordingGuard();
      const { service, warnings } = inline(l, { dataAcl: guard });
      await service.start();
      writeLines(
        path.join(day(path.join(l.dataDir, 'spool')), `${sessionId(5)}.jsonl`),
        sessionId(5),
        0,
        2,
      );
      await until(() => dbCounts(l.databasePath).events === 2);
      await until(() => service.getState().ingest === 'live');
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(dbCounts(l.databasePath).events).toBe(2);
      expect(warnings).toContain('hooks_dir_unsafe');
      // SR-012 never follows the junction: only the data folder and the legacy spool are protected.
      expect(guard.calls).toEqual([
        [
          { role: 'root', path: l.dataDir },
          { role: 'spool', path: path.join(l.dataDir, 'spool') },
        ],
      ]);
      await stop(service);
      expect(checkpointKeys(l).some((k) => k.startsWith('abajur/'))).toBe(false);
    });

    it('a hooks folder whose spool is a junction is refused the same way', async () => {
      const l = layout('roots-unsafe-spool');
      fs.mkdirSync(l.hooksDir, { recursive: true });
      junction(path.join(l.root, 'elsewhere'), path.join(l.hooksDir, 'spool'));
      const { service, warnings } = inline(l);
      await service.start();
      expect(warnings).toContain('hooks_dir_unsafe');
    });

    it('SR-012 with a usable hooksDir: [root, hooks, spool of the hooks], in that order', async () => {
      const l = layout('roots-acl');
      const guard = recordingGuard();
      const { service } = inline(l, { dataAcl: guard });
      await service.start();
      expect(guard.calls).toEqual([
        [
          { role: 'root', path: l.dataDir },
          { role: 'hooks', path: l.hooksDir },
          { role: 'spool', path: path.join(l.hooksDir, 'spool') },
        ],
      ]);
      expect(dataAclTargets(l.dataDir).map((t) => t.role)).toEqual(['root', 'spool']);
    });
  },
);

describe(
  'USO-01 spool roots: import of the spools left in MSIX packages',
  { timeout: 60_000 },
  () => {
    it('N lines of a simulated LocalCache -> N events, once: a restart reads nothing again and the file is never touched', async () => {
      const l = layout('roots-msix');
      const msixFile = path.join(day(packageSpool(l), PAST_DAY), `${sessionId(6)}.jsonl`);
      writeLines(msixFile, sessionId(6), 0, 9);
      // A zero-byte file like the ones the refused writes left there.
      const empty = path.join(day(packageSpool(l), PAST_DAY), `${sessionId(7)}.jsonl`);
      fs.writeFileSync(empty, '');
      // A legacy file of a past day: the cleanup retires it at once, which proves the cleanup ran.
      const legacyFile = path.join(
        day(path.join(l.dataDir, 'spool'), PAST_DAY),
        `${sessionId(8)}.jsonl`,
      );
      writeLines(legacyFile, sessionId(8), 0, 1);
      const sizeBefore = fs.statSync(msixFile).size;
      const mtimeBefore = fs.statSync(msixFile).mtimeMs;
      const listing = () => fs.readdirSync(path.join(packageSpool(l), PAST_DAY)).sort();
      const namesBefore = listing();

      const first = inline(l, { tuning: { cleanupIdleMs: 50, cleanupEveryMs: 20 } });
      await first.service.start();
      await until(() => dbCounts(l.databasePath).events === 10);
      expect(first.warnings).toContain('import_spool_found');
      // The cleanup ran on the legacy root (renamed, then deleted after the grace period)...
      await until(() => !fs.existsSync(legacyFile), 10_000);
      await until(() => (first.service.stats().counters.spool_file_deleted ?? 0) >= 1, 15_000);
      // ... and never on the imported one: same names, same size, same modification time, day folder still there.
      expect(listing()).toEqual(namesBefore);
      expect(fs.statSync(msixFile).size).toBe(sizeBefore);
      expect(fs.statSync(msixFile).mtimeMs).toBe(mtimeBefore);
      expect(fs.statSync(empty).size).toBe(0);
      await stop(first.service);
      expect(checkpointKeys(l)).toContain(`msix-${PACKAGE}/${PAST_DAY}/${sessionId(6)}.jsonl`);

      const second = inline(l, { tuning: { cleanupIdleMs: 50, cleanupEveryMs: 20 } });
      await second.service.start();
      await until(() => second.service.getState().ingest === 'live');
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(dbCounts(l.databasePath).events).toBe(10);
      // Nothing read again: no batch, no duplicate (the checkpoints of the import root held).
      expect(second.service.stats()).toMatchObject({ batches: 0, inserted: 0, duplicates: 0 });
      expect(listing()).toEqual(namesBefore);
      expect(fs.statSync(msixFile).size).toBe(sizeBefore);
    }, 60_000);

    it('the import roots are scanned again every importScanEveryMs (a hook still writing there is not lost)', async () => {
      const l = layout('roots-msix-rescan');
      const msixFile = path.join(day(packageSpool(l)), `${sessionId(9)}.jsonl`);
      writeLines(msixFile, sessionId(9), 0, 2);
      const { service } = inline(l, { tuning: { importScanEveryMs: 100 } });
      await service.start();
      await until(() => dbCounts(l.databasePath).events === 2);
      writeLines(msixFile, sessionId(9), 2, 3);
      await until(() => dbCounts(l.databasePath).events === 5);
    });

    it('without packagesDir nothing is imported', async () => {
      const l = layout('roots-msix-off');
      writeLines(path.join(day(packageSpool(l)), `${sessionId(10)}.jsonl`), sessionId(10), 0, 2);
      const { service, warnings } = inline(l, { packagesDir: null });
      await service.start();
      await until(() => service.getState().ingest === 'live');
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(dbCounts(l.databasePath).events).toBe(0);
      expect(warnings).not.toContain('import_spool_found');
    });

    it('…\\Escritorio\\spool (or a folder on the way) that is a junction is ignored', async () => {
      const l = layout('roots-msix-link');
      const target = path.join(l.root, 'target-spool');
      writeLines(path.join(day(target), `${sessionId(11)}.jsonl`), sessionId(11), 0, 3);
      junction(target, packageSpool(l, 'Pkg_spool_link'));
      junction(
        path.join(l.root, 'target-local'),
        path.join(l.packagesDir, 'Pkg_local_link', 'LocalCache', 'Local'),
      );
      writeLines(
        path.join(
          day(path.join(l.root, 'target-local', 'Escritorio', 'spool')),
          `${sessionId(12)}.jsonl`,
        ),
        sessionId(12),
        0,
        2,
      );
      const found = discoverImportRoots(l.packagesDir);
      expect(found.roots).toEqual([]);
      expect(found.linked).toBe(2);
      const { service, warnings } = inline(l);
      await service.start();
      await until(() => service.getState().ingest === 'live');
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(dbCounts(l.databasePath).events).toBe(0);
      expect(warnings).toContain('import_spool_linked');
    });

    it('discovery: only real folders, names of the allowed set, prefix msix-<package>/ within the key limit', () => {
      const l = layout('roots-discover');
      fs.mkdirSync(packageSpool(l, 'Claude_pzs8sxrjxfjjc'), { recursive: true });
      fs.mkdirSync(packageSpool(l, 'Outro.App_1.2_x64__abc'), { recursive: true });
      fs.mkdirSync(path.join(l.packagesDir, 'SemSpool', 'LocalCache', 'Local'), {
        recursive: true,
      });
      fs.mkdirSync(packageSpool(l, 'nome com espaço'), { recursive: true });
      fs.writeFileSync(path.join(l.packagesDir, 'arquivo.txt'), 'x');
      const found = discoverImportRoots(l.packagesDir);
      expect(found.roots.map((r) => r.prefix)).toEqual([
        'msix-Claude_pzs8sxrjxfjjc/',
        'msix-Outro.App_1.2_x64__abc/',
      ]);
      expect(found.skipped).toBe(1);
      expect(found.roots.every((r) => r.kind === 'import')).toBe(true);
      // The longest key possible: prefix of a 100-char package + day + the longest spool file name (tomb included).
      const longest = `msix-${'p'.repeat(100)}/${TODAY}/${'s'.repeat(64)}-r9999.c0123abcd.jsonl`;
      expect(longest.length).toBeLessThanOrEqual(MAX_SPOOL_KEY_LENGTH);
      expect(discoverImportRoots(path.join(l.root, 'nao-existe'))).toEqual({
        roots: [],
        linked: 0,
        skipped: 0,
      });
    });
  },
);

describe('USO-01 worker mode', { timeout: 60_000 }, () => {
  function worker(l: Layout, hooksDir: string, guard: DataAclGuard | null = null) {
    const warnings: string[] = [];
    const service = new WorkerIngestService(
      {
        dataDir: l.dataDir,
        hooksDir,
        packagesDir: l.packagesDir,
        databasePath: l.databasePath,
        mode: 'worker',
        workerPath: WORKER_ENTRY,
        warn: (code) => warnings.push(code),
      },
      { dataAcl: guard },
    );
    services.push(service);
    return { service, warnings };
  }

  it('hooksDir and packagesDir reach the worker in init: main, legacy and MSIX lines all go in', async () => {
    const l = layout('roots-worker');
    writeLines(path.join(day(packageSpool(l)), `${sessionId(13)}.jsonl`), sessionId(13), 0, 2);
    const guard = recordingGuard();
    const { service } = worker(l, l.hooksDir, guard);
    await service.start();
    expect(guard.calls[0]?.map((t) => t.role)).toEqual(['root', 'hooks', 'spool']);
    writeLines(
      path.join(day(path.join(l.hooksDir, 'spool')), `${sessionId(14)}.jsonl`),
      sessionId(14),
      0,
      3,
    );
    writeLines(
      path.join(day(path.join(l.dataDir, 'spool')), `${sessionId(15)}.jsonl`),
      sessionId(15),
      0,
      4,
    );
    await until(() => dbCounts(l.databasePath).events === 9, 20_000);
    await stop(service);
    const keys = checkpointKeys(l);
    expect(keys).toContain(`abajur/${TODAY}/${sessionId(14)}.jsonl`);
    expect(keys).toContain(`${TODAY}/${sessionId(15)}.jsonl`);
    expect(keys).toContain(`msix-${PACKAGE}/${TODAY}/${sessionId(13)}.jsonl`);
  });

  it('a hooksDir that is a junction is checked on the main thread and not sent: legacy only, hooks_dir_unsafe', async () => {
    const l = layout('roots-worker-unsafe');
    const elsewhere = path.join(l.root, 'elsewhere');
    junction(elsewhere, l.hooksDir);
    writeLines(
      path.join(day(path.join(elsewhere, 'spool')), `${sessionId(16)}.jsonl`),
      sessionId(16),
      0,
      3,
    );
    const guard = recordingGuard();
    const { service, warnings } = worker(l, l.hooksDir, guard);
    await service.start();
    expect(warnings).toContain('hooks_dir_unsafe');
    expect(guard.calls[0]?.map((t) => t.role)).toEqual(['root', 'spool']);
    writeLines(
      path.join(day(path.join(l.dataDir, 'spool')), `${sessionId(17)}.jsonl`),
      sessionId(17),
      0,
      2,
    );
    await until(() => dbCounts(l.databasePath).events === 2, 20_000);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(dbCounts(l.databasePath).events).toBe(2);
  });

  it('protocol: init takes optional hooksDir/packagesDir, absolute local only', () => {
    const base = {
      t: 'init',
      v: INGEST_PROTOCOL_VERSION,
      dataDir: 'C:\\data\\Escritorio',
      databasePath: 'C:\\data\\Escritorio\\escritorio.db',
      quarantine: [],
      secrets: [],
    };
    expect(MainToWorkerSchema.safeParse(base).success).toBe(true);
    expect(
      MainToWorkerSchema.safeParse({
        ...base,
        hooksDir: 'C:\\Users\\x\\.abajur',
        packagesDir: 'C:\\Users\\x\\AppData\\Local\\Packages',
      }).success,
    ).toBe(true);
    for (const bad of [
      'relative\\.abajur',
      '\\\\server\\share\\.abajur',
      'C:\\a\\..\\b',
      'C:\\a:b',
      7,
    ]) {
      expect(MainToWorkerSchema.safeParse({ ...base, hooksDir: bad }).success).toBe(false);
      expect(MainToWorkerSchema.safeParse({ ...base, packagesDir: bad }).success).toBe(false);
    }
    expect(MainToWorkerSchema.safeParse({ ...base, hooksDirs: 'C:\\x' }).success).toBe(false);
  });
});
