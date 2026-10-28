// Child process of the RNF-03 test (killed with TerminateProcess in the middle of the ingestion). Runs the real worker
// service against the temporary folder given in argv and reports progress on stdout (counts only).
import path from 'node:path';

import { buildIngestService } from './service.ts';

const dataDir = process.argv[2];
if (dataDir === undefined) process.exit(2);
const service = buildIngestService({
  dataDir,
  databasePath: path.join(dataDir, 'escritorio.db'),
  mode: 'worker',
  workerPath: path.join(import.meta.dirname, 'worker', 'entry.ts'),
  warn: () => undefined,
});
let total = 0;
service.onIngested((batch) => {
  total += batch.events.length;
  process.stdout.write(`ingested ${String(total)}\n`);
});
await service.start();
process.stdout.write('ready\n');
process.on('SIGTERM', () => {
  void service.stop().then(() => process.exit(0));
});
