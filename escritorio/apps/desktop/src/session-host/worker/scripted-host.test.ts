// The REAL host core driven by the scripted SDK (QA-211): question, plan, permission cards up to the decision, the
// session rule C1, expiry with a short `interactionTimeoutMs` on Vitest's fake clock, and stop with a pending card.
// Then the manager: the main's test hooks reach the host (attach `testSdk`, start `interactionTimeoutMs`), and without
// them the host loads the real SDK. Progress is driven with setImmediate ticks; no test waits for real time.
import { randomUUID } from 'node:crypto';

import { uuidv7 } from '@escritorio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSessionHostManager, type ManagerEvent } from '../manager.ts';
import {
  parseHostMessage,
  StartInputSchema,
  type HostMessage,
  type InteractionMessage,
} from '../protocol.ts';
import { createRecordingLogger, validStartCommand, validStartInput } from '../test-support.ts';
import { selectQueryFn } from './entry.ts';
import { createSessionHostWorker, type SessionHostWorkerDeps } from './host.ts';
import { DENY_MESSAGES } from './interactions.ts';
import { createScriptedQueryFn, parseTestSdkScript, type TestSdkScript } from './scripted-sdk.ts';
import {
  createFakeSdk,
  createInProcessRuntime,
  createMemoryPort,
  FAKE_CWD,
  FAKE_ENV,
  FAKE_EXE,
  flush,
  type MemoryPort,
} from './test-fakes.ts';

const SESSION = 'sess-roteiro-host-000001';
const SCRIPT_PATH = 'C:\\Users\\tester\\AppData\\Local\\Temp\\e2e\\f4-roteiro.json';

afterEach(() => {
  vi.useRealTimers();
});

const QUESTION = {
  question: 'Qual estilo visual a landing page deve ter?',
  header: 'Estilo',
  options: [
    { label: 'Clean', description: 'Fundo claro.' },
    { label: 'Vibrante', description: 'Cores fortes.' },
  ],
};

function f4Script(): TestSdkScript {
  return parseTestSdkScript({
    version: 1,
    sessionId: SESSION,
    steps: [
      { type: 'wait_input' },
      { type: 'init' },
      { type: 'text', text: 'Olá! Sou o TechLead.' },
      {
        type: 'question',
        toolUseId: 'toolu_f4_pergunta',
        questions: [QUESTION],
        afterAllow: 'Anotado.',
      },
      {
        type: 'plan',
        toolUseId: 'toolu_f4_plano',
        plan: '1. Estrutura\n2. Catálogo',
        ifDenied: 'repeat',
        afterAllow: 'Plano aprovado.',
        afterDeny: 'Ajustando o plano.',
      },
      {
        type: 'permission',
        toolUseId: 'toolu_f4_once',
        toolName: 'Bash',
        input: { command: 'npm --version' },
      },
      {
        type: 'permission',
        toolUseId: 'toolu_f4_sessao',
        toolName: 'Bash',
        input: { command: 'npm run build' },
      },
      {
        type: 'permission',
        toolUseId: 'toolu_f4_regra',
        toolName: 'Bash',
        input: { command: 'npm run build' },
        afterAllow: 'Build de novo, sem cartão.',
      },
      {
        type: 'permission',
        toolUseId: 'toolu_f4_negar',
        toolName: 'Bash',
        input: { command: 'rm -rf dist' },
        afterDeny: 'Não apago.',
      },
      {
        type: 'permission',
        toolUseId: 'toolu_f4_expira',
        toolName: 'Bash',
        input: { command: 'npm test' },
        afterDeny: 'O pedido expirou.',
      },
      {
        type: 'permission',
        toolUseId: 'toolu_f4_pendente',
        toolName: 'Bash',
        input: { command: 'npm run lint' },
      },
    ],
  });
}

