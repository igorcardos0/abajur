// The REAL host core driven by the scripted SDK (the double of the E2E), for the fixes of 2026-10-28: "aprovar para esta
// sessão" of a Write covers the next Write in the session folder (USO-05) but not `.git`; an exact command rule covers
// only the identical command, never the same program with other arguments (USO-05-CORR); a paused main thread is held
// at its next tool (USO-09); the mode asked is applied before the first prompt (USO-10) and reported by the init.
import { randomUUID } from 'node:crypto';

import { uuidv7 } from '@escritorio/contracts';
import { describe, expect, it, vi } from 'vitest';

import type { InteractionMessage } from '../protocol.ts';
import { validStartCommand } from '../test-support.ts';
import { createSessionHostWorker } from './host.ts';
import { createScriptedQueryFn, parseTestSdkScript, type TestSdkScript } from './scripted-sdk.ts';
import {
  createMemoryPort,
  FAKE_CWD,
  FAKE_ENV,
  FAKE_EXE,
  flush,
  type MemoryPort,
} from './test-fakes.ts';

const SESSION = 'sess-roteiro-uso-000001';

function setupWorker(script: TestSdkScript) {
  const port = createMemoryPort();
  const worker = createSessionHostWorker({
    port,
    query: createScriptedQueryFn(() => script),
    now: Date.now,
    uuid: uuidv7,
    randomUUID,
    exit: vi.fn<(code: number) => void>(),
    sourceEnv: FAKE_ENV,
    resolveBundled: () => FAKE_EXE,
    executableExists: (file) => file === FAKE_EXE,
    registerSecret: () => undefined,
    controlTimeoutMs: 1_000,
    sessionIdWaitMs: 1_000,
    closeWaitMs: 100,
  });
  return { port, worker };
}

async function until(condition: () => boolean, ticks = 400): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    if (condition()) return;
    await flush(1);
  }
  throw new Error('condition never held');
}

function cards(port: MemoryPort): InteractionMessage['interaction'][] {
  return port.of('interaction').map((m) => m.interaction);
}

function command(type: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { v: 1, type, cmdId: randomUUID(), ...fields };
}

async function deliver(port: MemoryPort, cmd: Record<string, unknown>): Promise<void> {
  port.deliver(cmd);
  await until(() => port.of('ack').some((a) => a.cmdId === cmd.cmdId));
  expect(port.of('ack').find((a) => a.cmdId === cmd.cmdId)?.ok).toBe(true);
}

function answer(
  card: InteractionMessage['interaction'] | undefined,
  decision: 'allow_once' | 'allow_session',
): Record<string, unknown> {
  if (card === undefined) throw new Error('no card');
  return command('answer_permission', {
    requestId: card.requestId,
    toolUseId: card.toolUseId,
    inputSha256: card.inputSha256,
    decision,
    ...(decision === 'allow_session' ? { sessionRuleConfirmedByMain: true } : {}),
  });
}

/** Tool results the scripted SDK reported (what the "CLI" did with each call). */
function toolResults(port: MemoryPort): Map<string, string> {
  const out = new Map<string, string>();
  for (const { event } of port.of('event')) {
    if (event.kind !== 'tool_end' && event.kind !== 'tool_error') continue;
    const block = (event.payload as { block?: { content?: unknown } }).block;
    if (event.tool_use_id !== undefined && typeof block?.content === 'string') {
      out.set(event.tool_use_id, block.content);
    }
  }
  return out;
}

