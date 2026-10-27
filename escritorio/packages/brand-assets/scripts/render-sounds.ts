// Synthesizes every recipe of sounds/sounds.json offline (Node only, same math as the Web Audio nodes) into
// docs/design/previews/sons/<som>.wav (48 kHz, 16-bit, mono) and prints duration, peak and RMS per sound.
// Exits with code 1 when a peak is above -1 dBFS.
// Usage: node scripts/render-sounds.ts

import { readFileSync } from 'node:fs';
import { pkgPath, repoPath, writeBinary } from './lib/io.ts';
import { encodeWav, measure, renderPreview, type SoundsDoc } from './lib/synth.ts';

const PEAK_LIMIT_DBFS = -1;
const doc = JSON.parse(readFileSync(pkgPath('sounds', 'sounds.json'), 'utf8')) as SoundsDoc;
const rate = doc.sampleRate;
const rows = [
  '| Som | Barramento | Duração | Pico (dBFS) | RMS (dBFS) | Arquivo |',
  '|---|---|---:|---:|---:|---|',
];
let ok = true;

for (const [id, sound] of Object.entries(doc.sounds)) {
  const samples = renderPreview(sound, rate);
  const m = measure(samples, rate);
  if (m.peakDbfs > PEAK_LIMIT_DBFS) ok = false;
  const file = `docs/design/previews/sons/${id}.wav`;
  writeBinary(repoPath(...file.split('/')), encodeWav(samples, rate));
  const fmt = (n: number) => n.toFixed(1).replace('.', ',');
  rows.push(
    `| ${id} | ${sound.bus} | ${String(m.durationMs)} ms | ${fmt(m.peakDbfs)}${m.peakDbfs > PEAK_LIMIT_DBFS ? ' (ACIMA)' : ''} | ${fmt(m.rmsDbfs)} | \`${file}\` |`,
  );
}

process.stdout.write(`${rows.join('\n')}\n`);
process.stdout.write(
  ok ? `OK: todos os picos ≤ ${String(PEAK_LIMIT_DBFS)} dBFS\n` : 'FALHA: pico acima do limite\n',
);
if (!ok) process.exitCode = 1;
