// Experiment b: records that the REAL node.exe ran this script (tag, cwd, execPath). Prints nothing.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
const file = join(process.env.LOCALAPPDATA, 'Escritorio-spike', 'canary-real-node.txt');
appendFileSync(
  file,
  `real node ran ${process.argv[2]}; cwd=${process.cwd()}; execPath=${process.execPath}; CLAUDE_PROJECT_DIR=${process.env.CLAUDE_PROJECT_DIR}\n`,
);
