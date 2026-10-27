// Prints the result, cost and (optionally) where a marker string appears in the transcripts of a run.
// node inspect-run.mjs <run-id> [marker]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { anonymize } from './anon.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const [run, marker] = process.argv.slice(2);
const txt = readFileSync(join(here, 'evidencias', `${run}.txt`), 'utf8');
const jsonLine = txt.split('\n').find((l) => l.startsWith('{"') && l.includes('"total_cost_usd"'));
const res = jsonLine ? JSON.parse(jsonLine) : null;
console.log(txt.split('\n').slice(0, 3).join('\n'));
if (res) {
  console.log(
    `session_id=${res.session_id} cost_usd=${res.total_cost_usd} turns=${res.num_turns} terminal=${res.terminal_reason}`,
  );
  console.log(`permission_denials=${JSON.stringify(res.permission_denials)}`);
  console.log(`RESULT: ${res.result}`);
}
if (res && marker) {
  const slug =
    'C--Users-' + process.env.USERNAME + '-Desktop-AGENTES-escritorio-tests-fixtures-spike-sandbox';
  const base = join(process.env.USERPROFILE, '.claude', 'projects', slug);
  const files = [[`main`, join(base, `${res.session_id}.jsonl`)]];
  const sub = join(base, res.session_id, 'subagents');
  if (existsSync(sub)) {
    for (const f of readdirSync(sub).filter((x) => x.endsWith('.jsonl'))) {
      const meta = JSON.parse(readFileSync(join(sub, f.replace('.jsonl', '.meta.json')), 'utf8'));
      files.push([
        `${meta.agentType}(${f.replace('agent-', '').replace('.jsonl', '')})`,
        join(sub, f),
      ]);
    }
  }
  for (const [who, f] of files) {
    const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean);
    const hits = lines.filter((l) => l.includes(marker));
    console.log(`\n== ${who}: ${hits.length} transcript lines contain "${marker}"`);
    for (const h of hits) {
      const o = JSON.parse(h);
      const where =
        o.type === 'attachment'
          ? `attachment:${o.attachment?.type}`
          : `${o.type}:${o.message?.role ?? ''}`;
      const s = JSON.stringify(o.attachment ?? o.message?.content ?? o).slice(0, 700);
      console.log(anonymize(`  [${where}] ${s}`));
    }
  }
}