describe('scripted SDK + host: the session rules of USO-05', () => {
  it('Write approved for the session covers the next Write in the folder, not .git; an exact command rule covers only the identical command', async () => {
    const file = (name: string) => `${FAKE_CWD}\\${name}`;
    const script = parseTestSdkScript({
      version: 1,
      sessionId: SESSION,
      steps: [
        { type: 'wait_input' },
        { type: 'init' },
        {
          type: 'permission',
          toolUseId: 'toolu_w1',
          toolName: 'Write',
          input: { file_path: file('ola.txt'), content: 'Olá' },
        },
        {
          type: 'permission',
          toolUseId: 'toolu_w2',
          toolName: 'Write',
          input: { file_path: file('ola2.txt'), content: 'Oi' },
        },
        {
          type: 'permission',
          toolUseId: 'toolu_w3',
          toolName: 'Edit',
          input: { file_path: file('.git\\config'), old_string: 'a', new_string: 'b' },
        },
        {
          type: 'permission',
          toolUseId: 'toolu_b1',
          toolName: 'Bash',
          input: { command: 'wc ola.txt' },
        },
        {
          // The same command as toolu_b1: the exact session rule covers it (no card).
          type: 'permission',
          toolUseId: 'toolu_b2',
          toolName: 'Bash',
          input: { command: 'wc ola.txt' },
        },
        {
          // A different command (an option added): the exact rule does NOT cover it — no prefix rule anymore.
          type: 'permission',
          toolUseId: 'toolu_b3',
          toolName: 'Bash',
          input: { command: 'wc -c ola.txt' },
        },
        { type: 'result', text: 'pronto' },
      ],
    });
    const { port } = setupWorker(script);
    port.deliver(validStartCommand({ cwd: FAKE_CWD }));
    await until(() => cards(port).length === 1);
    const w1 = cards(port)[0];
    expect(w1?.sessionRule).toEqual({
      toolName: 'Edit',
      ruleContent: '//c/Users/tester/Projetos/sandbox/**',
      scope: 'edit_folder',
      target: FAKE_CWD,
    });
    await deliver(port, answer(w1, 'allow_session'));
    // toolu_w2 never becomes a card; the .git edit does, and offers no rule.
    await until(() => cards(port).length === 2);
    const w3 = cards(port)[1];
    expect(w3?.toolUseId).toBe('toolu_w3');
    expect(w3?.sessionRule).toBeUndefined();
    expect(toolResults(port).get('toolu_w2')).toBe('Permitido pela regra da sessão (roteiro).');
    await deliver(port, answer(w3, 'allow_once'));

    await until(() => cards(port).length === 3);
    const b1 = cards(port)[2];
    expect(b1?.toolUseId).toBe('toolu_b1');
    expect(b1?.sessionRule).toEqual({
      toolName: 'Bash',
      ruleContent: 'wc ola.txt',
      scope: 'command',
      target: 'wc ola.txt',
    });
    await deliver(port, answer(b1, 'allow_session'));
    // The exact rule covers the identical command (toolu_b2, no card), but NOT a different one (toolu_b3, `-c` added):
    // there is no prefix rule, so `wc -c ola.txt` asks again (USO-05-CORR, hole #1 closed).
    await until(() => cards(port).length === 4);
    const b3 = cards(port)[3];
    expect(b3?.toolUseId).toBe('toolu_b3');
    expect(toolResults(port).get('toolu_b2')).toBe('Permitido pela regra da sessão (roteiro).');
    expect(b3?.sessionRule).toEqual({
      toolName: 'Bash',
      ruleContent: 'wc -c ola.txt',
      scope: 'command',
      target: 'wc -c ola.txt',
    });
    await deliver(port, answer(b3, 'allow_once'));
    await until(() => toolResults(port).has('toolu_b3'));
    expect(cards(port)).toHaveLength(4);
  });
});

describe('scripted SDK + host: pause of the main thread (USO-09) and the initial mode (USO-10)', () => {
  it('a paused main thread is held at its next tool until resume; the init reports the mode asked', async () => {
    const script = parseTestSdkScript({
      version: 1,
      sessionId: SESSION,
      steps: [
        { type: 'wait_input' },
        { type: 'init' },
        { type: 'pause', ms: 50 },
        {
          type: 'permission',
          toolUseId: 'toolu_p1',
          toolName: 'Bash',
          input: { command: 'npm test' },
        },
        { type: 'result', text: 'ok' },
      ],
    });
    const { port } = setupWorker(script);
    port.deliver(validStartCommand({ cwd: FAKE_CWD, permissionMode: 'plan' }));
    await until(() => port.of('started').length === 1);
    // USO-10: the scripted CLI got the mode before the first prompt and reports it.
    expect(port.of('started')[0]?.permissionMode).toBe('plan');
    await deliver(port, command('pause_agent', { agentId: null }));
    // The scripted step `pause` ends; the next tool call is held by the PreToolUse callback: no card.
    await new Promise((resolve) => setTimeout(resolve, 150));
    await flush(10);
    expect(cards(port)).toHaveLength(0);
    await deliver(port, command('resume_agent', { agentId: null }));
    await until(() => cards(port).length === 1);
    expect(cards(port)[0]?.toolUseId).toBe('toolu_p1');
  });
});
