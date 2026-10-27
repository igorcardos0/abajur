// (g6) canUseTool: allow once, deny with message, "approve for the session" via updatedPermissions with the
// session destination. Proves no settings file changed and the 2nd call is not asked again. Suggestions are
// recorded but never passed back (SR-093).
import { query } from '@anthropic-ai/claude-agent-sdk';
import { join } from 'node:path';
import {
  SANDBOX_DIR,
  baseEnv,
  evidenceLogger,
  printCost,
  savePayload,
  sha256File,
  summarize,
} from './lib.mjs';

const log = evidenceLogger('g6-permissions');
const USER_SETTINGS = join(process.env.USERPROFILE, '.claude', 'settings.json');
const LOCAL_SETTINGS = join(SANDBOX_DIR, '.claude', 'settings.local.json');
const PROJECT_SETTINGS = join(SANDBOX_DIR, '.claude', 'settings.json');
const hashes = () => ({
  user: sha256File(USER_SETTINGS),
  local: sha256File(LOCAL_SETTINGS),
  project: sha256File(PROJECT_SETTINGS),
});
const before = hashes();
log.write('hashes-before', before);
console.log(`[hash antes] ${JSON.stringify(before)}`);

/** The rule is built by the host from the exact tool + command prefix, never from suggestions (SR-093). */
const SESSION_RULE = {
  type: 'addRules',
  rules: [{ toolName: 'Bash', ruleContent: 'node -e *' }],
  behavior: 'allow',
  destination: 'session',
};

const calls = [];
const results = [];
const q = query({
  prompt: [
    'Do these 4 steps strictly one at a time, waiting for each tool result before the next:',
    '1) Bash: node -e "console.log(\'g6-1\')"',
    '2) Write the file g6.txt with content g6',
    '3) Bash: node -e "console.log(\'g6-3\')"',
    '4) Bash: node -e "console.log(\'g6-4\')"',
    'If a step is denied, skip it and continue. Finally reply with: fim',
  ].join('\n'),
  options: {
    model: 'haiku',
    maxTurns: 10,
    cwd: SANDBOX_DIR,
    settingSources: ['user'],
    strictMcpConfig: true,
    persistSession: false,
    tools: ['Bash', 'Write'],
    env: baseEnv(),
    canUseTool: async (toolName, input, opts) => {
      const n = calls.length + 1;
      const record = {
        n,
        toolName,
        input,
        toolUseID: opts.toolUseID,
        requestId: opts.requestId ?? null,
        agentID: opts.agentID ?? null,
        decisionReason: opts.decisionReason ?? null,
        title: opts.title ?? null,
        suggestions: opts.suggestions ?? null,
      };
      let response;
      const command = typeof input.command === 'string' ? input.command : '';
      if (toolName === 'Write') {
        response = { behavior: 'deny', message: 'Negado pelo spike g6 (Write).' };
      } else if (command.includes('g6-1')) {
        response = { behavior: 'allow', updatedInput: input };
      } else if (command.includes('g6-3')) {
        response = { behavior: 'allow', updatedInput: input, updatedPermissions: [SESSION_RULE] };
      } else {
        response = { behavior: 'allow', updatedInput: input };
      }
      record.response = response;
      calls.push(record);
      log.write('canUseTool', record);
      console.log(
        `[canUseTool #${n}] ${toolName} ${command} -> ${response.behavior}${response.updatedPermissions ? ' +session' : ''}`,
      );
      if (n === 1) savePayload('can-use-tool-bash.json', record);
      return response;
    },
  },
});

const toolResults = [];
for await (const msg of q) {
  log.write('message', msg);
  console.log(summarize(msg));
  if (msg.type === 'user' && Array.isArray(msg.message.content)) {
    for (const b of msg.message.content)
      if (b.type === 'tool_result')
        toolResults.push({ id: b.tool_use_id, is_error: b.is_error ?? false, content: b.content });
  }
  if (msg.type === 'result') results.push(msg);
}
const after = hashes();
const proof = {
  before,
  after,
  settingsUnchanged: JSON.stringify(before) === JSON.stringify(after),
  canUseToolCalls: calls.map((c) => ({
    n: c.n,
    toolName: c.toolName,
    command: c.input.command ?? c.input.file_path,
    behavior: c.response.behavior,
    session: Boolean(c.response.updatedPermissions),
  })),
  askedForG6_4: calls.some((c) => String(c.input.command ?? '').includes('g6-4')),
  suggestionDestinationsSeen: [
    ...new Set(calls.flatMap((c) => (c.suggestions ?? []).map((s) => s.destination))),
  ],
  toolResults,
};
log.write('proof', proof);
console.log(`[prova] ${JSON.stringify(proof)}`);
// (custo final impresso no fim)
console.log(`[log] ${log.file}`);

// New session: the session rule must not survive (SR-093 "nova sessão pede de novo").
const asked2 = [];
for await (const msg of query({
  prompt: 'Bash: node -e "console.log(\'g6-5\')" then reply with: fim',
  options: {
    model: 'haiku',
    maxTurns: 3,
    cwd: SANDBOX_DIR,
    settingSources: ['user'],
    strictMcpConfig: true,
    persistSession: false,
    tools: ['Bash'],
    env: baseEnv(),
    canUseTool: async (toolName, input) => {
      asked2.push({ toolName, command: input.command });
      return { behavior: 'allow', updatedInput: input };
    },
  },
})) {
  log.write('message-session-2', msg);
  if (msg.type === 'result') results.push(msg);
}
const proof2 = { newSessionAskedAgain: asked2.length > 0, asked2, hashesAfterSession2: hashes() };
log.write('proof-session-2', proof2);
console.log(`[prova sessão 2] ${JSON.stringify(proof2)}`);
printCost('g6-permissions (2 sessões)', results);
