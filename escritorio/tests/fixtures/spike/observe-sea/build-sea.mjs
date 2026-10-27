// Builds observe-sea.exe (Node 24 SEA: --experimental-sea-config + postject) outside the repo:
// %LOCALAPPDATA%\Escritorio-spike\bin\observe-sea.exe. Usage: node build-sea.mjs
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(process.env.LOCALAPPDATA, 'Escritorio-spike', 'bin');
const exe = join(outDir, 'observe-sea.exe');
mkdirSync(outDir, { recursive: true });
execFileSync(process.execPath, ['--experimental-sea-config', 'sea-config.json'], {
  cwd: here,
  stdio: 'inherit',
});
copyFileSync(process.execPath, exe);
execFileSync(
  process.execPath,
  [
    join(here, 'node_modules', 'postject', 'dist', 'cli.js'),
    exe,
    'NODE_SEA_BLOB',
    join(here, 'sea-prep.blob'),
    '--sentinel-fuse',
    'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
    '--overwrite',
  ],
  { cwd: here, stdio: 'inherit' },
);
console.log(`built ${exe} (${statSync(exe).size} bytes) with node ${process.version}`);
