// Preloaded into the main process of the app under test by the smoke (`electron -r <this file> apps/desktop`: Playwright
// strips NODE_OPTIONS, but passes `-r` through), never by the app itself. It copies everything the process writes to stdout/stderr into the file named by ESCRITORIO_SMOKE_MAIN_LOG.
//
// Why: Playwright starts Electron and only returns once the app is already running, so a listener attached to
// `app.process().stdout` after `launch()` misses the first lines, and the first lines are exactly the ones that matter
// (`[runtime] ingest_worker_missing`, `[runtime] session_host_start_failed`, ... are logged while the runtime starts).
// With this file the smoke sees every line from the first byte. CommonJS on purpose: `--require` loads it before
// the ESM main entry. It never throws and never changes what is written to the real streams.
'use strict';

// process.getBuiltinModule (Node 22+) instead of require(): same module, and the lint preset forbids require().
const { appendFileSync } = process.getBuiltinModule('node:fs');

const target = process.env.ESCRITORIO_SMOKE_MAIN_LOG;

if (target !== undefined && target !== '') {
  for (const stream of [process.stdout, process.stderr]) {
    const original = stream.write.bind(stream);
    stream.write = (chunk, ...rest) => {
      try {
        appendFileSync(
          target,
          typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'),
        );
      } catch {
        // The log is evidence for the smoke, not a feature: losing a line must not break the app.
      }
      return original(chunk, ...rest);
    };
  }
}
