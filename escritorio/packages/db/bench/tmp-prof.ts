import { dedupKey } from '@escritorio/contracts';
import { openDatabase } from '../src/client.ts';
import { ingestBatch } from '../src/ingest/index.ts';
import { ensureFixture, cloneRun, seededUuids, seededSessionId, removeDb, OUT_DIR } from './pipelines-common.ts';
import { join } from 'node:path';
import { cpus, loadavg } from 'node:os';

const fx = ensureFixture({ scenario: 'produto-medio', scale: 2, seed: undefined });
const base = fx.events;
const mode = process.argv[2] ?? 'FAST';
const inter = process.argv[3] === 'inter';
const bs = Number(process.argv[4] ?? 500);
const runs = [0,1,2,3,4].map((s) => cloneRun(base, base.length, seededSessionId(7, s), 0, seededUuids(700 + s)));
let stream = inter ? [] as any[] : runs.flat();
if (inter) for (let i = 0; i < base.length; i++) for (const r of runs) stream.push(r[i]);
const path = join(OUT_DIR, 'tmp-prof.db');
removeDb(path);
const db = openDatabase({ path });
if (mode !== 'FAST') db.sqlite.pragma(`secure_delete = ${mode}`);
let n = 0;
const t0 = performance.now(); const c0 = process.cpuUsage();
const keep = db.sqlite.pragma.bind(db.sqlite);
for (let i = 0; i < stream.length; i += bs) {
  const r = ingestBatch(db, stream.slice(i, i + bs), { newId: seededUuids(1).next.bind(null, 1) as any, now: () => 1 });
  n += r.inserted;
  if (mode !== 'FAST') db.sqlite.pragma(`secure_delete = ${mode}`); // keep the experiment's mode (ingest sets FAST on first use)
}
const s = (performance.now() - t0) / 1000; const c = process.cpuUsage(c0); const cpu = (c.user + c.system) / 1e6;
console.log(mode, inter ? 'interleaved' : 'sequential', 'batch', bs, 'events', n, 'seconds', s.toFixed(2), 'ev/s', (n / s).toFixed(0), 'cpu s', cpu.toFixed(2), 'ev/cpu-s', (n / cpu).toFixed(0), 'load', loadavg()[0], cpus().length);
db.close(); removeDb(path);
