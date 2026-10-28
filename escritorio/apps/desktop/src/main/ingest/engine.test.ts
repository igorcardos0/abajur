// Inline service against real temporary folders and a real SQLite file: checkpoint, restart, bad lines, disk full,
// target ends, submissions, queries, cleanup and reprocessing.
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { NormalizedEventSchema, uuidv7, type NormalizedEvent } from '@escritorio/contracts';
import { REDACT_VERSION } from '@escritorio/core/redact';
import { trustRedacted } from '@escritorio/core/trusted';
import {
  DEFAULT_MIGRATIONS_DIR,
  decodePayload,
  ingestBatch,
  listBackups,
  migrateUp,
  openDatabase,
  type EscritorioDb,
} from '@escritorio/db';

import type { EngineTuning, QuarantineRange } from './engine.ts';
import type { EndedTarget, IngestedBatch } from './ports.ts';
import { InlineIngestService } from './service.ts';
import {
  dayDir,
  dbCounts,
  removeDir,
  sessionId,
  spoolLine,
  tempDir,
  toolPayload,
  until,
} from './test-support.ts';

const dirs: string[] = [];
const services: InlineIngestService[] = [];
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

function setup(): { dataDir: string; databasePath: string } {
  const dataDir = tempDir('ingest');
  dirs.push(dataDir);
  return { dataDir, databasePath: path.join(dataDir, 'escritorio.db') };
}

function createService(
  env: { dataDir: string; databasePath: string },
  internals: {
    tuning?: Partial<EngineTuning>;
    beforeBatch?: (db: EscritorioDb) => void;
    quarantine?: readonly QuarantineRange[];
    diskFreeBytes?: () => number;
  } = {},
  onTargetEnded?: (t: EndedTarget) => void,
) {
  const warnings: string[] = [];
  const service = new InlineIngestService(
    {
      dataDir: env.dataDir,
      databasePath: env.databasePath,
      mode: 'inline',
      warn: (code) => warnings.push(code),
      ...(onTargetEnded === undefined ? {} : { onTargetEnded }),
    },
    {
      engine: {
        tuning: { ...FAST, ...internals.tuning },
        watch: false,
        ...(internals.beforeBatch === undefined ? {} : { beforeBatch: internals.beforeBatch }),
        ...(internals.quarantine === undefined ? {} : { quarantine: internals.quarantine }),
        ...(internals.diskFreeBytes === undefined
          ? {}
          : { diskFreeBytes: internals.diskFreeBytes }),
      },
    },
  );
  services.push(service);
  const batches: IngestedBatch[] = [];
  service.onIngested((b) => batches.push(b));
  return { service, batches, warnings };
}

async function stopService(service: InlineIngestService): Promise<void> {
  await service.stop();
  services.splice(services.indexOf(service), 1);
}

