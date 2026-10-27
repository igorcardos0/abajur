// Collects the hook durations that Claude Code itself recorded in the transcripts (attachments hook_success /
// hook_cancelled with durationMs) for the escritorio-hook-ctl commands of the given runs. Read-only on ~/.claude/projects.
// node hook-durations.mjs <run-id>...
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { anonymize } from './anon.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const slug =
  'C--Users-' + process.env.USERNAME + '-Desktop-AGENTES-escritorio-tests-fixtures-spike-sandbox';
const base = join(process.env.USERPROFILE, '.claude', 'projects', slug);
const buckets = {};
for (const run of process.argv.slice(2)) {
  const txt = readFileSync(join(here, 'evidencias', `${run}.txt`), 'utf8');
  const sid = txt.match(/"session_id":"([^"]+)"/)?.[1];
  if (!sid) continue;
  const files = [join(base, `${sid}.jsonl`)];
  const sub = join(base, sid, 'subagents');
  if (existsSync(sub))
    for (const f of readdirSync(sub).filter((x) => x.endsWith('.jsonl'))) files.push(join(sub, f));
  for (const f of files) {
    for (const l of readFileSync(f, 'utf8').split('\n').filter(Boolean)) {
      const o = JSON.parse(l);
      const a = o.attachment;
      if (
        o.type !== 'attachment' ||
        !a ||
        typeof a.durationMs !== 'number' ||
        !String(a.command).includes('escritorio-hook-ctl')
      )
        continue;
      const kind = `${a.hookEvent}:${String(a.command).includes(' ctl ') ? 'ctl' : 'observe'}:${a.type}`;
      (buckets[kind] ??= []).push(a.durationMs);
    }
  }
}
const pct = (a, q) => a[Math.min(a.length - 1, Math.ceil(q * a.length) - 1)];
const out = [];
for (const [k, v] of Object.entries(buckets)) {
  v.sort((x, y) => x - y);
  out.push(
    `${k}: n=${v.length} p50=${pct(v, 0.5)} p95=${pct(v, 0.95)} max=${v[v.length - 1]} all=${v.join(',')}`,
  );
}
const s = anonymize(`# runs: ${process.argv.slice(2).join(' ')}\n${out.join('\n')}\n`);
writeFileSync(join(here, 'evidencias', 'hook-durations-claude.txt'), s);
console.log(s);
