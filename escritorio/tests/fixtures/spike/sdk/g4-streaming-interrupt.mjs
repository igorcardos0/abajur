// (g4) Streaming input + interrupt(): 2nd message mid-turn, interrupt during a slow tool, new message after,
// then interrupt({ cancelQueued: true }) with a queued message (SR-096) and close().
import { randomUUID } from 'node:crypto';
import { query } from '@anthropic-ai/claude-agent-sdk';
import {
  SANDBOX_DIR,
  baseEnv,
  evidenceLogger,
  messageChannel,
  printCost,
  summarize,
} from './lib.mjs';

const log = evidenceLogger('g4-streaming-interrupt');
const input = messageChannel();
const results = [];
const sent = [];
const send = (text) => {
  const uuid = randomUUID();
  sent.push({ uuid, text });
  log.write('sent', { uuid, text });
  console.log(`>> enviado ${uuid}: ${text}`);
  input.push(text, { uuid });
  return uuid;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const q = query({
  prompt: input,
  options: {
    model: 'haiku',
    maxTurns: 6,
    cwd: SANDBOX_DIR,
    settingSources: [],
    strictMcpConfig: true,
    persistSession: false,
    tools: ['Bash'],
    env: baseEnv(),
    canUseTool: async (_toolName, toolInput) => ({ behavior: 'allow', updatedInput: toolInput }),
  },
});

let phase = 1;
let queuedUuid;
let phaseTimer = Date.now();
const t0 = Date.now();
send('Use the Bash tool to run exactly: sleep 20 && echo fim-1. Then reply with the output.');

for await (const msg of q) {
  log.write('message', msg);
  const ms = Date.now() - t0;
  console.log(`[${ms}ms] ${summarize(msg)}`);
  const isToolUse =
    msg.type === 'assistant' && msg.message.content.some((b) => b.type === 'tool_use');

  if (phase === 1 && isToolUse) {
    // Second message while the slow tool runs, then a plain interrupt.
    queuedUuid = send('Reply only with the word BANANA.');
    await sleep(2000);
    const receipt = await q.interrupt();
    log.write('interrupt-receipt-plain', receipt);
    console.log(`[interrupt simples] recibo=${JSON.stringify(receipt)} (fila: ${queuedUuid})`);
    phase = 2;
    phaseTimer = Date.now();
  } else if (msg.type === 'result') {
    results.push(msg);
    log.write('result-phase', {
      phase,
      subtype: msg.subtype,
      is_error: msg.is_error,
      result: msg.result ?? null,
      errors: msg.errors ?? null,
      terminal_reason: msg.terminal_reason ?? null,
      user_message_uuids: msg.user_message_uuids ?? null,
    });
    console.log(
      `[fase ${phase}] result subtype=${msg.subtype} terminal_reason=${msg.terminal_reason ?? '-'} uuids=${JSON.stringify(msg.user_message_uuids ?? msg.user_message_uuid ?? null)}`,
    );
    if (phase === 2 && Date.now() - phaseTimer > 0) {
      // Results after the interrupt: interrupted turn, then possibly the queued BANANA turn.
      if (msg.result?.includes('BANANA') || results.length >= 2) {
        phase = 3;
        send('Reply only with the word DEPOIS.');
      }
    } else if (phase === 3) {
      phase = 4;
      send('Use the Bash tool to run exactly: sleep 20 && echo fim-2. Then reply with the output.');
    } else if (phase === 5) {
      phase = 6;
      // Wait a bit to see whether the cancelled queued message would still run.
      setTimeout(() => {
        log.write('close', { at_ms: Date.now() - t0 });
        console.log('[close] input.end() + q.close()');
        input.end();
        q.close();
      }, 8000);
    }
  } else if (phase === 4 && isToolUse) {
    queuedUuid = send('Reply only with the word CEREJA.');
    await sleep(2000);
    const receipt = await q.interrupt({ cancelQueued: true });
    log.write('interrupt-receipt-cancel-queued', receipt);
    console.log(`[interrupt cancelQueued] recibo=${JSON.stringify(receipt)} (fila: ${queuedUuid})`);
    phase = 5;
  }
}
log.write('sent-summary', sent);
console.log(`[fim] fase=${phase} results=${results.length}`);
printCost('g4-streaming-interrupt', results);
console.log(`[log] ${log.file}`);
