// Copies a few real transcript lines (read-only source: ~/.claude/projects/<slug>/...) into versioned, anonymized fixtures.
// Usage: node make-transcripts.mjs <session_id>
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { anonymize } from './anon.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'payloads', 'transcripts');
const sid = process.argv[2];
const slug =
  'C--Users-' + process.env.USERNAME + '-Desktop-AGENTES-escritorio-tests-fixtures-spike-sandbox';
const base = join(process.env.USERPROFILE, '.claude', 'projects', slug);
const lines = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean);
const main = lines(join(base, `${sid}.jsonl`));
const subDir = join(base, sid, 'subagents');
const metas = Object.fromEntries(
  readdirSync(subDir)
    .filter((f) => f.endsWith('.meta.json'))
    .map((f) => [f.replace('.meta.json', ''), JSON.parse(readFileSync(join(subDir, f), 'utf8'))]),
);
const pick = (arr, pred) => arr.find((l) => pred(JSON.parse(l)));
const mainAssistantAgent = pick(
  main,
  (o) =>
    o.type === 'assistant' &&
    o.message?.usage &&
    JSON.stringify(o.message.content).includes('"name":"Agent"'),
);
const mainToolResultAgent = pick(main, (o) => o.type === 'user' && o.toolUseResult?.agentId);
const mainFinal = [...main].reverse().find((l) => {
  const o = JSON.parse(l);
  return o.type === 'assistant' && o.message?.usage;
});
writeFileSync(
  join(out, 'main.jsonl'),
  anonymize([mainAssistantAgent, mainToolResultAgent, mainFinal].join('\n')) + '\n',
);
for (const [file, meta] of Object.entries(metas)) {
  const sub = lines(join(subDir, `${file}.jsonl`));
  const first = sub[0];
  const assistant = [...sub].reverse().find((l) => {
    const o = JSON.parse(l);
    return o.type === 'assistant' && o.message?.usage;
  });
  const name = meta.agentType;
  writeFileSync(join(out, `sub-${name}.jsonl`), anonymize([first, assistant].join('\n')) + '\n');
  writeFileSync(
    join(out, `sub-${name}.meta.json`),
    anonymize(JSON.stringify(meta, null, 2)) + '\n',
  );
}
console.log(
  'ok',
  Object.values(metas)
    .map((m) => m.agentType)
    .join(','),
);