function setupWorker(script: TestSdkScript, extra: Partial<SessionHostWorkerDeps> = {}) {
  const port = createMemoryPort();
  const exit = vi.fn<(code: number) => void>();
  const worker = createSessionHostWorker({
    port,
    query: createScriptedQueryFn(() => script),
    now: Date.now,
    uuid: uuidv7,
    randomUUID,
    exit,
    sourceEnv: FAKE_ENV,
    resolveBundled: () => FAKE_EXE,
    executableExists: (file) => file === FAKE_EXE,
    registerSecret: () => undefined,
    controlTimeoutMs: 1_000,
    sessionIdWaitMs: 1_000,
    closeWaitMs: 100,
    ...extra,
  });
  return { port, exit, worker };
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

/** Assistant texts that reached the main, from the normalized `usage` events of the SDK stream. */
function assistantTexts(port: MemoryPort): string[] {
  return port.of('event').flatMap(({ event }) => {
    if (event.kind !== 'usage') return [];
    const message = (event.payload as { message?: { content?: unknown } }).message;
    const content = Array.isArray(message?.content) ? (message.content as unknown[]) : [];
    return content.flatMap((b) => {
      const block = b as { type?: unknown; text?: unknown };
      return block.type === 'text' && typeof block.text === 'string' ? [block.text] : [];
    });
  });
}

function command(type: string, fields: Record<string, unknown>): Record<string, unknown> {
  return { v: 1, type, cmdId: randomUUID(), ...fields };
}

async function answerAck(port: MemoryPort, cmd: Record<string, unknown>): Promise<void> {
  port.deliver(cmd);
  await until(() => port.of('ack').some((a) => a.cmdId === cmd.cmdId));
  const ack = port.of('ack').find((a) => a.cmdId === cmd.cmdId);
  expect(ack?.ok).toBe(true);
}

function permission(
  card: InteractionMessage['interaction'] | undefined,
  decision: 'allow_once' | 'allow_session' | 'deny',
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  if (card === undefined) throw new Error('no card');
  return command('answer_permission', {
    requestId: card.requestId,
    toolUseId: card.toolUseId,
    inputSha256: card.inputSha256,
    decision,
    ...extra,
  });
}

describe('host core with the scripted SDK', () => {
  it('question, plan (changes asked, then approved), Bash once / for the session (C1) / deny, expiry and stop', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { port, exit } = setupWorker(f4Script());
    const start = validStartCommand({ cwd: FAKE_CWD, interactionTimeoutMs: 5_000 });
    port.deliver(start);
    await until(() => port.of('started').length === 1);
    expect(port.of('started')[0]).toMatchObject({ sessionId: SESSION, cliVersion: 'roteiro-1' });

    // Steps 8-9: the question card, answered through the port like the IPC handler does.
    await until(() => cards(port).length === 1);
    const question = cards(port)[0];
    expect(question).toMatchObject({
      kind: 'question',
      toolName: 'AskUserQuestion',
      toolUseId: 'toolu_f4_pergunta',
      sessionId: SESSION,
    });
    expect(question?.questions?.[0]?.options.map((o) => o.label)).toEqual(['Clean', 'Vibrante']);
    expect(Date.parse(question?.expiresAt ?? '') - Date.parse(question?.createdAt ?? '')).toBe(
      5_000,
    );
    expect(port.of('status').at(-1)?.state).toBe('waiting_user');
    // Like the CLI, the text and the tool_use reach the host before the card.
    const firstCard = port.sent.findIndex((m) => m.type === 'interaction');
    expect(
      port.sent.findIndex(
        (m) => m.type === 'event' && JSON.stringify(m.event).includes('Olá! Sou o TechLead.'),
      ),
    ).toBeLessThan(firstCard);
    await answerAck(
      port,
      command('answer_question', {
        requestId: question?.requestId,
        toolUseId: question?.toolUseId,
        inputSha256: question?.inputSha256,
        answers: { [QUESTION.question]: 'Clean' },
      }),
    );

    // Step 10: the plan, first with changes asked, then approved.
    await until(() => cards(port).length === 2);
    const plan = cards(port)[1];
    expect(plan).toMatchObject({ kind: 'permission', toolName: 'ExitPlanMode' });
    await answerAck(port, permission(plan, 'deny', { message: 'Inclua um blog.' }));
    await until(() => cards(port).length === 3);
    const plan2 = cards(port)[2];
    expect(plan2?.toolUseId).toBe('toolu_f4_plano_r1');
    await answerAck(port, permission(plan2, 'allow_once'));

    // Steps 11-13: Bash once, for the session (the next identical command has no card), deny.
    await until(() => cards(port).length === 4);
    const once = cards(port)[3];
    expect(once).toMatchObject({ toolName: 'Bash', toolUseId: 'toolu_f4_once' });
    expect(once?.sessionRule).toEqual({
      toolName: 'Bash',
      ruleContent: 'npm --version',
      scope: 'command',
      target: 'npm --version',
    });
    await answerAck(port, permission(once, 'allow_once'));
    await until(() => cards(port).length === 5);
    const sessao = cards(port)[4];
    await answerAck(
      port,
      permission(sessao, 'allow_session', { sessionRuleConfirmedByMain: true }),
    );
    await until(() => cards(port).length === 6);
    const negar = cards(port)[5];
    expect(negar?.toolUseId).toBe('toolu_f4_negar'); // toolu_f4_regra never became a card
    await until(() => assistantTexts(port).includes('Build de novo, sem cartão.'));
    await answerAck(port, permission(negar, 'deny'));

    // Steps 14-16: the next card expires at exactly interactionTimeoutMs.
    await until(() => cards(port).length === 7);
    const expira = cards(port)[6];
    expect(expira?.toolUseId).toBe('toolu_f4_expira');
    vi.advanceTimersByTime(4_999);
    await flush(3);
    expect(port.of('interaction_resolved').map((m) => m.resolved.outcome)).not.toContain('expired');
    vi.advanceTimersByTime(1);
    await until(() =>
      port.of('interaction_resolved').some((m) => m.resolved.outcome === 'expired'),
    );
    await until(() => assistantTexts(port).includes('O pedido expirou.'));

    // Step 17: a card is pending when the app closes: stop denies it (session_closed) and the session stops.
    await until(() => cards(port).length === 8);
    vi.useRealTimers();
    port.deliver(command('stop', {}));
    await until(() => port.of('status').at(-1)?.state === 'stopped');
    expect(exit).toHaveBeenCalledWith(0);

    expect(
      port.of('interaction_resolved').map((m) => [m.resolved.requestId, m.resolved.outcome]),
    ).toEqual([
      [question?.requestId, 'answered'],
      [plan?.requestId, 'denied'],
      [plan2?.requestId, 'answered'],
      [once?.requestId, 'answered'],
      [sessao?.requestId, 'answered'],
      [negar?.requestId, 'denied'],
      [expira?.requestId, 'expired'],
      [cards(port)[7]?.requestId, 'session_closed'],
    ]);
    expect(assistantTexts(port)).toEqual(
      expect.arrayContaining([
        'Olá! Sou o TechLead.',
        'Anotado.',
        'Ajustando o plano.',
        'Plano aprovado.',
      ]),
    );
    // Every event is a normalized SDK event of the scripted session; every message passes the protocol schema.
    expect(port.of('event').every((e) => e.event.session_id === SESSION)).toBe(true);
    expect(port.of('event').some((e) => e.event.kind === 'session_end')).toBe(true);
    for (const m of port.sent) expect(parseHostMessage(m).ok).toBe(true);
    // The deny that reached the "model" for the expired card is the broker's fixed text.
    expect(JSON.stringify(port.of('event'))).toContain(DENY_MESSAGES.expired);
  });

  it('reads: the team folders without a card; another file approved for the session is not asked again (hosted-perms)', async () => {
    // FAKE_ENV: USERPROFILE C:\Users\tester. The probe is fake: nothing on disk, nothing of the real ~/.claude.
    const team = 'C:\\Users\\tester\\.claude\\time-dev\\PROTOCOLO.md';
    const skill = 'C:/Users/tester/.claude/skills/techlead/questionario.md';
    const outside = 'C:\\Users\\tester\\Projetos\\outro\\README.md';
    const script = parseTestSdkScript({
      version: 1,
      sessionId: SESSION,
      steps: [
        { type: 'wait_input' },
        { type: 'init' },
        {
          type: 'permission',
          toolUseId: 'toolu_le_time',
          toolName: 'Read',
          input: { file_path: team },
          afterAllow: 'Protocolo lido sem cartão.',
        },
        {
          type: 'permission',
          toolUseId: 'toolu_le_skill',
          toolName: 'Read',
          input: { file_path: skill },
          afterAllow: 'Questionário lido sem cartão.',
        },
        {
          type: 'permission',
          toolUseId: 'toolu_le_fora',
          toolName: 'Read',
          input: { file_path: outside },
        },
        {
          type: 'permission',
          toolUseId: 'toolu_le_fora_2',
          toolName: 'Read',
          input: { file_path: outside },
          afterAllow: 'Lido de novo pela regra da sessão.',
        },
        {
          type: 'permission',
          toolUseId: 'toolu_settings',
          toolName: 'Read',
          input: { file_path: 'C:\\Users\\tester\\.claude\\settings.json' },
        },
        {
          type: 'permission',
          toolUseId: 'toolu_grava_time',
          toolName: 'Write',
          input: { file_path: team, content: 'x' },
          afterDeny: 'Não gravei.',
        },
      ],
    });
    const { port, exit } = setupWorker(script, { pathKind: () => 'file' });
    port.deliver(validStartCommand({ cwd: FAKE_CWD }));
    await until(() => port.of('started').length === 1);

    // The two team reads produced no card; the read outside the project is the first card.
    await until(() => cards(port).length === 1);
    expect(assistantTexts(port)).toEqual(
      expect.arrayContaining(['Protocolo lido sem cartão.', 'Questionário lido sem cartão.']),
    );
    const fora = cards(port)[0];
    expect(fora).toMatchObject({ toolName: 'Read', toolUseId: 'toolu_le_fora' });
    expect(fora?.sessionRule).toEqual({
      toolName: 'Read',
      ruleContent: '//c/Users/tester/Projetos/outro/README.md',
      scope: 'read_file',
      target: outside,
    });
    await answerAck(port, permission(fora, 'allow_session', { sessionRuleConfirmedByMain: true }));

    // The same read again: no card (rule of the session). settings.json: a card without a session rule.
    await until(() => cards(port).length === 2);
    expect(assistantTexts(port)).toContain('Lido de novo pela regra da sessão.');
    const settings = cards(port)[1];
    expect(settings?.toolUseId).toBe('toolu_settings');
    expect(settings?.sessionRule).toBeUndefined();
    await answerAck(port, permission(settings, 'deny'));

    // A write to a team folder still asks, and offers no session rule.
    await until(() => cards(port).length === 3);
    const grava = cards(port)[2];
    expect(grava).toMatchObject({ toolName: 'Write', toolUseId: 'toolu_grava_time' });
    expect(grava?.sessionRule).toBeUndefined();
    await answerAck(port, permission(grava, 'deny'));
    await until(() => assistantTexts(port).includes('Não gravei.'));

    port.deliver(command('stop', {}));
    await until(() => port.of('status').at(-1)?.state === 'stopped');
    expect(exit).toHaveBeenCalledWith(0);
    for (const m of port.sent) expect(parseHostMessage(m).ok).toBe(true);
  });

  it('an invalid script fails the start with the generic problem, without the path', async () => {
    const port = createMemoryPort();
    createSessionHostWorker({
      port,
      query: createScriptedQueryFn(() => parseTestSdkScript({ version: 9, steps: [] })),
      now: Date.now,
      uuid: uuidv7,
      randomUUID,
      exit: () => undefined,
      sourceEnv: FAKE_ENV,
      resolveBundled: () => FAKE_EXE,
      executableExists: (file) => file === FAKE_EXE,
    });
    const start = validStartCommand({ cwd: FAKE_CWD });
    port.deliver(start);
    await until(() => port.of('ack').length === 1);
    const ack = port.of('ack')[0];
    expect(ack?.ok).toBe(false);
    expect(ack?.error?.code).toBe('HOST_UNAVAILABLE');
    expect(JSON.stringify(port.sent)).not.toContain('Roteiro');
  });
});

