// Scripted SDK (QA-211): format, file reader and the behaviour of the scripted `query()`. No real timers: the `pause`
// step uses an injected sleep, and progress is driven with setImmediate ticks.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type {
  CanUseTool,
  Options,
  PermissionResult,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { afterAll, describe, expect, it, vi } from 'vitest';

import {
  createScriptedQueryFn,
  createScriptedQueryFnFromFile,
  MAX_PLAN_REPEATS,
  MAX_SCRIPT_BYTES,
  MAX_SCRIPT_STEPS,
  parseTestSdkScript,
  readTestSdkScriptFile,
  ScriptedQuery,
  ScriptedSdkError,
  type TestSdkScript,
} from './scripted-sdk.ts';
import { flush } from './test-fakes.ts';

const EXAMPLE = path.join(import.meta.dirname, 'scripts', 'f4-roteiro.json');
const SESSION = 'sess-roteiro-0000000001';
const tmp = mkdtempSync(path.join(os.tmpdir(), 'escritorio-roteiro-'));
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------------ helpers

/** A streaming input the test feeds. */
function inputQueue() {
  const items: SDKUserMessage[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  let n = 0;
  const iterable: AsyncIterable<SDKUserMessage> = {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        for (;;) {
          const item = items.shift();
          if (item !== undefined) return { done: false, value: item };
          if (ended) return { done: true, value: undefined };
          await new Promise<void>((r) => {
            wake = r;
          });
        }
      },
    }),
  };
  return {
    iterable,
    push(text: string): string {
      n += 1;
      const uuid = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      items.push({
        type: 'user',
        message: { role: 'user', content: text },
        parent_tool_use_id: null,
        uuid,
      } as SDKUserMessage);
      wake?.();
      return uuid;
    },
    end() {
      ended = true;
      wake?.();
    },
  };
}

interface Asked {
  readonly toolName: string;
  readonly input: Record<string, unknown>;
  readonly toolUseID: string;
  readonly signal: AbortSignal;
  readonly title: string | undefined;
  resolve(result: PermissionResult | null): void;
  reject(err: Error): void;
}

function fakeCanUseTool() {
  const asked: Asked[] = [];
  const canUseTool: CanUseTool = (toolName, input, options) =>
    new Promise<PermissionResult | null>((resolve, reject) => {
      const entry: Asked = {
        toolName,
        input,
        toolUseID: options.toolUseID,
        signal: options.signal,
        title: options.title,
        resolve,
        reject,
      };
      asked.push(entry);
      // Like the host's broker: an abort of the SDK signal settles the request with a deny.
      options.signal.addEventListener('abort', () => {
        resolve({ behavior: 'deny', message: 'abortado' });
      });
    });
  return { canUseTool, asked };
}

