// (g7) Usage per assistant message, result usage/modelUsage/total_cost_usd, parent_tool_use_id and agent ids of
// a cheap test subagent defined through the `agents` option. Project canary hooks capture SubagentStart/Stop.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { SANDBOX_DIR, baseEnv, evidenceLogger, printCost, savePayload, summarize } from './lib.mjs';
import { activate, canaryFiles, readCanary, resetCanary } from './sandbox.mjs';

const RUN = 'g7-usage-hierarchy';
const log = evidenceLogger(RUN);
resetCanary(RUN);
const cleanup = activate({ hooks: true, mcp: false });
const results = [];
const rows = [];
const saved = new Set();
try {
  const q = query({
    prompt:
      'Use the Agent tool with subagent_type "spike-filho" and prompt "diga oi". Then reply with exactly what it answered.',
    options: {
      model: 'haiku',
      maxTurns: 4,
      cwd: SANDBOX_DIR,
      settingSources: ['project'],
      strictMcpConfig: true,
      persistSession: false,
      tools: ['Agent', 'Bash'],
      env: baseEnv({ SPIKE_RUN: RUN }),
      agents: {
        'spike-filho': {
          description: 'Agente de teste do spike. Responde curto.',
          prompt:
            'Use the Bash tool once to run: echo filho-bash. Then reply with exactly: filho-ok',
          model: 'haiku',
          tools: ['Bash'],
        },
      },
      canUseTool: async (_toolName, input) => ({ behavior: 'allow', updatedInput: input }),
    },
  });
  for await (const msg of q) {
    log.write('message', msg);
    console.log(summarize(msg));
    if (msg.type === 'assistant' || msg.type === 'user') {
      rows.push({
        type: msg.type,
        parent_tool_use_id: msg.parent_tool_use_id,
        agent_id: msg.agent_id ?? null,
        subagent_type: msg.subagent_type ?? null,
        parent_agent_id: msg.parent_agent_id ?? null,
        usage: msg.type === 'assistant' ? msg.message.usage : undefined,
        model: msg.type === 'assistant' ? msg.message.model : undefined,
        blocks: (Array.isArray(msg.message.content) ? msg.message.content : []).map(
          (b) => b.type + (b.name ? ':' + b.name : ''),
        ),
      });
      const isSub = msg.parent_tool_use_id !== null;
      const hasToolResult =
        Array.isArray(msg.message.content) &&
        msg.message.content.some((b) => b.type === 'tool_result');
      const key = `${msg.type}-${isSub ? 'sub' : 'main'}-${hasToolResult ? 'tr' : 'x'}`;
      if (!saved.has(key)) {
        saved.add(key);
        if (msg.type === 'assistant' && !isSub) savePayload('assistant-main.json', msg);
        if (msg.type === 'assistant' && isSub) savePayload('assistant-subagent.json', msg);
        if (msg.type === 'user' && isSub && hasToolResult)
          savePayload('user-tool-result-subagent.json', msg);
        if (msg.type === 'user' && !isSub && hasToolResult)
          savePayload('user-tool-result-agent.json', msg);
      }
    }
    if (
      msg.type === 'system' &&
      (msg.subtype === 'task_started' ||
        msg.subtype === 'task_notification' ||
        msg.subtype === 'task_progress')
    ) {
      if (!saved.has(msg.subtype)) {
        saved.add(msg.subtype);
        savePayload(`system-${msg.subtype}.json`, msg);
      }
    }
    if (msg.type === 'result') {
      results.push(msg);
      savePayload('result-success.json', msg);
    }
  }
} finally {
  cleanup();
}
log.write('rows', rows);
console.log('[linhas]');
for (const r of rows)
  console.log(
    `  ${JSON.stringify({ ...r, usage: r.usage ? { in: r.usage.input_tokens, out: r.usage.output_tokens, cc: r.usage.cache_creation_input_tokens, cr: r.usage.cache_read_input_tokens } : undefined })}`,
  );
const files = canaryFiles(RUN);
console.log(`[hooks] ${JSON.stringify(files)}`);
for (const f of files.filter((x) => /Subagent|PreToolUse|PostToolUse/.test(x))) {
  const c = readCanary(RUN, f);
  const p = c.payload;
  console.log(
    `  ${f}: agent_id=${p.agent_id ?? '-'} agent_type=${p.agent_type ?? '-'} tool_use_id=${p.tool_use_id ?? '-'} keys=${Object.keys(p).join(',')}`,
  );
  savePayload(`hooks-g7-${f.replace(/^\d+-/, '')}`, p);
}
const r = results.at(-1);
console.log(
  `[result] usage=${JSON.stringify(r?.usage)}\n  modelUsage=${JSON.stringify(r?.modelUsage)}\n  total_cost_usd=${r?.total_cost_usd}`,
);
printCost(RUN, results);
console.log(`[log] ${log.file}`);
