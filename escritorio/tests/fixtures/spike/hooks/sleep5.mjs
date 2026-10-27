// Experiment b: async hook that takes 5 s. Records start/end timestamps; prints nothing.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
const f = join(process.env.LOCALAPPDATA, 'Escritorio-spike', 'async-sleep5.txt');
appendFileSync(f, `start ${Date.now()} ${process.argv[2] ?? ''}\n`);
setTimeout(() => appendFileSync(f, `end ${Date.now()}\n`), 5000);
