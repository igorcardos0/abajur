// Builds the versioned hook payload fixtures from the raw captures (payloads/hooks/raw, git-ignored).
// Each fixture = the exact JSON object received on stdin, anonymized (anon.mjs) and pretty-printed; field order and
// values are preserved. Run `pnpm exec prettier --write tests/fixtures/spike/payloads/hooks` afterwards.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { anonymize } from './anon.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'payloads', 'hooks');
const rawDir = join(outDir, 'raw');
const raws = readdirSync(rawDir)
  .filter((f) => f.endsWith('.stdin'))
  .sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1]));

// [output name, run, hook_event_name, agent ('main' or agent_type), tool_name or null, nth match (0-based)]
const MAP = [
  ['SessionStart.startup', 'cap01', 'SessionStart', 'main', null, 0],
  ['SessionStart.resume', 'cap06', 'SessionStart', 'main', null, 0],
  ['SessionStart.compact', 'cap06', 'SessionStart', 'main', null, 1],
  ['UserPromptSubmit.main', 'cap01', 'UserPromptSubmit', 'main', null, 0],
  ['UserPromptSubmit.main-task-notification', 'cap01', 'UserPromptSubmit', 'main', null, 1],
  ['PreToolUse.main-bash', 'cap01', 'PreToolUse', 'main', 'Bash', 0],
  ['PreToolUse.main-read', 'cap01', 'PreToolUse', 'main', 'Read', 1],
  ['PreToolUse.main-read-missing', 'cap01', 'PreToolUse', 'main', 'Read', 0],
  ['PreToolUse.main-agent-spawn-a-background', 'cap01', 'PreToolUse', 'main', 'Agent', 0],
  ['PreToolUse.main-agent-spawn-a-foreground', 'cap08', 'PreToolUse', 'main', 'Agent', 0],
  ['PreToolUse.main-toolsearch', 'cap03', 'PreToolUse', 'main', 'ToolSearch', 0],
  ['PreToolUse.sub-a-read', 'cap01', 'PreToolUse', 'spike-a', 'Read', 0],
  ['PreToolUse.sub-a-agent-spawn-b', 'cap01', 'PreToolUse', 'spike-a', 'Agent', 0],
  ['PreToolUse.sub-b-read', 'cap01', 'PreToolUse', 'spike-b', 'Read', 0],
  ['PreToolUse.sub-b-bash', 'cap01', 'PreToolUse', 'spike-b', 'Bash', 0],
  ['PostToolUse.main-bash', 'cap01', 'PostToolUse', 'main', 'Bash', 0],
  ['PostToolUse.main-read', 'cap01', 'PostToolUse', 'main', 'Read', 0],
  ['PostToolUse.main-agent-async-launched', 'cap01', 'PostToolUse', 'main', 'Agent', 0],
  ['PostToolUse.main-agent-completed', 'cap08', 'PostToolUse', 'main', 'Agent', 0],
  ['PostToolUse.sub-a-read', 'cap01', 'PostToolUse', 'spike-a', 'Read', 0],
  ['PostToolUse.sub-a-agent-completed', 'cap01', 'PostToolUse', 'spike-a', 'Agent', 0],
  ['PostToolUse.sub-b-read', 'cap01', 'PostToolUse', 'spike-b', 'Read', 0],
  ['PostToolUse.sub-b-bash', 'cap01', 'PostToolUse', 'spike-b', 'Bash', 0],
  ['PostToolUseFailure.main-read-missing', 'cap01', 'PostToolUseFailure', 'main', 'Read', 0],
  ['PostToolUseFailure.sub-b-read-missing', 'cap08', 'PostToolUseFailure', 'spike-b', 'Read', 0],
  ['PermissionRequest.main-bash', 'cap05', 'PermissionRequest', 'main', 'Bash', 0],
  ['PermissionRequest.sub-b-bash', 'cap08', 'PermissionRequest', 'spike-b', 'Bash', 0],
  ['SubagentStart.sub-a', 'cap01', 'SubagentStart', 'spike-a', null, 0],
  ['SubagentStart.sub-b', 'cap01', 'SubagentStart', 'spike-b', null, 0],
  ['SubagentStop.sub-a', 'cap01', 'SubagentStop', 'spike-a', null, 0],
  ['SubagentStop.sub-b', 'cap01', 'SubagentStop', 'spike-b', null, 0],
  ['SubagentStop.compact-summarizer', 'cap06', 'SubagentStop', 'main', null, 0],
  ['Stop.main-with-background-task', 'cap01', 'Stop', 'main', null, 0],
  ['Stop.main-final', 'cap01', 'Stop', 'main', null, 1],
  ['PreCompact.manual', 'cap06', 'PreCompact', 'main', null, 0],
  ['PostCompact.manual', 'cap06', 'PostCompact', 'main', null, 0],
  ['SessionEnd.other', 'cap01', 'SessionEnd', 'main', null, 0],
];

const extraFile = join(here, 'make-fixtures.extra.json');
try {
  MAP.push(...JSON.parse(readFileSync(extraFile, 'utf8')));
} catch {
  // optional
}

const index = [];
for (const [name, run, event, agent, tool, nth] of MAP) {
  const hits = raws.filter((f) => {
    if (!f.startsWith(`${run}-`) || !f.includes(`-${event}-`)) return false;
    const o = JSON.parse(readFileSync(join(rawDir, f), 'utf8'));
    if (o.hook_event_name !== event) return false;
    const a = o.agent_type ? o.agent_type : 'main';
    if (agent !== a) return false;
    return tool ? o.tool_name === tool : true;
  });
  const f = hits[nth];
  if (!f) {
    console.error(`MISSING ${name}`);
    continue;
  }
  const obj = JSON.parse(readFileSync(join(rawDir, f), 'utf8'));
  writeFileSync(join(outDir, `${name}.json`), anonymize(JSON.stringify(obj, null, 2)) + '\n');
  index.push({ name, run, raw: f });
}
writeFileSync(
  join(here, 'evidencias', 'fixtures-map.txt'),
  index.map((i) => `${i.name}.json <- ${i.raw}`).join('\n') + '\n',
);
console.log(`wrote ${index.length} fixtures`);