describe('manager + host: the main decides which SDK the host loads', () => {
  function runtime(script: TestSdkScript) {
    const real = createFakeSdk();
    const scriptedPaths: string[] = [];
    const rt = createInProcessRuntime((port, exit, attach) =>
      createSessionHostWorker({
        port,
        query: selectQueryFn(attach, real.queryFn, (scriptPath) => {
          scriptedPaths.push(scriptPath);
          return createScriptedQueryFn(() => script);
        }),
        now: Date.now,
        uuid: uuidv7,
        randomUUID,
        exit,
        sourceEnv: FAKE_ENV,
        resolveBundled: () => FAKE_EXE,
        executableExists: (file) => file === FAKE_EXE,
        closeWaitMs: 100,
      }),
    );
    return { real, scriptedPaths, rt };
  }

  it('with the test hooks: attach carries the script, start carries the expiry, cards come from the script', async () => {
    const { real, scriptedPaths, rt } = runtime(f4Script());
    const { logger } = createRecordingLogger();
    const manager = createSessionHostManager({
      fork: rt.fork,
      createChannel: rt.createChannel,
      getApiKey: () => Promise.resolve(null),
      workerPath: 'C:\\app\\dist\\session-host\\index.mjs',
      env: FAKE_ENV,
      now: Date.now,
      uuid: uuidv7,
      logger,
      exitGraceMs: 200,
      testHooks: { sdkScriptPath: SCRIPT_PATH, interactionTimeoutMs: 7_000 },
    });
    const events: ManagerEvent[] = [];
    manager.subscribe((e) => events.push(e));
    const started = await manager.start(StartInputSchema.parse(validStartInput({ cwd: FAKE_CWD })));
    expect(started.ok).toBe(true);
    await until(() => events.some((e) => e.message.type === 'interaction'));
    expect(scriptedPaths).toEqual([SCRIPT_PATH]);
    expect(real.queries).toHaveLength(0);
    const card = events.flatMap((e) =>
      e.message.type === 'interaction' ? [e.message.interaction] : [],
    )[0];
    expect(card?.toolUseId).toBe('toolu_f4_pergunta');
    expect(Date.parse(card?.expiresAt ?? '') - Date.parse(card?.createdAt ?? '')).toBe(7_000);
    // No message of the manager carries the script path (it never goes beyond the attach).
    const forwarded: HostMessage[] = events.map((e) => e.message as HostMessage);
    expect(JSON.stringify(forwarded)).not.toContain('f4-roteiro.json');
    expect(JSON.stringify(forwarded)).not.toContain('AppData');
    await manager.dispose();
  });

  it('without the test hooks the host loads the real SDK (no mark from the main, no script)', async () => {
    const { real, scriptedPaths, rt } = runtime(f4Script());
    const { logger } = createRecordingLogger();
    const manager = createSessionHostManager({
      fork: rt.fork,
      createChannel: rt.createChannel,
      getApiKey: () => Promise.resolve(null),
      workerPath: 'C:\\app\\dist\\session-host\\index.mjs',
      // Even with the variable in the main's environment: only the main's decision counts.
      env: { ...FAKE_ENV, ESCRITORIO_TEST_SDK_SCRIPT: SCRIPT_PATH },
      now: Date.now,
      uuid: uuidv7,
      logger,
      exitGraceMs: 200,
    });
    const started = await manager.start(StartInputSchema.parse(validStartInput({ cwd: FAKE_CWD })));
    expect(started.ok).toBe(true);
    expect(real.queries).toHaveLength(1);
    expect(scriptedPaths).toEqual([]);
    expect(rt.forkCalls[0]?.env.ESCRITORIO_TEST_SDK_SCRIPT).toBeUndefined();
    await manager.dispose();
  });
});
