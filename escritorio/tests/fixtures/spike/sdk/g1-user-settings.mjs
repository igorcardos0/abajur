// (g1) settingSources: ["user"] + strictMcpConfig: true. Reads system/init and the initialize response
// (agents, skills, MCP, plugins) and stops after one trivial turn. The real team agents are never invoked.
import { query } from '@anthropic-ai/claude-agent-sdk';
import {
  SANDBOX_DIR,
  anonymize,
  baseEnv,
  evidenceLogger,
  messageChannel,
  printCost,
  savePayload,
  summarize,
} from './lib.mjs';
import { mkdirSync } from 'node:fs';

const log = evidenceLogger('g1-user-settings');
mkdirSync(SANDBOX_DIR, { recursive: true });
const input = messageChannel();
const q = query({
  prompt: input,
  options: {
    model: 'haiku',
    maxTurns: 1,
    cwd: SANDBOX_DIR,
    settingSources: ['user'],
    strictMcpConfig: true,
    persistSession: false,
    env: baseEnv(),
    // Belt and braces: the trivial prompt never needs a subagent; deny Agent if the model tries.
    canUseTool: async (toolName) => ({
      behavior: 'deny',
      message: `spike: ${toolName} not allowed`,
    }),
  },
});

const init = await q.initializationResult();
log.write('initializationResult', init);
const agents = await q.supportedAgents();
log.write('supportedAgents', agents);
console.log(`[initialize] agents=${agents.length} commands=${init.commands?.length ?? '?'}`);

input.push('Reply with the single word: ok');
const results = [];
for await (const msg of q) {
  log.write('message', msg);
  console.log(summarize(msg));
  if (msg.type === 'system' && msg.subtype === 'init') {
    savePayload('system-init-g1-user.json', msg);
    const team = (msg.agents ?? []).filter(
      (a) => a === 'techlead' || a.startsWith('lead-') || a.includes('-'),
    );
    console.log(`[init] agents(${msg.agents?.length}): ${JSON.stringify(anonymize(msg.agents))}`);
    console.log(`[init] team-like agents: ${team.length}`);
    console.log(`[init] skills(${msg.skills?.length}): ${JSON.stringify(msg.skills)}`);
    console.log(`[init] mcp_servers: ${JSON.stringify(msg.mcp_servers)}`);
    console.log(
      `[init] plugins(${msg.plugins?.length}): ${JSON.stringify(anonymize(msg.plugins.map((p) => p.name)))}`,
    );
  }
  if (msg.type === 'result') {
    results.push(msg);
    input.end();
  }
}
printCost('g1-user-settings', results);
console.log(`[log] ${log.file}`);
