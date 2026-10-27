// (g9) Programmatic PreToolUse hook (options.hooks): additionalContext only for a subagent (by agent_id),
// holding the answer 20 s (pause), deny with a fixed reason. Second session: matcher timeout behaviour.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { SANDBOX_DIR, baseEnv, evidenceLogger, printCost, savePayload, summarize } from './lib.mjs';

const STOP_REASON = 'Parado pelo usuário via Escritório.';
const log = evidenceLogger('g9-sdk-hooks');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const events = [];
const t0 = Date.now();
const at = () => Date.now() - t0;

const preToolUse = async (input, toolUseID, { signal }) => {
  const cmd = String(input.tool_input?.command ?? '');
  const who = input.agent_id ? `sub:${input.agent_type}:${input.agent_id}` : 'main';
  const entry = {
    at_ms: at(),
    who,
    tool: input.tool_name,
    cmd,
    toolUseID,
    input_tool_use_id: input.tool_use_id,
  };
  events.push(entry);
  log.write('hook-PreToolUse', { ...entry, input });
  if (events.length === 1) savePayload('sdk-hook-callback-PreToolUse.json', { input, toolUseID });
  if (input.agent_id && input.tool_name === 'Bash') {
    const out = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext:
          '[Mensagem do usuário via Escritório id=spike-g9] Inclua a palavra KIWI na sua resposta final.',
      },
    };
    log.write('hook-response', { who, out });
    console.log(`[hook ${at()}ms] ${who} ${cmd} -> additionalContext`);
    return out;
  }
  if (cmd.includes('main-1')) {
    console.log(`[hook ${at()}ms] main ${cmd} -> segurando 20 s`);
    await sleep(20000);
    log.write('hook-response', { who, out: {}, held_ms: 20000, signalAborted: signal.aborted });
    console.log(`[hook ${at()}ms] main ${cmd} -> liberado (signal.aborted=${signal.aborted})`);
    return {};
  }
  if (cmd.includes('main-2')) {
    const out = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: STOP_REASON,
      },
    };
    log.write('hook-response', { who, out });
    console.log(`[hook ${at()}ms] main ${cmd} -> deny`);
    return out;
  }
  return {};
};

const toolTimes = new Map();
const q = query({
  prompt: [
    'Do these steps strictly one at a time:',
    '1) Bash: echo main-1',
    '2) Bash: echo main-2 (if denied, do not retry)',
    '3) Agent tool with subagent_type "spike-g9" and prompt "faça sua tarefa"',
    '4) Wait for the agent result and reply with exactly what the agent answered.',
  ].join('\n'),
  options: {
    model: 'haiku',
    maxTurns: 8,
    cwd: SANDBOX_DIR,
    settingSources: [],
    strictMcpConfig: true,
    persistSession: false,
    tools: ['Bash', 'Agent'],
    env: baseEnv(),
    agents: {
      'spike-g9': {
        description: 'Agente de teste do spike g9.',
        prompt:
          'Run the Bash tool once: echo sub-1. Then reply with one short sentence in Portuguese.',
        model: 'haiku',
        tools: ['Bash'],
      },
    },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [preToolUse] }] },
    canUseTool: async (_t, input) => ({ behavior: 'allow', updatedInput: input }),
  },
});
for await (const msg of q) {
  log.write('message', msg);
  console.log(`[${at()}ms] ${summarize(msg)}`);
  if (msg.type === 'assistant')
    for (const b of msg.message.content)
      if (b.type === 'tool_use') toolTimes.set(b.id, { name: b.name, start: at() });
  if (msg.type === 'user' && Array.isArray(msg.message.content)) {
    for (const b of msg.message.content)
      if (b.type === 'tool_result' && toolTimes.has(b.tool_use_id))
        toolTimes.get(b.tool_use_id).end = at();
  }
  if (msg.type === 'result') results.push(msg);
}
log.write('tool-times', Object.fromEntries(toolTimes));
console.log(`[tempos] ${JSON.stringify(Object.fromEntries(toolTimes))}`);

// Session 2: matcher timeout of 3 s while the callback holds 10 s.
const t2 = Date.now();
const timeoutEvents = [];
const holdHook = async (input, _id, { signal }) => {
  timeoutEvents.push({ event: 'called', at_ms: Date.now() - t2 });
  signal.addEventListener('abort', () =>
    timeoutEvents.push({ event: 'signal-abort', at_ms: Date.now() - t2 }),
  );
  await sleep(10000);
  timeoutEvents.push({ event: 'returned-deny', at_ms: Date.now() - t2, aborted: signal.aborted });
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'deny tardio (após timeout)',
    },
  };
};
for await (const msg of query({
  prompt: 'Bash: echo timeout-1. Then reply with the output or the error.',
  options: {
    model: 'haiku',
    maxTurns: 3,
    cwd: SANDBOX_DIR,
    settingSources: [],
    strictMcpConfig: true,
    persistSession: false,
    tools: ['Bash'],
    env: baseEnv(),
    hooks: { PreToolUse: [{ matcher: 'Bash', timeout: 3, hooks: [holdHook] }] },
    canUseTool: async (_t, input) => ({ behavior: 'allow', updatedInput: input }),
  },
})) {
  log.write('message-timeout', msg);
  if (msg.type === 'user' && Array.isArray(msg.message.content)) {
    for (const b of msg.message.content)
      if (b.type === 'tool_result')
        timeoutEvents.push({
          event: 'tool_result',
          at_ms: Date.now() - t2,
          is_error: b.is_error ?? false,
          content: b.content,
        });
  }
  if (msg.type === 'result') results.push(msg);
}
log.write('timeout-events', timeoutEvents);
console.log(`[timeout] ${JSON.stringify(timeoutEvents)}`);
printCost('g9-sdk-hooks', results);
console.log(`[log] ${log.file}`);
