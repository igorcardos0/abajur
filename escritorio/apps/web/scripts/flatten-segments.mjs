// Postbuild of the static export (O2-FE-02). Next 16 writes the per-segment RSC payloads of each route NESTED
// (`out/historico/__next.historico/__PAGE__.txt`), but the client router of the export asks for them FLAT
// (`app://escritorio/historico/__next.historico.__PAGE__.txt?_rsc=…`). Without the flat copy every prefetch and every
// client-side navigation answers 404 in the app (seen in the real Electron window), and the router falls back to a full
// page load, which throws away what only lives in memory (drafts, messages being sent). This script writes, next to each
// nested file, the flat copy the router requests. Idempotent; it only ADDS files inside `out/`.
import { copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'out');

/** Every file below `dir`, as absolute paths. */
function filesBelow(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...filesBelow(path));
    else found.push(path);
  }
  return found;
}

/** The `__next.<segment>` directories of the export (the nested segment payloads). */
function segmentDirs(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (!statSync(path).isDirectory()) continue;
    if (name.startsWith('__next.')) found.push(path);
    else if (name !== '_next') found.push(...segmentDirs(path));
  }
  return found;
}

export function flattenSegments(out = OUT) {
  if (!existsSync(out)) throw new Error(`flatten-segments: ${out} does not exist (run next build first)`);
  let written = 0;
  for (const segment of segmentDirs(out)) {
    const routeDir = dirname(segment);
    for (const file of filesBelow(segment)) {
      const flat = join(routeDir, relative(routeDir, file).split(sep).join('.'));
      if (existsSync(flat)) continue;
      copyFileSync(file, flat);
      written += 1;
    }
  }
  return written;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const written = flattenSegments();
  console.warn(`flatten-segments: ${String(written)} flat segment payload(s) written in out/`);
}