describe('inline ingestion', () => {
  it('creates the spool first, ingests, checkpoints and does not duplicate after a restart', async () => {
    const env = setup();
    const first = createService(env);
    await first.service.start();
    expect(fs.existsSync(path.join(env.dataDir, 'spool'))).toBe(true);
    const day = dayDir(env.dataDir);
    const file = path.join(day, `${sessionId(1)}.jsonl`);
    for (let i = 0; i < 30; i += 1)
      fs.appendFileSync(file, spoolLine(toolPayload(sessionId(1), i)));
    await until(() => dbCounts(env.databasePath).events === 30);
    await until(() => first.service.getState().ingest === 'live');
    const saved = JSON.parse(
      fs.readFileSync(path.join(env.dataDir, 'ingest', 'checkpoints.json'), 'utf8'),
    ) as {
      files: Record<string, { o: number }>;
    };
    expect(Object.values(saved.files)[0]?.o).toBe(fs.statSync(file).size);
    await stopService(first.service);

    // A partial line at the end waits for its `\n`.
    const tail = spoolLine(toolPayload(sessionId(1), 99));
    fs.appendFileSync(file, tail.slice(0, 40));
    const second = createService(env);
    await second.service.start();
    await until(() => second.service.getState().ingest === 'live');
    expect(dbCounts(env.databasePath).events).toBe(30);
    fs.appendFileSync(file, tail.slice(40));
    await until(() => dbCounts(env.databasePath).events === 31);
    const all = second.batches.flatMap((b) => b.events);
    expect(all).toHaveLength(1);
    for (const e of all) expect(NormalizedEventSchema.safeParse(e).success).toBe(true);
  });

  it('survives invalid JSON, a line above 8 MiB and __proto__ without stopping or losing the next lines', async () => {
    const env = setup();
    const { service, warnings } = createService(env, { tuning: { maxLineBytes: 8 * 1024 * 1024 } });
    await service.start();
    const file = path.join(dayDir(env.dataDir), `${sessionId(2)}.jsonl`);
    const bigId = uuidv7();
    const big = spoolLine(
      {
        hook_event_name: 'PostToolUse',
        session_id: sessionId(2),
        tool_input: { content: 'S'.repeat(9 * 1024 * 1024) },
        tool_name: 'Write',
        tool_use_id: 'toolu_big',
      },
      { eventId: bigId },
    );
    fs.appendFileSync(file, 'not json at all\n');
    fs.appendFileSync(file, big);
    fs.appendFileSync(
      file,
      `{"schema_version":1,"event_id":"${uuidv7()}","spool_ts":"2026-10-28T10:00:00.000Z","source":"hook","redact_version":"x","project_dir":null,"payload":{"session_id":"${sessionId(2)}","hook_event_name":"Stop","__proto__":{"polluted":1}}}\n`,
    );
    fs.appendFileSync(file, spoolLine(toolPayload(sessionId(2), 1)));
    await until(() => dbCounts(env.databasePath).events === 3, 20_000);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const stats = service.stats();
    expect(stats.counters.line_invalid_json).toBe(1);
    expect(stats.counters.line_too_big).toBe(1);
    expect(warnings).toContain('line_invalid_json');
    const page = await service.queries.getSessionTimeline({ sessionId: sessionId(2), limit: 10 });
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    const stored = page.data.items.find((e) => e.event_id === bigId);
    expect(stored?.payload).toEqual({
      payload_omitted: true,
      payload_error: 'too_big',
      stdin_bytes: expect.any(Number) as number,
    });
    // The quarantine log has metadata only.
    const quarantine = fs.readFileSync(
      path.join(env.dataDir, 'ingest', 'quarantine.jsonl'),
      'utf8',
    );
    expect(quarantine).toContain('INVALID_JSON');
    expect(quarantine).not.toContain('not json');
  });

  it('a full disk does not move the checkpoint: stopped(disk_full), retried with backoff, nothing lost', async () => {
    const env = setup();
    let full = false;
    const { service } = createService(env, {
      beforeBatch: (db) => {
        // SQLITE_FULL for real: the file may not grow past its current page count.
        const pages = db.sqlite.pragma('page_count', { simple: true }) as number;
        db.sqlite.pragma(`max_page_count = ${String(full ? pages : 1_000_000)}`);
      },
    });
    await service.start();
    const file = path.join(dayDir(env.dataDir), `${sessionId(3)}.jsonl`);
    fs.appendFileSync(file, spoolLine(toolPayload(sessionId(3), 0)));
    await until(() => dbCounts(env.databasePath).events === 1);
    full = true;
    const big = { ...toolPayload(sessionId(3), 1), tool_input: { command: 'B'.repeat(200_000) } };
    for (let i = 1; i <= 20; i += 1)
      fs.appendFileSync(file, spoolLine({ ...big, tool_use_id: `toolu_f${String(i)}` }));
    await until(() => service.getState().lastErrorCode === 'disk_full');
    expect(service.getState().ingest).toBe('stopped');
    const ckpt = fs.readFileSync(path.join(env.dataDir, 'ingest', 'checkpoints.json'), 'utf8');
    full = false;
    await until(() => dbCounts(env.databasePath).events === 21, 15_000);
    await until(() => service.getState().ingest === 'live');
    expect(service.getState().lastErrorCode).toBeNull();
    expect(ckpt).not.toBe(
      fs.readFileSync(path.join(env.dataDir, 'ingest', 'checkpoints.json'), 'utf8'),
    );
  });

  it('SR-126: with the disk critical the events are stored without payloads; low only warns', async () => {
    const env = setup();
    const MiB = 1024 * 1024;
    let free = 100 * MiB;
    const { service } = createService(env, {
      tuning: { diskCheckEveryMs: 0 },
      diskFreeBytes: () => free,
    });
    await service.start();
    const file = path.join(dayDir(env.dataDir), `${sessionId(6)}.jsonl`);
    const marker = (n: number): Record<string, unknown> => ({
      ...toolPayload(sessionId(6), n),
      tool_input: { command: `echo MARCADOR-DISCO-${String(n)}` },
    });
    fs.appendFileSync(file, spoolLine(marker(0)));
    await until(() => dbCounts(env.databasePath).events === 1);
    expect(service.getState().lastErrorCode).toBe('disk_critical');
    expect(service.getState().ingest).not.toBe('stopped');
    free = 1024 * MiB;
    fs.appendFileSync(file, spoolLine(marker(1)));
    await until(() => dbCounts(env.databasePath).events === 2);
    expect(service.getState().lastErrorCode).toBe('disk_low');
    free = 10 * 1024 * MiB;
    fs.appendFileSync(file, spoolLine(marker(2)));
    await until(() => dbCounts(env.databasePath).events === 3);
    expect(service.getState().lastErrorCode).toBeNull();
    await stopService(service);
    const db = openDatabase({ path: env.databasePath, readonly: true });
    try {
      const rows = db.sqlite
        .prepare('SELECT p.enc AS enc, p.data AS data FROM event_payloads p ORDER BY p.seq')
        .all() as { enc: number; data: Uint8Array }[];
      const texts = rows.map((r) => JSON.stringify(decodePayload(r.enc, r.data)));
      expect(texts[0]).not.toContain('MARCADOR-DISCO-0');
      expect(texts[1]).toContain('MARCADOR-DISCO-1');
      expect(texts[2]).toContain('MARCADOR-DISCO-2');
    } finally {
      db.close();
    }
  });

  it('SR-127: a database that fails quick_check puts the ingestion in recovery mode, untouched', async () => {
    const env = setup();
    const seed = openDatabase({ path: env.databasePath });
    ingestBatch(
      seed,
      Array.from({ length: 300 }, (_, i) =>
        trustRedacted(
          {
            event_id: uuidv7(),
            schema_version: 1,
            source: 'hook',
            kind: 'tool_start',
            session_id: sessionId(7),
            project_dir: null,
            ts: new Date(Date.UTC(2026, 9, 28, 0, 0, i)).toISOString(),
            redact_version: REDACT_VERSION,
            tool: 'Bash',
            payload: { tool_input: { command: `echo valor-${String(i * 7919)}` } },
          },
          'fixture',
        ),
      ),
    );
    seed.sqlite.pragma('wal_checkpoint(TRUNCATE)');
    seed.close();
    const bytes = fs.readFileSync(env.databasePath);
    for (let i = 8192; i < 8192 + 2048; i += 1) bytes[i] = 0xab;
    fs.writeFileSync(env.databasePath, bytes);
    const before = fs.readFileSync(env.databasePath);
    const { service, warnings } = createService(env);
    await service.start();
    await until(() => service.getState().lastErrorCode === 'db_integrity_failed');
    expect(service.getState().ingest).toBe('stopped');
    expect(warnings).toContain('db_integrity_failed');
    fs.appendFileSync(
      path.join(dayDir(env.dataDir), `${sessionId(7)}.jsonl`),
      spoolLine(toolPayload(sessionId(7), 1)),
    );
    await new Promise((r) => setTimeout(r, 300));
    expect(service.getState().lastErrorCode).toBe('db_integrity_failed');
    await stopService(service);
    expect(fs.readFileSync(env.databasePath).equals(before)).toBe(true);
  });

  it('SR-127: with the migrations shipped with the app, a verified backup precedes a pending migration', async () => {
    const env = setup();
    const old = openDatabase({ path: env.databasePath, migrate: false });
    migrateUp(old, { to: 1 });
    old.close();
    const service = new InlineIngestService(
      {
        dataDir: env.dataDir,
        databasePath: env.databasePath,
        migrationsDir: DEFAULT_MIGRATIONS_DIR,
        mode: 'inline',
        warn: () => undefined,
      },
      { engine: { tuning: FAST, watch: false }, dataAcl: null },
    );
    services.push(service);
    await service.start();
    await until(() => listBackups(env.databasePath).length === 1);
    expect(service.getState().lastErrorCode).toBeNull();
  });

  it('a corrupt checkpoint means reading again: same rows, zero duplicates', async () => {
    const env = setup();
    const first = createService(env);
    await first.service.start();
    const file = path.join(dayDir(env.dataDir), `${sessionId(4)}.jsonl`);
    for (let i = 0; i < 10; i += 1)
      fs.appendFileSync(file, spoolLine(toolPayload(sessionId(4), i)));
    await until(() => dbCounts(env.databasePath).events === 10);
    await stopService(first.service);
    fs.writeFileSync(path.join(env.dataDir, 'ingest', 'checkpoints.json'), '{garbage');
    const second = createService(env);
    await second.service.start();
    await until(() => second.service.getState().ingest === 'live');
    await until(() => second.service.stats().duplicates === 10);
    expect(dbCounts(env.databasePath)).toMatchObject({ events: 10, distinctIds: 10 });
    expect(second.batches).toHaveLength(0);
    expect(second.service.stats().counters.checkpoint_corrupt).toBe(1);
  });

  it('calls onTargetEnded once per new SubagentStop / SessionEnd, never for a re-read', async () => {
    const env = setup();
    const ended: EndedTarget[] = [];
    const first = createService(env, {}, (t) => ended.push(t));
    await first.service.start();
    const file = path.join(dayDir(env.dataDir), `${sessionId(5)}.jsonl`);
    const lines = [
      spoolLine({
        session_id: sessionId(5),
        hook_event_name: 'SubagentStart',
        agent_id: 'agent01',
        agent_type: 'dados-pipelines',
      }),
      spoolLine({
        session_id: sessionId(5),
        hook_event_name: 'SubagentStop',
        agent_id: 'agent01',
        agent_type: 'dados-pipelines',
        last_assistant_message: 'pronto',
      }),
      spoolLine({
        session_id: sessionId(5),
        hook_event_name: 'Stop',
        last_assistant_message: 'fim do main',
      }),
      spoolLine({ session_id: sessionId(5), hook_event_name: 'SessionEnd', reason: 'other' }),
    ];
    fs.appendFileSync(file, lines.join(''));
    await until(() => ended.length === 2);
    expect(ended).toEqual([
      { sessionId: sessionId(5), agentId: 'agent01' },
      { sessionId: sessionId(5), agentId: null },
    ]);
    const last = await first.service.queries.getLastAssistantMessage({
      sessionId: sessionId(5),
      agentId: 'agent01',
    });
    expect(last).toMatchObject({ ok: true, data: { text: 'pronto' } });
    const main = await first.service.queries.getLastAssistantMessage({
      sessionId: sessionId(5),
      agentId: null,
    });
    expect(main).toMatchObject({ ok: true, data: { text: 'fim do main' } });
    await stopService(first.service);
    fs.rmSync(path.join(env.dataDir, 'ingest', 'checkpoints.json'));
    const second = createService(env, {}, (t) => ended.push(t));
    await second.service.start();
    await until(() => second.service.stats().duplicates === 4);
    expect(ended).toHaveLength(2);
  });

  it('submit: validated per origin, masked, app actions get project_dir, invalid ones counted', async () => {
    const env = setup();
    const { service, batches } = createService(env);
    await service.start();
    const file = path.join(dayDir(env.dataDir), `${sessionId(6)}.jsonl`);
    fs.appendFileSync(
      file,
      spoolLine(toolPayload(sessionId(6), 0), { projectDir: 'C:\\proj\\six' }),
    );
    await until(() => dbCounts(env.databasePath).events === 1);
    const action = {
      event_id: uuidv7(),
      schema_version: 1,
      source: 'app',
      kind: 'user_action',
      session_id: sessionId(6),
      project_dir: null,
      ts: new Date().toISOString(),
      redact_version: 'control',
      payload: { note: 'sk-ant-api03-' + 'A'.repeat(90) },
      action: 'pause',
      outcome: 'applied',
      confirmation: 'none',
    };
    service.submit([action, { nonsense: true }], 'app');
    await until(() => dbCounts(env.databasePath).events === 2);
    const added = batches.flatMap((b) => b.events).find((e) => e.kind === 'user_action');
    expect(added?.project_dir).toBe('C:\\proj\\six');
    expect(added?.redact_version).toBe(REDACT_VERSION);
    expect(JSON.stringify(added)).not.toContain('A'.repeat(90));
    expect(service.stats().counters.submit_invalid_event).toBe(1);
  });

  it('queries: sessions with eventCount/activeAgentTypes, timeline, metrics, problems and deleteProject', async () => {
    const env = setup();
    const { service } = createService(env);
    await service.start();
    const file = path.join(dayDir(env.dataDir), `${sessionId(7)}.jsonl`);
    fs.appendFileSync(
      file,
      [
        spoolLine({ session_id: sessionId(7), hook_event_name: 'SessionStart', source: 'startup' }),
        spoolLine({
          session_id: sessionId(7),
          hook_event_name: 'SubagentStart',
          agent_id: 'agentA',
          agent_type: 'backend-api',
        }),
        spoolLine({
          session_id: sessionId(7),
          hook_event_name: 'SubagentStart',
          agent_id: 'agentB',
          agent_type: 'backend-api',
        }),
        spoolLine({
          session_id: sessionId(7),
          hook_event_name: 'SubagentStart',
          agent_id: 'agentC',
          agent_type: 'dados-modelagem',
        }),
        spoolLine({
          session_id: sessionId(7),
          hook_event_name: 'SubagentStop',
          agent_id: 'agentC',
          agent_type: 'dados-modelagem',
        }),
      ].join(''),
    );
    await until(() => dbCounts(env.databasePath).events === 5);
    const sessions = await service.queries.listSessions({ limit: 200 });
    expect(sessions.ok).toBe(true);
    if (!sessions.ok) return;
    expect(sessions.data.items[0]).toMatchObject({
      sessionId: sessionId(7),
      eventCount: 5,
      activeAgents: 2,
      activeAgentTypes: ['backend-api'],
    });
    const one = await service.queries.getSession({ sessionId: sessionId(7) });
    expect(one).toMatchObject({ ok: true, data: { eventCount: 5 } });
    const ctx = await service.queries.getSessionContext({ sessionId: sessionId(7) });
    expect(ctx).toMatchObject({
      ok: true,
      data: { projectDir: 'C:\\proj\\demo', origin: 'external' },
    });
    const timeline = await service.queries.getSessionTimeline({
      sessionId: sessionId(7),
      limit: 2,
    });
    expect(
      timeline.ok && timeline.data.items.length === 2 && timeline.data.nextCursor !== null,
    ).toBe(true);
    const metrics = await service.queries.getMetrics({ scope: 'session', sessionId: sessionId(7) });
    expect(metrics).toMatchObject({ ok: true, data: { version: 1, scope: 'session' } });
    expect(await service.queries.getSession({ sessionId: sessionId(999) })).toMatchObject({
      ok: false,
      error: { code: 'SESSION_NOT_FOUND' },
    });
    expect(
      await service.queries.getSessionTimeline({ sessionId: sessionId(7), cursor: 'AAAA' }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(await service.queries.listSessions({ limit: 0 })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    const projectId = sessions.data.items[0]?.projectId ?? '';
    const info = await service.queries.getProjectDeletionInfo({ projectId });
    expect(info).toMatchObject({
      ok: true,
      data: { name: 'demo', sessionCount: 1, eventCount: 5 },
    });
    expect(await service.queries.deleteProject({ projectId })).toEqual({
      ok: true,
      data: { outcome: 'deleted' },
    });
    expect(dbCounts(env.databasePath).events).toBe(0);
    expect(await service.queries.getProjectDeletionInfo({ projectId })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('cleanup (SR-048): only consumed and idle files go, through a rename, inside the spool', async () => {
    const env = setup();
    const { service } = createService(env, { tuning: { cleanupIdleMs: 200, cleanupEveryMs: 50 } });
    await service.start();
    const day = dayDir(env.dataDir);
    const file = path.join(day, `${sessionId(8)}.jsonl`);
    fs.appendFileSync(file, spoolLine(toolPayload(sessionId(8), 0)));
    await until(() => dbCounts(env.databasePath).events === 1);
    // Retired: renamed to a tomb first, deleted after the grace period.
    await until(() => !fs.existsSync(file), 10_000);
    // A new write to the same name (the session goes on) is a new file read from 0, not lost.
    fs.appendFileSync(file, spoolLine(toolPayload(sessionId(8), 1)));
    await until(() => dbCounts(env.databasePath).events === 2, 10_000);
    await until(() => fs.readdirSync(day).length === 0, 15_000);
    expect(service.stats().counters.spool_file_deleted).toBeGreaterThanOrEqual(1);
  }, 30_000);

  it('lines of a batch that hung the worker twice are stored fail-closed (metadata only), others normally', async () => {
    const env = setup();
    const day = dayDir(env.dataDir);
    const file = path.join(day, `${sessionId(10)}.jsonl`);
    const first = spoolLine({
      ...toolPayload(sessionId(10), 0),
      tool_input: { command: 'conteudo-suspeito' },
    });
    fs.writeFileSync(file, first + spoolLine(toolPayload(sessionId(10), 1)));
    const key = `${path.basename(day)}/${sessionId(10)}.jsonl`;
    const { service } = createService(env, {
      quarantine: [{ key, start: 0, end: Buffer.byteLength(first), strikes: 2 }],
    });
    await service.start();
    await until(() => dbCounts(env.databasePath).events === 2);
    const page = await service.queries.getSessionTimeline({ sessionId: sessionId(10) });
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    expect(page.data.items[0]?.payload).toMatchObject({
      payload_omitted: true,
      payload_error: 'redact_failed',
    });
    expect(JSON.stringify(page.data.items)).not.toContain('conteudo-suspeito');
    expect(page.data.items[1]?.payload).toHaveProperty('tool_input');
  });

  it('reprocesses events stored with an older redact version at open (REC-23)', async () => {
    const env = setup();
    const db = openDatabase({ path: env.databasePath });
    const old: NormalizedEvent = {
      event_id: uuidv7(),
      schema_version: 1,
      source: 'hook',
      kind: 'tool_start',
      session_id: sessionId(9),
      project_dir: null,
      ts: new Date().toISOString(),
      redact_version: 'old+000000000000',
      tool: 'Bash',
      payload: {
        tool_input: { command: `export ANTHROPIC_API_KEY=sk-ant-api03-${'Q'.repeat(90)}` },
      },
    };
    // An event stored by an older redact (REC-23): written as a fixture, the trust boundary says so (SR-129).
    ingestBatch(db, [trustRedacted(old, 'fixture')]);
    db.close();
    const { service } = createService(env);
    await service.start();
    await until(() => {
      const check = openDatabase({ path: env.databasePath, readonly: true });
      try {
        return (
          (check.sqlite
            .prepare(
              `SELECT count(*) FROM events e JOIN redact_versions r ON r.id = e.redact_ref WHERE r.version <> ?`,
            )
            .pluck()
            .get(REDACT_VERSION) as number) === 0
        );
      } finally {
        check.close();
      }
    });
    const page = await service.queries.getSessionTimeline({ sessionId: sessionId(9) });
    expect(JSON.stringify(page)).not.toContain('Q'.repeat(90));
  });
});
