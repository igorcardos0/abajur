// Read-only look at the database the smoke's app created (O2-IN-05.1). Runs as a child process of the smoke, AFTER the
// app was closed: `node scripts/read-smoke-db.mjs <file> <eventId>` prints one JSON line:
//   { migrations: [{ version, name }], tables: number, hasEvent: boolean, events: number, sessions: number }
// Plain JavaScript on purpose (same reason as electron-db-probe.mjs): the TypeScript project of scripts/ must not
// type-check packages/db. The database is opened with `readonly: true`; nothing is written, and the content of the
// events is never read (only counted, and matched by id).
import { openDatabase } from '../../../packages/db/src/index.ts';

const [file, eventId] = process.argv.slice(2);
if (file === undefined || eventId === undefined) {
  process.stderr.write('usage: read-smoke-db.mjs <file> <eventId>\n');
  process.exit(2);
}

const db = openDatabase({ path: file, readonly: true });
try {
  const one = (sql, ...params) =>
    db.sqlite
      .prepare(sql)
      .pluck()
      .get(...params);
  const migrations = db.sqlite
    .prepare('select version, name from schema_migrations order by version')
    .all();
  process.stdout.write(
    `${JSON.stringify({
      migrations,
      tables: Number(
        one("select count(*) from sqlite_master where type = 'table' and name not like 'sqlite_%'"),
      ),
      hasEvent: Number(one('select count(*) from events where event_id = ?', eventId)) === 1,
      events: Number(one('select count(*) from events')),
      sessions: Number(one('select count(*) from sessions')),
    })}\n`,
  );
} finally {
  db.close();
}
