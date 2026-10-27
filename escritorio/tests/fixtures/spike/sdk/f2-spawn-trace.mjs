// (f2) Trace exactly how the SDK starts Claude Code, via the public spawnClaudeCodeProcess option.
// Usage: node f2-spawn-trace.mjs [--installed]
import { spawn } from 'node:child_process';
import { query } from '@anthropic-ai/claude-agent-sdk';
import {
  INSTALLED_CLAUDE,
  anonymize,
  baseEnv,
  evidenceLogger,
  printCost,
  summarize,
} from './lib.mjs';

const useInstalled = process.argv.includes('--installed');
const tag = useInstalled ? 'f2-spawn-trace-installed' : 'f2-spawn-trace-bundled';
const log = evidenceLogger(tag);
const results = [];

const options = {
  model: 'haiku',
  maxTurns: 1,
  tools: [],
  settingSources: [],
  strictMcpConfig: true,
  persistSession: false,
  env: baseEnv(),
  ...(useInstalled ? { pathToClaudeCodeExecutable: INSTALLED_CLAUDE } : {}),
  spawnClaudeCodeProcess: (spawnOptions) => {
    const { command, args, cwd, env, signal } = spawnOptions;
    const trace = {
      command,
      args,
      cwd: cwd ?? null,
      envKeys: Object.keys(env ?? {}).sort(),
      sdkAddedEnv: Object.fromEntries(
        Object.entries(env ?? {}).filter(([k]) => k.startsWith('CLAUDE')),
      ),
      hasSignal: signal instanceof AbortSignal,
    };
    log.write('spawn', trace);
    console.log(`[spawn] ${JSON.stringify(anonymize(trace))}`);
    // shell:false + absolute command (SR-097); same flags the SDK uses internally (sdk.mjs spawnLocalProcess).
    return spawn(command, args, {
      cwd,
      env,
      signal,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    });
  },
};

for await (const msg of query({ prompt: 'Reply with the single word: ok', options })) {
  log.write('message', msg);
  console.log(summarize(msg));
  if (msg.type === 'result') results.push(msg);
}
printCost(tag, results);
console.log(`[log] ${log.file}`);
