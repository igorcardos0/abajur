// Canary hook (g2/g3/g7): saves its stdin payload to .canary/<SPIKE_RUN>/ and prints nothing (exit 0).
// Only active while a spike script copies settings.spike.json to settings.json; removed afterwards.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const run = process.env.SPIKE_RUN ?? 'sem-run';
const dir = join(here, '.canary', run);
mkdirSync(dir, { recursive: true });
let raw = '';
try {
  raw = readFileSync(0, 'utf8');
} catch {
  raw = '';
}
let payload;
try {
  payload = JSON.parse(raw);
} catch {
  payload = { unparsable_stdin: raw };
}
const n = String(readdirSync(dir).length + 1).padStart(3, '0');
const event = payload.hook_event_name ?? process.argv[2] ?? 'desconhecido';
const tool = payload.tool_name ? `-${payload.tool_name}` : '';
writeFileSync(
  join(dir, `${n}-${event}${tool}.json`),
  JSON.stringify(
    {
      argv_event: process.argv[2] ?? null,
      env_marker: process.env.SPIKE_RUN ?? null,
      cwd: process.cwd(),
      received_at: new Date().toISOString(),
      payload,
    },
    null,
    2,
  ),
);
