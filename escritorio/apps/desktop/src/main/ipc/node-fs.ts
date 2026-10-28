// Production filesystem of the IPC layer (node:fs/promises). Reads never follow a link on purpose: the callers use
// `lstat` first and refuse links (SR-090 pre-flight).
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';

import type { IpcFs } from './types.ts';

export const nodeFs: IpcFs = {
  realpath: (p) => realpath(p),
  lstat: (p) => lstat(p),
  readFile: (p) => readFile(p),
  readdir: (p) => readdir(p),
  writeFile: (p, data) => writeFile(p, data, { encoding: 'utf8' }),
  rename: (from, to) => rename(from, to),
  mkdir: async (p) => {
    await mkdir(p, { recursive: true });
  },
  rm: (p) => rm(p, { force: true }),
};
