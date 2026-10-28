// Child process of the RNF-03 runtime test: the whole runtime (worker-mode ingestor + IPC with fake Electron) against the
// temporary root given in argv. It reports only counts on stdout and is killed with TerminateProcess in the middle of
// the ingestion, without `dispose()`.
import { ipcChannel } from '@escritorio/contracts';

import { startHarness } from './harness.ts';

const root = process.argv[2];
if (root === undefined) process.exit(2);
const onEvents = ipcChannel('onEvents');
let pushed = 0;
await startHarness({
  root,
  onPush: (push) => {
    if (push.channel !== onEvents) return;
    pushed += (push.payload as { events: unknown[] }).events.length;
    process.stdout.write(`pushed ${String(pushed)}\n`);
  },
});
process.stdout.write('ready\n');
