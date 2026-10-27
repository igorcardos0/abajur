// Reads an .ico file and lists every entry (declared size, real image size, bpp, format, bytes).
// Exits with code 1 when an entry is inconsistent or the expected sizes are not all present.
// Usage: node scripts/verify-ico.ts app-icon/app.ico [--expect 16,24,32,48,64,128,256]

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseIco } from './lib/ico.ts';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--')) ?? 'app-icon/app.ico';
const expectIdx = args.indexOf('--expect');
const expected = (expectIdx >= 0 ? (args[expectIdx + 1] ?? '') : '16,24,32,48,64,128,256')
  .split(',')
  .map(Number);

const entries = parseIco(readFileSync(resolve(file)));
const lines = [
  '| # | Largura | Altura | bpp | Formato | Tamanho real | Bytes |',
  '|---:|---:|---:|---:|---|---|---:|',
];
let ok = true;
for (const e of entries) {
  const consistent = e.width === e.imageWidth && e.height === e.imageHeight && e.bpp === 32;
  if (!consistent) ok = false;
  lines.push(
    `| ${String(e.index)} | ${String(e.width)} | ${String(e.height)} | ${String(e.bpp)} | ${e.format.toUpperCase()} | ${String(e.imageWidth)}×${String(e.imageHeight)}${consistent ? '' : ' (INCONSISTENTE)'} | ${String(e.bytes)} |`,
  );
}
const sizes = entries.map((e) => e.width);
const missing = expected.filter((s) => !sizes.includes(s));
if (missing.length > 0) ok = false;
process.stdout.write(`${file}: ${String(entries.length)} entradas\n${lines.join('\n')}\n`);
process.stdout.write(
  missing.length > 0 ? `FALTAM: ${missing.join(', ')}\n` : `OK: contém ${expected.join(', ')}\n`,
);
if (!ok) process.exitCode = 1;
