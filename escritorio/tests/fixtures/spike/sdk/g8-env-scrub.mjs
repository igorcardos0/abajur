// (g8) CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1 on Windows: does it cover the PowerShell tool as well as Bash?
// Canary credential-named variable with an obviously fake value (never ANTHROPIC_API_KEY).
import { query } from '@anthropic-ai/claude-agent-sdk';
import { SANDBOX_DIR, baseEnv, evidenceLogger, printCost, summarize } from './lib.mjs';

const CANARY = 'canario-spike-g8-valor-falso';
const log = evidenceLogger('g8-env-scrub');
const all = [];

async function runCase(scrub) {
  const env = baseEnv({
    AWS_SECRET_ACCESS_KEY: CANARY,
    ...(scrub ? { CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1' } : {}),
  });
  const outputs = [];
  const results = [];
  const q = query({
    prompt: [
      'Run these two tool calls, one at a time, then reply with: fim',
      '1) PowerShell tool: Write-Output "PS=[$env:AWS_SECRET_ACCESS_KEY]"',
      '2) Bash tool: echo "BASH=[$AWS_SECRET_ACCESS_KEY]"',
    ].join('\n'),
    options: {
      model: 'haiku',
      maxTurns: 5,
      cwd: SANDBOX_DIR,
      settingSources: [],
      strictMcpConfig: true,
      persistSession: false,
      tools: ['PowerShell', 'Bash'],
      env,
      canUseTool: async (_t, input) => ({ behavior: 'allow', updatedInput: input }),
    },
  });
  const toolNames = new Map();
  for await (const msg of q) {
    log.write(`message-scrub-${scrub}`, msg);
    console.log(`  ${summarize(msg)}`);
    if (msg.type === 'system' && msg.subtype === 'init')
      log.write('init-tools', {
        scrub,
        tools: msg.tools,
        powershell_path: msg.powershell_path ?? null,
      });
    if (msg.type === 'assistant')
      for (const b of msg.message.content) if (b.type === 'tool_use') toolNames.set(b.id, b.name);
    if (msg.type === 'user' && Array.isArray(msg.message.content)) {
      for (const b of msg.message.content) {
        if (b.type === 'tool_result') {
          const text = typeof b.content === 'string' ? b.content : JSON.stringify(b.content);
          outputs.push({ tool: toolNames.get(b.tool_use_id), text, leaked: text.includes(CANARY) });
        }
      }
    }
    if (msg.type === 'result') results.push(msg);
  }
  const summary = { scrub, outputs };
  log.write('summary', summary);
  console.log(`[scrub=${scrub}] ${JSON.stringify(summary)}`);
  all.push(...results);
}

await runCase(false);
await runCase(true);
printCost('g8-env-scrub', all);
console.log(`[log] ${log.file}`);
