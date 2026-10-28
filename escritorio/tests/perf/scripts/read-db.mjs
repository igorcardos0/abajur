// Read-only look at the database an app of the scenarios created (O3-QA-01.3). Runs as a child process, AFTER the app
// was closed: `node scripts/read-db.mjs <file>` prints ONE JSON line:
//   { rows, eventIds: string[], byKind: { [kind]: n }, bySource: { [source]: n }, sessions: n, integrity: "ok" | string }
// Plain JavaScript on purpose (same reason as apps/desktop/scripts/read-smoke-db.mjs): the TypeScript project of the
// perf package must not type-check packages/db. The database is opened with `readonly: true`; nothing is written and
// the content of the events is never read (only ids, kinds and counts).
import { openDatabase } from '../../../packages/db/src/index.ts';

const [file] = process.argv.slice(2);
if (file === undefined) {
  process.stderr.write('usage: read-db.mjs <file>\n');
  process.exit(2);
}

const db = openDatabase({ path: file, readonly: true });
try {
  const all = (sql) => db.sqlite.prepare(sql).all();
  const one = (sql) => db.sqlite.prepare(sql).pluck().get();
  const counts = (column) =>
    Object.fromEntries(
      all(`select ${column} as k, count(*) as n from events group by ${column}`).map((row) => [
        String(row.k),
        Number(row.n),
      ]),
    );
  process.stdout.write(
    `${JSON.stringify({
      rows: Number(one('select count(*) from events')),
      eventIds: all('select event_id from events order by seq').map((row) => String(row.event_id)),
      byKind: counts('kind'),
      bySource: counts('source'),
      sessions: Number(one('select count(*) from sessions')),
      integrity: String(one('pragma integrity_check')),
    })}\n`,
  );
} finally {
  db.close();
}
