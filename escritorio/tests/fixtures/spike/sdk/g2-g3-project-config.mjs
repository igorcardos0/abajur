// (g2) SD-01: project hooks / allow / MCP with settingSources ["project"] vs ["user"] + strictMcpConfig.
// (g3) REC-07: tool_use_id seen by the project hook (stdin) vs the tool_use block id in the SDK stream.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { SANDBOX_DIR, baseEnv, evidenceLogger, printCost, savePayload, summarize } from './lib.mjs';
import { activate, canaryFiles, readCanary, resetCanary } from './sandbox.mjs';

const ALLOW_ONLY = process.argv.includes('--allow-only');
const PROMPT = ALLOW_ONLY
  ? 'Use the Bash tool to run exactly: echo spike > spike-g2.txt. Then reply with: done'
  : 'Use the Bash tool to run exactly: echo spike-g2. Then reply with the output only.';

async function runCase(run, settingSources, strictMcpConfig) {
  const log = evidenceLogger(run);
  resetCanary(run);
  const cleanup = activate();
  const canUseToolCalls = [];
  const streamToolUses = [];
  const results = [];
  let init;
  try {
    const q = query({
      prompt: PROMPT,
      options: {
        model: 'haiku',
        maxTurns: 3,
        cwd: SANDBOX_DIR,
        settingSources,
        strictMcpConfig,
        persistSession: false,
        tools: ['Bash'],
        env: baseEnv({ SPIKE_RUN: run }),
        stderr: (d) => log.write('stderr', d),
        canUseTool: async (toolName, input, opts) => {
          canUseToolCalls.push({
            toolName,
            input,
            toolUseID: opts.toolUseID,
            suggestions: opts.suggestions ?? null,
          });
          log.write('canUseTool', {
            toolName,
            input,
            toolUseID: opts.toolUseID,
            suggestions: opts.suggestions,
          });
          return { behavior: 'allow', updatedInput: input };
        },
      },
    });
    for await (const msg of q) {
      log.write('message', msg);
      console.log(`  ${summarize(msg)}`);
      if (msg.type === 'system' && msg.subtype === 'init') init = msg;
      if (msg.type === 'assistant') {
        for (const b of msg.message.content)
          if (b.type === 'tool_use') streamToolUses.push({ id: b.id, name: b.name });
      }
      if (msg.type === 'result') results.push(msg);
    }
  } finally {
    cleanup();
  }
  const files = canaryFiles(run);
  const summary = {
    run,
    settingSources,
    strictMcpConfig,
    canaryFiles: files,
    sessionStartHookRan: files.some((f) => f.includes('SessionStart')),
    mcpStarted: files.includes('MCP-STARTED'),
    initMcpServers: init?.mcp_servers ?? null,
    canUseToolCalls: canUseToolCalls.map((c) => ({
      toolName: c.toolName,
      toolUseID: c.toolUseID,
      suggestions: c.suggestions,
    })),
    streamToolUses,
  };
  log.write('summary', summary);
  console.log(`[${run}] ${JSON.stringify(summary)}`);
  printCost(run, results);
  return { summary, results, files, log };
}

if (ALLOW_ONLY) {
  // A Bash command that is not auto-approved as read-only (writes a file): proves whether the project allow rule applies.
  const c = await runCase('g2b-allow-project-strict', ['project'], true);
  const d = await runCase('g2b-allow-user-strict', ['user'], true);
  const { rmSync } = await import('node:fs');
  rmSync(`${SANDBOX_DIR}/spike-g2.txt`, { force: true });
  console.log(`[total] ${c.results.concat(d.results).reduce((s, r) => s + r.total_cost_usd, 0)}`);
  process.exit(0);
}
const a = await runCase('g2-project', ['project'], false);
const b = await runCase('g2-user-strict', ['user'], true);

// g3: compare ids (project run only, where the hook exists).
const pre = a.files.filter((f) => f.includes('PreToolUse')).map((f) => readCanary('g2-project', f));
const post = a.files
  .filter((f) => f.includes('PostToolUse'))
  .map((f) => readCanary('g2-project', f));
const comparison = a.summary.streamToolUses.map((t) => ({
  stream_id: t.id,
  pre_hook_ids: pre.map((p) => p.payload.tool_use_id),
  post_hook_ids: post.map((p) => p.payload.tool_use_id),
  equal_pre: pre.some((p) => p.payload.tool_use_id === t.id),
  equal_post: post.some((p) => p.payload.tool_use_id === t.id),
}));
a.log.write('g3-comparison', comparison);
console.log(`[g3] ${JSON.stringify(comparison)}`);
for (const f of a.files.filter((x) => x.endsWith('.json'))) {
  const c = readCanary('g2-project', f);
  savePayload(`hooks-${f.replace(/^\d+-/, '')}`, c.payload);
}
console.log(`[total] ${a.results.concat(b.results).reduce((s, r) => s + r.total_cost_usd, 0)}`);