let seq = 0;
const uuid = (): string => {
  seq += 1;
  return `10000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
};

function start(
  script: TestSdkScript,
  over: { canUseTool?: CanUseTool | null; abort?: AbortController; sleep?: ScriptedSleep } = {},
) {
  const input = inputQueue();
  const fake = fakeCanUseTool();
  const options = {
    cwd: 'C:\\Projetos\\loja',
    permissionMode: 'default',
    ...(over.canUseTool === null ? {} : { canUseTool: over.canUseTool ?? fake.canUseTool }),
    ...(over.abort === undefined ? {} : { abortController: over.abort }),
  } as Options;
  const q = new ScriptedQuery(script, input.iterable, options, {
    randomUUID: uuid,
    ...(over.sleep === undefined ? {} : { sleep: over.sleep }),
  });
  const out: Record<string, unknown>[] = [];
  let error: unknown;
  let done = false;
  void (async () => {
    try {
      for await (const m of q) out.push(m as Record<string, unknown>);
    } catch (err) {
      error = err;
    }
    done = true;
  })();
  return {
    q,
    input,
    asked: fake.asked,
    out,
    get done() {
      return done;
    },
    get error() {
      return error;
    },
  };
}
type ScriptedSleep = (ms: number, signal: AbortSignal) => Promise<void>;

async function until(condition: () => boolean, ticks = 200): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    if (condition()) return;
    await flush(1);
  }
  throw new Error('condition never held');
}

function script(steps: unknown[], over: Record<string, unknown> = {}): TestSdkScript {
  return parseTestSdkScript({ version: 1, sessionId: SESSION, steps, ...over });
}

/** Texts of the assistant text blocks, in order. */
function texts(out: readonly Record<string, unknown>[]): string[] {
  return out.flatMap((m) => {
    if (m.type !== 'assistant') return [];
    const content = (m.message as { content: { type: string; text?: string }[] }).content;
    return content.flatMap((b) => (b.type === 'text' && b.text !== undefined ? [b.text] : []));
  });
}
function toolResults(out: readonly Record<string, unknown>[]) {
  return out.flatMap((m) => {
    if (m.type !== 'user') return [];
    return (
      m.message as {
        content: { tool_use_id: string; content: string; is_error: boolean }[];
      }
    ).content;
  });
}
function toolUses(out: readonly Record<string, unknown>[]): string[] {
  return out.flatMap((m) => {
    if (m.type !== 'assistant') return [];
    const content = (m.message as { content: { type: string; id?: string }[] }).content;
    return content.flatMap((b) => (b.type === 'tool_use' && b.id !== undefined ? [b.id] : []));
  });
}

const BASH = (id: string, command: string, extra: Record<string, unknown> = {}) => ({
  type: 'permission',
  toolUseId: id,
  toolName: 'Bash',
  input: { command },
  afterAllow: `ok ${id}`,
  afterDeny: `não ${id}`,
  ...extra,
});

// ------------------------------------------------------------------------------------------ format

describe('script format', () => {
  it('the F4 example script is valid and covers question, plan and Bash cards', () => {
    const s = readTestSdkScriptFile(EXAMPLE);
    const kinds = s.steps.map((step) => step.type);
    expect(kinds).toContain('question');
    expect(kinds).toContain('plan');
    expect(s.steps.filter((step) => step.type === 'permission').length).toBeGreaterThanOrEqual(5);
  });

  it.each([
    ['wrong version', { version: 2, steps: [{ type: 'init' }] }],
    ['extra top field', { version: 1, steps: [{ type: 'init' }], extra: 1 }],
    ['no steps', { version: 1, steps: [] }],
    ['unknown step', { version: 1, steps: [{ type: 'shell', command: 'dir' }] }],
    ['extra step field', { version: 1, steps: [{ type: 'init', cwd: 'C:\\' }] }],
    [
      'too many steps',
      { version: 1, steps: Array.from({ length: MAX_SCRIPT_STEPS + 1 }, () => ({ type: 'init' })) },
    ],
    ['bad session id', { version: 1, sessionId: 'x', steps: [{ type: 'init' }] }],
    ['empty text', { version: 1, steps: [{ type: 'text', text: '' }] }],
    ['text too long', { version: 1, steps: [{ type: 'text', text: 'x'.repeat(8_001) }] }],
    ['pause too long', { version: 1, steps: [{ type: 'pause', ms: 10_001 }] }],
    [
      'one option only',
      {
        version: 1,
        steps: [
          {
            type: 'question',
            toolUseId: 'toolu_q',
            questions: [
              { question: 'Q?', header: 'H', options: [{ label: 'A', description: '' }] },
            ],
          },
        ],
      },
    ],
    [
      'a constructor key in a tool input',
      {
        version: 1,
        steps: [
          { type: 'permission', toolUseId: 't1', toolName: 'Bash', input: { constructor: 'x' } },
        ],
      },
    ],
    [
      'nested tool input',
      {
        version: 1,
        steps: [
          { type: 'permission', toolUseId: 't1', toolName: 'Bash', input: { command: { x: 1 } } },
        ],
      },
    ],
    [
      'bad tool name',
      {
        version: 1,
        steps: [{ type: 'permission', toolUseId: 't1', toolName: 'Bash Tool', input: {} }],
      },
    ],
    [
      'tool_use id too long for a repeat',
      { version: 1, steps: [{ type: 'plan', toolUseId: 'a'.repeat(121), plan: 'p' }] },
    ],
    [
      'duplicate tool_use id',
      { version: 1, steps: [BASH('toolu_dup', 'a'), BASH('toolu_dup', 'b')] },
    ],
  ])('refuses %s', (_name, raw) => {
    expect(() => parseTestSdkScript(raw)).toThrow(ScriptedSdkError);
  });

  it('drops a __proto__ key of a tool input (the parsed input keeps a plain prototype)', () => {
    const s = parseTestSdkScript({
      version: 1,
      steps: [
        {
          type: 'permission',
          toolUseId: 't1',
          toolName: 'Bash',
          input: JSON.parse('{"__proto__":{"polluted":1},"command":"ls"}') as unknown,
        },
      ],
    });
    const step = s.steps[0];
    if (step?.type !== 'permission') throw new Error('unreachable');
    expect(Object.keys(step.input)).toEqual(['command']);
    expect(Object.getPrototypeOf(step.input)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('applies the defaults: afterSteps idle, plan ifDenied continue, multiSelect false', () => {
    const s = script([
      { type: 'plan', toolUseId: 'p1', plan: 'x' },
      {
        type: 'question',
        toolUseId: 'q1',
        questions: [
          {
            question: 'Q?',
            header: 'H',
            options: [
              { label: 'A', description: '' },
              { label: 'B', description: '' },
            ],
          },
        ],
      },
    ]);
    expect(s.afterSteps).toBe('idle');
    expect(s.steps[0]).toMatchObject({ ifDenied: 'continue' });
    expect(s.steps[1]).toMatchObject({ questions: [{ multiSelect: false }] });
  });
});

describe('readTestSdkScriptFile', () => {
  function write(name: string, content: string | Buffer): string {
    const file = path.join(tmp, name);
    writeFileSync(file, content);
    return file;
  }
  const valid = JSON.stringify({ version: 1, steps: [{ type: 'init' }] });

  it('reads a valid file, with or without a UTF-8 BOM', () => {
    expect(readTestSdkScriptFile(write('ok.json', valid)).steps).toHaveLength(1);
    expect(readTestSdkScriptFile(write('bom.json', `\uFEFF${valid}`)).steps).toHaveLength(1);
  });

  it.each<[string, () => string, ScriptedSdkError['code']]>([
    ['a relative path', () => 'roteiro.json', 'script_path'],
    ['a file that is not .json', () => write('x.txt', valid), 'script_path'],
    ['a missing file', () => path.join(tmp, 'nao-existe.json'), 'script_unreadable'],
    [
      'a folder',
      () => {
        const dir = path.join(tmp, 'pasta.json');
        mkdirSync(dir, { recursive: true });
        return dir;
      },
      'script_unreadable',
    ],
    [
      'a file above 256 KiB',
      () => write('big.json', ' '.repeat(MAX_SCRIPT_BYTES + 1)),
      'script_too_large',
    ],
    [
      'invalid UTF-8',
      () => write('latin1.json', Buffer.from([0x7b, 0xe9, 0x7d])),
      'script_invalid',
    ],
    ['invalid JSON', () => write('broken.json', '{"version":1,'), 'script_invalid'],
    [
      'a valid JSON with a bad script',
      () => write('bad.json', '{"version":1,"steps":[]}'),
      'script_invalid',
    ],
  ])('refuses %s with a generic error (no path, no content)', (_name, file, code) => {
    const target = file();
    let caught: unknown;
    try {
      readTestSdkScriptFile(target);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ScriptedSdkError);
    expect((caught as ScriptedSdkError).code).toBe(code);
    expect((caught as Error).message).toBe('Roteiro de teste do SDK inválido.');
    expect((caught as Error).message).not.toContain(tmp);
  });

  it('a QueryFn over a bad file throws at query(), like a failed spawn', () => {
    const queryFn = createScriptedQueryFnFromFile(write('bad2.json', 'nope'));
    expect(() => queryFn({ prompt: inputQueue().iterable, options: {} })).toThrow(ScriptedSdkError);
  });
});

// ------------------------------------------------------------------------------------------ behaviour

describe('ScriptedQuery', () => {
  it('pulls the input, emits init and text, asks a question and reports the answer', async () => {
    const s = start(
      script([
        { type: 'wait_input' },
        { type: 'init' },
        { type: 'text', text: 'Olá, sou o TechLead.' },
        {
          type: 'question',
          toolUseId: 'toolu_q1',
          questions: [
            {
              question: 'Qual estilo?',
              header: 'Estilo',
              options: [
                { label: 'Clean', description: 'claro' },
                { label: 'Vibrante', description: 'forte' },
              ],
            },
          ],
          afterAllow: 'Anotado.',
        },
        { type: 'result', text: 'fim' },
      ]),
    );
    s.input.push('Uma landing page');
    await until(() => s.asked.length === 1);
    expect(s.q.received).toHaveLength(1);
    const init = s.out[0];
    expect(init).toMatchObject({
      type: 'system',
      subtype: 'init',
      session_id: SESSION,
      permissionMode: 'default',
      cwd: 'C:\\Projetos\\loja',
      claude_code_version: 'roteiro-1',
    });
    expect(init?.capabilities).toContain('interrupt_cancel_queued_v1');
    expect(texts(s.out)).toEqual(['Olá, sou o TechLead.']);
    const asked = s.asked[0];
    expect(asked?.toolName).toBe('AskUserQuestion');
    expect(asked?.toolUseID).toBe('toolu_q1');
    expect(asked?.input).toEqual({
      questions: [
        {
          question: 'Qual estilo?',
          header: 'Estilo',
          multiSelect: false,
          options: [
            { label: 'Clean', description: 'claro' },
            { label: 'Vibrante', description: 'forte' },
          ],
        },
      ],
    });
    expect(toolUses(s.out)).toEqual(['toolu_q1']); // the tool_use goes out BEFORE the card
    asked?.resolve({
      behavior: 'allow',
      updatedInput: { ...asked.input, answers: { 'Qual estilo?': 'Clean' } },
    });
    await until(() => s.out.some((m) => m.type === 'result'));
    expect(toolResults(s.out)).toEqual([
      {
        type: 'tool_result',
        tool_use_id: 'toolu_q1',
        content: 'O usuário respondeu: "Qual estilo?"="Clean"',
        is_error: false,
      },
    ]);
    expect(texts(s.out)).toEqual(['Olá, sou o TechLead.', 'Anotado.']);
    expect(s.out.at(-1)).toMatchObject({
      type: 'result',
      subtype: 'success',
      result: 'fim',
      is_error: false,
    });
    expect(s.done).toBe(false); // idle after the steps, like the CLI waiting for input
    s.input.push('mais uma');
    await until(() => texts(s.out).length === 3);
    expect(texts(s.out).at(-1)).toBe('Mensagem recebida (roteiro de teste).');
    s.input.end();
    await until(() => s.done);
    expect(s.q.finished).toBe(true);
  });

  it('a denied plan with ifDenied repeat is proposed again under a new tool_use id until approved', async () => {
    const s = start(
      script([
        { type: 'init' },
        {
          type: 'plan',
          toolUseId: 'toolu_plan',
          plan: '1. a',
          ifDenied: 'repeat',
          afterAllow: 'aprovado',
          afterDeny: 'ajustando',
        },
      ]),
    );
    await until(() => s.asked.length === 1);
    expect(s.asked[0]).toMatchObject({ toolName: 'ExitPlanMode', input: { plan: '1. a' } });
    s.asked[0]?.resolve({ behavior: 'deny', message: 'Mude o passo 2.' });
    await until(() => s.asked.length === 2);
    expect(s.asked[1]?.toolUseID).toBe('toolu_plan_r1');
    s.asked[1]?.resolve({ behavior: 'allow', updatedInput: { plan: '1. a' } });
    await until(() => texts(s.out).includes('aprovado'));
    expect(toolResults(s.out)).toEqual([
      {
        type: 'tool_result',
        tool_use_id: 'toolu_plan',
        content: 'Mude o passo 2.',
        is_error: true,
      },
      {
        type: 'tool_result',
        tool_use_id: 'toolu_plan_r1',
        content: 'O usuário aprovou o plano.',
        is_error: false,
      },
    ]);
    expect(texts(s.out)).toEqual(['ajustando', 'aprovado']);
  });

  it(`a plan denied every time stops after ${String(MAX_PLAN_REPEATS)} repeats`, async () => {
    const s = start(
      script([{ type: 'plan', toolUseId: 'p', plan: 'x', ifDenied: 'repeat' }, { type: 'result' }]),
    );
    for (let i = 0; i <= MAX_PLAN_REPEATS; i += 1) {
      await until(() => s.asked.length === i + 1);
      s.asked[i]?.resolve({ behavior: 'deny', message: 'não' });
    }
    await until(() => s.out.some((m) => m.type === 'result'));
    expect(s.asked).toHaveLength(MAX_PLAN_REPEATS + 1);
  });

  it('allow once, allow for the session (rule C1: the same command is not asked again) and deny', async () => {
    const s = start(
      script([
        BASH('toolu_once', 'npm --version', { title: 'Claude quer rodar npm' }),
        BASH('toolu_sess', 'npm run build'),
        BASH('toolu_rule', '  npm run build  '),
        BASH('toolu_other', 'npm test'),
        BASH('toolu_deny', 'rm -rf dist'),
        { type: 'result' },
      ]),
    );
    await until(() => s.asked.length === 1);
    expect(s.asked[0]?.title).toBe('Claude quer rodar npm');
    s.asked[0]?.resolve({ behavior: 'allow', updatedInput: { command: 'npm --version' } });
    await until(() => s.asked.length === 2);
    s.asked[1]?.resolve({
      behavior: 'allow',
      updatedInput: { command: 'npm run build' },
      updatedPermissions: [
        {
          type: 'addRules',
          rules: [{ toolName: 'Bash', ruleContent: 'npm run build' }],
          behavior: 'allow',
          destination: 'session',
        },
        // Ignored: only session allow rules count.
        {
          type: 'addRules',
          rules: [{ toolName: 'Bash' }],
          behavior: 'allow',
          destination: 'userSettings',
        },
        {
          type: 'addRules',
          rules: [{ toolName: 'Bash' }],
          behavior: 'deny',
          destination: 'session',
        },
        { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
      ],
    });
    // toolu_rule is covered by the session rule: the next card is already toolu_other.
    await until(() => s.asked.length === 3);
    expect(s.asked[2]?.toolUseID).toBe('toolu_other');
    s.asked[2]?.resolve({ behavior: 'allow' });
    await until(() => s.asked.length === 4);
    s.asked[3]?.resolve({ behavior: 'deny', message: 'O usuário negou esta ação.' });
    await until(() => s.out.some((m) => m.type === 'result'));
    expect(toolResults(s.out).map((r) => [r.tool_use_id, r.is_error])).toEqual([
      ['toolu_once', false],
      ['toolu_sess', false],
      ['toolu_rule', false],
      ['toolu_other', false],
      ['toolu_deny', true],
    ]);
    expect(toolResults(s.out)[2]?.content).toBe('Permitido pela regra da sessão (roteiro).');
    expect(texts(s.out)).toEqual([
      'ok toolu_once',
      'ok toolu_sess',
      'ok toolu_rule',
      'ok toolu_other',
      'não toolu_deny',
    ]);
  });

  it('a WebFetch domain rule and a whole-tool rule also skip the card', async () => {
    const s = start(
      script([
        {
          type: 'permission',
          toolUseId: 'w1',
          toolName: 'WebFetch',
          input: { url: 'https://example.com/a' },
        },
        {
          type: 'permission',
          toolUseId: 'w2',
          toolName: 'WebFetch',
          input: { url: 'https://example.com/b' },
        },
        { type: 'permission', toolUseId: 'w3', toolName: 'WebFetch', input: { url: 'não é url' } },
        { type: 'permission', toolUseId: 'r1', toolName: 'Read', input: { file_path: 'a' } },
        { type: 'permission', toolUseId: 'r2', toolName: 'Read', input: { file_path: 'b' } },
        { type: 'result' },
      ]),
    );
    await until(() => s.asked.length === 1);
    s.asked[0]?.resolve({
      behavior: 'allow',
      updatedPermissions: [
        {
          type: 'addRules',
          rules: [{ toolName: 'WebFetch', ruleContent: 'domain:example.com' }],
          behavior: 'allow',
          destination: 'session',
        },
      ],
    });
    await until(() => s.asked.length === 2);
    expect(s.asked[1]?.toolUseID).toBe('w3');
    s.asked[1]?.resolve({ behavior: 'deny', message: 'não' });
    await until(() => s.asked.length === 3);
    s.asked[2]?.resolve({
      behavior: 'allow',
      updatedPermissions: [
        {
          type: 'addRules',
          rules: [{ toolName: 'Read' }],
          behavior: 'allow',
          destination: 'session',
        },
      ],
    });
    await until(() => s.out.some((m) => m.type === 'result'));
    expect(s.asked.map((a) => a.toolUseID)).toEqual(['w1', 'w3', 'r1']);
  });

  it('interrupt aborts the pending card, answers a receipt and resumes at the next turn', async () => {
    const s = start(
      script([
        { type: 'wait_input' },
        { type: 'init' },
        BASH('toolu_pending', 'npm test'),
        { type: 'text', text: 'não deveria sair' },
        { type: 'wait_input' },
        { type: 'text', text: 'segundo turno' },
        { type: 'result' },
      ]),
    );
    s.input.push('primeira');
    await until(() => s.asked.length === 1);
    const queued = s.input.push('segunda (ainda na fila do CLI)');
    await flush(2);
    const receipt = await s.q.interrupt();
    expect(receipt).toEqual({ still_queued: [queued] });
    expect(s.asked[0]?.signal.aborted).toBe(true);
    await until(() => s.out.some((m) => m.type === 'result'));
    expect(s.out.find((m) => m.type === 'result')).toMatchObject({
      subtype: 'error_during_execution',
      is_error: true,
    });
    expect(toolResults(s.out)[0]).toMatchObject({ tool_use_id: 'toolu_pending', is_error: true });
    // The queued message starts the next turn.
    await until(() => texts(s.out).includes('segundo turno'));
    expect(texts(s.out)).not.toContain('não deveria sair');
    expect(texts(s.out)).not.toContain('não toolu_pending');
    expect(s.q.interruptCalls).toEqual([undefined]);
  });

  it('interrupt with cancelQueued drops what the CLI had not started; idle, it interrupts nothing', async () => {
    const s = start(
      script([{ type: 'wait_input' }, { type: 'wait_input' }, { type: 'text', text: 'depois' }]),
    );
    s.input.push('a');
    await until(() => s.q.received.length === 1);
    // Waiting for input: nothing to interrupt, and the message is not consumed yet.
    expect(await s.q.interrupt({ cancelQueued: true })).toEqual({
      still_queued: [],
      cancelled: [],
    });
    await flush(2);
    expect(s.out).toHaveLength(0);
    const second = s.input.push('b');
    await until(() => s.q.received.length === 2);
    expect(second).toMatch(/-000000000002$/);
    await until(() => texts(s.out).includes('depois'));
    // A queued message is cancelled while a step runs.
    const t = start(
      script([
        { type: 'wait_input' },
        BASH('x', 'ls'),
        { type: 'wait_input' },
        { type: 'text', text: 'nunca' },
      ]),
    );
    t.input.push('1');
    await until(() => t.asked.length === 1);
    const dropped = t.input.push('2');
    await flush(2);
    expect(await t.q.interrupt({ cancelQueued: true })).toEqual({
      still_queued: [],
      cancelled: [dropped],
    });
    t.input.end();
    await until(() => t.done);
    expect(texts(t.out)).not.toContain('nunca');
  });

  it('a pause is interruptible; the end step and close() end the stream', async () => {
    const sleeps: { ms: number; signal: AbortSignal; resolve: () => void }[] = [];
    const sleep: ScriptedSleep = (ms, signal) =>
      new Promise<void>((resolve) => {
        sleeps.push({ ms, signal, resolve });
        signal.addEventListener('abort', () => {
          resolve();
        });
      });
    const s = start(
      script([
        { type: 'pause', ms: 5_000 },
        { type: 'text', text: 'depois da pausa' },
        { type: 'pause', ms: 10 },
        { type: 'text', text: 'nunca' },
        { type: 'end' },
      ]),
      { sleep },
    );
    await until(() => sleeps.length === 1);
    expect(sleeps[0]?.ms).toBe(5_000);
    sleeps[0]?.resolve();
    await until(() => sleeps.length === 2);
    expect(texts(s.out)).toEqual(['depois da pausa']);
    await s.q.interrupt();
    expect(sleeps[1]?.signal.aborted).toBe(true);
    // No later turn boundary: the turn ends with an error result and the CLI idles until its input ends.
    await until(() => s.out.some((m) => m.type === 'result'));
    expect(s.out.at(-1)).toMatchObject({ type: 'result', subtype: 'error_during_execution' });
    expect(texts(s.out)).not.toContain('nunca');
    s.input.end();
    await until(() => s.done);

    const e = start(
      script([{ type: 'text', text: 'a' }, { type: 'end' }, { type: 'text', text: 'b' }]),
    );
    await until(() => e.done);
    expect(texts(e.out)).toEqual(['a']);
    expect(e.error).toBeUndefined();

    const c = start(script([{ type: 'wait_input' }]));
    c.q.close();
    c.q.close();
    await until(() => c.done);
    expect(c.q.closeCalls).toBe(2);
  });

  it('the default pause is a real timer (here on the fake clock), cut short by an interrupt', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const s = start(
        script([
          { type: 'pause', ms: 5_000 },
          { type: 'text', text: 'depois' },
          { type: 'pause', ms: 10_000 },
          { type: 'text', text: 'nunca' },
        ]),
      );
      await flush(3);
      vi.advanceTimersByTime(4_999);
      await flush(3);
      expect(texts(s.out)).toEqual([]);
      vi.advanceTimersByTime(1);
      await until(() => texts(s.out).includes('depois'));
      await s.q.interrupt();
      await until(() => s.out.some((m) => m.type === 'result'));
      expect(vi.getTimerCount()).toBe(0);
      expect(texts(s.out)).not.toContain('nunca');
      s.input.end();
      await until(() => s.done);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the abort controller of the options ends the stream and aborts a pending card', async () => {
    const abort = new AbortController();
    const s = start(script([BASH('t', 'ls')]), { abort });
    await until(() => s.asked.length === 1);
    abort.abort();
    await until(() => s.done);
    expect(s.asked[0]?.signal.aborted).toBe(true);
    const already = new AbortController();
    already.abort();
    const t = start(script([{ type: 'text', text: 'x' }]), { abort: already });
    await until(() => t.done);
    expect(t.out).toHaveLength(0);
  });

  it('without canUseTool, or when it throws or returns null, the call is denied', async () => {
    const s = start(script([BASH('a', 'ls'), { type: 'result' }]), { canUseTool: null });
    await until(() => s.out.some((m) => m.type === 'result'));
    expect(toolResults(s.out)[0]).toMatchObject({
      is_error: true,
      content: 'O pedido foi negado.',
    });

    const t = start(script([BASH('b', 'ls'), BASH('c', 'ls'), { type: 'result' }]));
    await until(() => t.asked.length === 1);
    t.asked[0]?.reject(new Error('host bug'));
    await until(() => t.asked.length === 2);
    t.asked[1]?.resolve(null);
    await until(() => t.out.some((m) => m.type === 'result'));
    expect(toolResults(t.out).map((r) => r.is_error)).toEqual([true, true]);
  });

  it('setPermissionMode changes the mode reported by the next init; the default session id is fresh', async () => {
    const s = start(
      parseTestSdkScript({
        version: 1,
        steps: [{ type: 'wait_input' }, { type: 'init', model: 'claude-x' }],
      }),
    );
    await s.q.setPermissionMode('plan');
    s.input.push('oi');
    await until(() => s.out.length === 1);
    expect(s.out[0]).toMatchObject({ permissionMode: 'plan', model: 'claude-x' });
    expect(s.q.sessionId).toMatch(/^10000000-/);
  });

  it('afterSteps end finishes the stream after the last step', async () => {
    const s = start(script([{ type: 'text', text: 'só isso' }], { afterSteps: 'end' }));
    await until(() => s.done);
    expect(texts(s.out)).toEqual(['só isso']);
  });

  it('createScriptedQueryFn loads the script for every query()', () => {
    const load = vi.fn(() => script([{ type: 'end' }]));
    const queryFn = createScriptedQueryFn(load, { randomUUID: uuid });
    queryFn({ prompt: inputQueue().iterable, options: {} });
    queryFn({ prompt: inputQueue().iterable, options: {} });
    expect(load).toHaveBeenCalledTimes(2);
  });
});
