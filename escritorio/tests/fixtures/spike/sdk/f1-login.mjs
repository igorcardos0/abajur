// (f1) Claude Code login without API key; (f2) same probe with pathToClaudeCodeExecutable.
// Usage: node f1-login.mjs [--installed] [--tag <name>]
import { query } from '@anthropic-ai/claude-agent-sdk';
import {
  INSTALLED_CLAUDE,
  baseEnv,
  evidenceLogger,
  printCost,
  savePayload,
  summarize,
} from './lib.mjs';

const useInstalled = process.argv.includes('--installed');
const tagIndex = process.argv.indexOf('--tag');
const tag = tagIndex > 0 ? process.argv[tagIndex + 1] : useInstalled ? 'f2-installed' : 'f1-login';
const log = evidenceLogger(tag);

const env = baseEnv();
for (const forbidden of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) {
  if (forbidden in env) throw new Error(`${forbidden} must not be in env`);
}
log.write('runtime', {
  execPath: process.execPath,
  versions: { node: process.versions.node, electron: process.versions.electron ?? null },
  ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE ?? null,
  envKeys: Object.keys(env),
});
console.log(`[runtime] node=${process.versions.node} electron=${process.versions.electron ?? '-'}`);

const options = {
  model: 'haiku',
  maxTurns: 1,
  tools: [],
  settingSources: [],
  strictMcpConfig: true,
  persistSession: false,
  env,
  stderr: (data) => log.write('stderr', data),
  ...(useInstalled ? { pathToClaudeCodeExecutable: INSTALLED_CLAUDE } : {}),
};
log.write('options', { ...options, env: Object.keys(env), stderr: 'fn' });

const results = [];
const started = Date.now();
try {
  for await (const msg of query({ prompt: 'Reply with the single word: ok', options })) {
    log.write('message', msg);
    console.log(summarize(msg));
    if (msg.type === 'system' && msg.subtype === 'init' && !useInstalled && tag === 'f1-login') {
      savePayload('system-init-f1.json', msg);
    }
    if (msg.type === 'result') results.push(msg);
  }
} catch (error) {
  log.write('error', String(error?.stack ?? error));
  console.log(`[erro] ${error?.message ?? error}`);
  process.exitCode = 1;
}
console.log(`[tempo] ${Date.now() - started} ms`);
printCost(tag, results);
console.log(`[log] ${log.file}`);
// Inside an Electron utilityProcess the parentPort keeps the process alive after the query ends.
if (process.parentPort) process.exit(process.exitCode ?? 0);
