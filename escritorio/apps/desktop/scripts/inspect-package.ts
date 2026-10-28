// Read-only inspection of a packaged app folder (task O4-IN-02.1): what is inside resources/app.asar (grouped), what
// was unpacked next to it, the hooks and the fuses read from the executable (@electron/fuses). Prints JSON. It opens
// nothing and runs nothing (the executable is only read).
// Usage: node scripts/inspect-package.ts <win-unpacked dir> <exe name>
//   e.g. node scripts/inspect-package.ts release/release/win-unpacked Abajur.exe
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { getRawHeader, listPackage, statFile } from '@electron/asar';
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';

const [unpackedArg, exeName] = process.argv.slice(2);
if (unpackedArg === undefined || exeName === undefined) {
  console.error('usage: node scripts/inspect-package.ts <win-unpacked dir> <exe name>');
  process.exit(2);
}
const unpacked = path.resolve(unpackedArg);
const resources = path.join(unpacked, 'resources');
const asarFile = path.join(resources, 'app.asar');

function walk(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(path.join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  );
}

const entries = listPackage(asarFile, { isPack: false }).map((entry) =>
  entry.split(path.sep).join('/').replace(/^\//, ''),
);
const unpackedDir = path.join(resources, 'app.asar.unpacked');
const files: string[] = [];
let markedUnpacked = 0;
for (const entry of entries) {
  let info: { files?: unknown; unpacked?: boolean };
  try {
    info = statFile(asarFile, entry.split('/').join(path.sep), false);
  } catch {
    // A folder whose whole content is unpacked can be listed without a header node of its own.
    const onDisk = path.join(unpackedDir, ...entry.split('/'));
    info =
      statSync(onDisk, { throwIfNoEntry: false })?.isFile() === true
        ? { unpacked: true }
        : { files: {} };
  }
  if (info.files !== undefined) continue;
  files.push(entry);
  if (info.unpacked === true) markedUnpacked++;
}
const groups: Record<string, number> = {};
for (const file of files) {
  const parts = file.split('/');
  const key =
    parts[0] === 'node_modules'
      ? parts.slice(0, parts[1]?.startsWith('@') === true ? 3 : 2).join('/')
      : (parts[0] ?? '');
  groups[key] = (groups[key] ?? 0) + 1;
}
const wire = await getCurrentFuseWire(path.join(unpacked, exeName));
const fuses: Record<string, string> = {};
for (const [name, index] of Object.entries(FuseV1Options)) {
  if (typeof index !== 'number') continue;
  const state = wire[index as keyof typeof wire];
  fuses[name] =
    state === FuseState.ENABLE
      ? 'ON'
      : state === FuseState.DISABLE
        ? 'OFF'
        : state === undefined
          ? 'absent'
          : `other(${String(state)})`;
}
const report = {
  asar: {
    file: asarFile,
    bytes: statSync(asarFile).size,
    headerSize: getRawHeader(asarFile).headerSize,
    files: files.length,
    groups,
    forbidden: files.filter((file) => /\.map$|\.[cm]?tsx?$/i.test(file)),
    hasPackageJson: files.includes('package.json'),
    hasRendererIndex: files.includes('renderer/index.html'),
    hasCspManifest: files.includes('dist/renderer-csp.json'),
    markedUnpacked,
  },
  unpacked: walk(unpackedDir).map((file) => ({
    file,
    bytes: statSync(path.join(unpackedDir, file)).size,
  })),
  resources: readdirSync(resources).sort(),
  hooks: readdirSync(path.join(resources, 'hooks')).sort(),
  locales: readdirSync(path.join(unpacked, 'locales')).sort(),
  fuses,
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
