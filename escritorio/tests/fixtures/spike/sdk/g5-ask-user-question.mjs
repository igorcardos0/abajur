// (g5) AskUserQuestion answered by the host through canUseTool (behavior allow + updatedInput = questions + answers).
import { query } from '@anthropic-ai/claude-agent-sdk';
import { createHash } from 'node:crypto';
import { SANDBOX_DIR, baseEnv, evidenceLogger, printCost, savePayload, summarize } from './lib.mjs';

const log = evidenceLogger('g5-ask-user-question');
const results = [];
let answered;

const q = query({
  prompt:
    'Use the AskUserQuestion tool to ask me one question: "Prefere A ou B?" with header "Escolha" and exactly two options labelled "A" and "B". After my answer, reply with only the label I chose.',
  options: {
    model: 'haiku',
    maxTurns: 3,
    cwd: SANDBOX_DIR,
    settingSources: [],
    strictMcpConfig: true,
    persistSession: false,
    tools: ['AskUserQuestion'],
    env: baseEnv(),
    canUseTool: async (toolName, input, opts) => {
      const received = {
        toolName,
        input,
        toolUseID: opts.toolUseID,
        signalIsAbortSignal: opts.signal instanceof AbortSignal,
        signalAborted: opts.signal.aborted,
        suggestions: opts.suggestions ?? null,
        optionKeys: Object.keys(opts),
        inputSha256: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
      };
      log.write('canUseTool', received);
      console.log(`[canUseTool] ${JSON.stringify(received)}`);
      if (toolName !== 'AskUserQuestion')
        return { behavior: 'deny', message: 'spike: only AskUserQuestion' };
      const question = input.questions[0];
      // The host picks the SECOND option (B) to prove the model uses the host answer, not a default.
      const choice = question.options[1].label;
      const result = {
        behavior: 'allow',
        updatedInput: { questions: input.questions, answers: { [question.question]: choice } },
      };
      answered = { choice, result };
      log.write('canUseTool-response', result);
      savePayload('can-use-tool-ask-user-question.json', { received, response: result });
      return result;
    },
  },
});

for await (const msg of q) {
  log.write('message', msg);
  console.log(summarize(msg));
  if (
    msg.type === 'user' &&
    Array.isArray(msg.message.content) &&
    msg.message.content.some((b) => b.type === 'tool_result')
  ) {
    savePayload('user-tool-result-ask-user-question.json', msg);
  }
  if (msg.type === 'result') results.push(msg);
}
const final = results.at(-1);
const proof = {
  hostChoice: answered?.choice ?? null,
  modelFinal: final?.result ?? null,
  matches: final?.result?.trim() === answered?.choice,
};
log.write('proof', proof);
console.log(`[prova] ${JSON.stringify(proof)}`);
printCost('g5-ask-user-question', results);
console.log(`[log] ${log.file}`);
