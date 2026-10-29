import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { InteractionResolvedSchema, PendingInteractionSchema } from '@escritorio/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NOOP_LOGGER } from '../logger.ts';
import type {
  AnswerPermissionCommand,
  AnswerQuestionCommand,
  InteractionMessage,
  InteractionResolvedMessage,
} from '../protocol.ts';
import { KEY_CANARY, SAMPLE_CMD_ID } from '../test-support.ts';
import { canonicalSha256 } from './canonical.ts';
import {
  buildSessionRule,
  createInteractionBroker,
  DENY_MESSAGES,
  type InteractionBrokerDeps,
  type PermissionRequestInfo,
} from './interactions.ts';

const SID = '314c7ee5-f671-4ff8-a384-eaeca39559e0';
const REQ_1 = '5b3c8e1a-6c0e-4f6b-9a67-0d1e2f3a4b51';
const REQ_2 = '5b3c8e1a-6c0e-4f6b-9a67-0d1e2f3a4b52';
const REQ_3 = '5b3c8e1a-6c0e-4f6b-9a67-0d1e2f3a4b53';
const TU_1 = 'toolu_01AAAAAAAAAAAAAAAAAAAAA1';
const TU_2 = 'toolu_01AAAAAAAAAAAAAAAAAAAAA2';
const TU_3 = 'toolu_01AAAAAAAAAAAAAAAAAAAAA3';
const T0 = Date.parse('2026-10-28T12:00:00.000Z');
// Read rules: fake profile and a fake probe (nothing here touches the disk or the real ~/.claude).
const READ_ENV = { USERPROFILE: 'C:\\Users\\tester' };
const READ_FILE = 'C:\\Users\\tester\\Projetos\\outro\\README.md';
const READ_DIR = 'C:\\Users\\tester\\Projetos\\outro';
const READ_CONTEXT = {
  env: READ_ENV,
  pathKind: (p: string) => (p === READ_FILE ? 'file' : p === READ_DIR ? 'directory' : 'missing'),
} as const;

type Sent = InteractionMessage | InteractionResolvedMessage;

function setup(overrides: Partial<InteractionBrokerDeps> = {}) {
  const sent: Sent[] = [];
  const requests: PermissionRequestInfo[] = [];
  const pendingCounts: number[] = [];
  let n = 0;
  const state = { sessionId: SID as string | null };
  const broker = createInteractionBroker({
    now: () => T0,
    randomUUID: () => {
      n += 1;
      return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    },
    timeoutMs: 60_000,
    sessionId: () => state.sessionId,
    waitForSessionId: () => Promise.resolve(state.sessionId),
    emit: (m) => {
      sent.push(structuredClone(m));
      return true;
    },
    onRequest: (r) => requests.push(r),
    onPendingChange: (c) => pendingCounts.push(c),
    log: NOOP_LOGGER,
    ...overrides,
  });
  const ask = (
    toolName: string,
    input: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ): { result: Promise<PermissionResult | null>; controller: AbortController } => {
    const controller = new AbortController();
    const result = broker.canUseTool(toolName, input, {
      signal: controller.signal,
      toolUseID: TU_1,
      requestId: REQ_1,
      ...extra,
    });
    return { result, controller };
  };
  const cards = () =>
    sent.filter((m): m is InteractionMessage => m.type === 'interaction').map((m) => m.interaction);
  const resolved = () =>
    sent
      .filter((m): m is InteractionResolvedMessage => m.type === 'interaction_resolved')
      .map((m) => m.resolved);
  return { broker, sent, requests, pendingCounts, state, ask, cards, resolved };
}

function permission(
  card: { requestId: string; toolUseId: string; inputSha256: string },
  decision: AnswerPermissionCommand['decision'],
  extra: Partial<AnswerPermissionCommand> = {},
): AnswerPermissionCommand {
  return {
    v: 1,
    type: 'answer_permission',
    cmdId: SAMPLE_CMD_ID,
    requestId: card.requestId,
    toolUseId: card.toolUseId,
    inputSha256: card.inputSha256,
    decision,
    ...(decision === 'allow_session' ? { sessionRuleConfirmedByMain: true } : {}),
    ...extra,
  };
}

function question(
  card: { requestId: string; toolUseId: string; inputSha256: string },
  answers: Record<string, string>,
  extra: Partial<AnswerQuestionCommand> = {},
): AnswerQuestionCommand {
  return {
    v: 1,
    type: 'answer_question',
    cmdId: SAMPLE_CMD_ID,
    requestId: card.requestId,
    toolUseId: card.toolUseId,
    inputSha256: card.inputSha256,
    answers,
    ...extra,
  };
}

const ASK_INPUT = {
  questions: [
    {
      question: 'Prefere A ou B?',
      header: 'Escolha',
      options: [
        { label: 'A', description: 'Opção A' },
        { label: 'B', description: 'Opção B', preview: '**b**' },
      ],
      multiSelect: false,
    },
  ],
};

afterEach(() => {
  vi.useRealTimers();
});

describe('permission cards', () => {
  it('turns a request into a valid card bound to the original input', async () => {
    const { ask, cards, requests } = setup();
    // A command with a secret that still gets a rule (the exact command of a reader, USO-05 / USO-05-CORR-2).
    const input = {
      command: `grep -rn "x-api-key: ${KEY_CANARY}" .`,
      description: 'x',
    };
    void ask('Bash', input, {
      agentID: 'a7ef54b8dcf846b4e',
      title: 'Claude wants to run curl',
      decisionReason: 'This command requires approval',
      suggestions: [
        {
          type: 'addRules',
          rules: [{ toolName: 'Bash' }],
          behavior: 'allow',
          destination: 'localSettings',
        },
      ],
    }).result;
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    const card = cards()[0];
    expect(PendingInteractionSchema.safeParse(card).success).toBe(true);
    expect(card).toMatchObject({
      requestId: REQ_1,
      toolUseId: TU_1,
      sessionId: SID,
      agentId: 'a7ef54b8dcf846b4e',
      kind: 'permission',
      toolName: 'Bash',
      // R29: the English title and reason of the CLI reach the card in PT-BR.
      title: 'Permitir o Bash?',
      decisionReason: 'O Bash precisa da sua aprovação para continuar.',
      createdAt: '2026-10-28T12:00:00.000Z',
      expiresAt: '2026-10-28T12:01:00.000Z',
    });
    expect(card?.inputSha256).toBe(canonicalSha256(input));
    // Display copy is masked; the canary appears nowhere in what is sent.
    expect(JSON.stringify(card)).not.toContain(KEY_CANARY);
    expect(card?.sessionRule?.toolName).toBe('Bash');
    expect(card?.sessionRule?.scope).toBe('command');
    expect(card?.sessionRule?.ruleContent).not.toContain(KEY_CANARY);
    // The event hook gets the original (the pipeline masks it).
    expect(requests[0]?.input).toEqual(input);
  });

  it('allow_once returns the ORIGINAL input, not the displayed copy', async () => {
    const { broker, ask, cards, resolved } = setup();
    const input = { command: `echo ${KEY_CANARY}` };
    const { result } = ask('Bash', input);
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    const card = cards()[0];
    if (card === undefined) throw new Error('no card');
    expect(broker.answerPermission(permission(card, 'allow_once'))).toEqual({
      ok: true,
      data: { outcome: 'applied' },
    });
    await expect(result).resolves.toEqual({ behavior: 'allow', updatedInput: input });
    expect(resolved()).toEqual([{ requestId: REQ_1, sessionId: SID, outcome: 'answered' }]);
    expect(InteractionResolvedSchema.safeParse(resolved()[0]).success).toBe(true);
    expect(broker.pendingCount).toBe(0);
  });

  it('deny uses the user message or a fixed text', async () => {
    const { broker, ask, cards, resolved } = setup();
    const first = ask('Write', { file_path: 'C:\\x\\a.txt', content: 'a' });
    const second = ask(
      'Write',
      { file_path: 'C:\\x\\b.txt', content: 'b' },
      { requestId: REQ_2, toolUseID: TU_2 },
    );
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(2);
    });
    const [c1, c2] = cards();
    if (c1 === undefined || c2 === undefined) throw new Error('no card');
    broker.answerPermission(permission(c1, 'deny', { message: 'Não grave aqui.' }));
    broker.answerPermission(permission(c2, 'deny'));
    await expect(first.result).resolves.toEqual({ behavior: 'deny', message: 'Não grave aqui.' });
    await expect(second.result).resolves.toEqual({ behavior: 'deny', message: DENY_MESSAGES.user });
    expect(resolved().map((r) => r.outcome)).toEqual(['denied', 'denied']);
  });

  it('allow_session sends ONLY the host rule with destination session, never the suggestions', async () => {
    const { broker, ask, cards } = setup();
    const hostile = [
      {
        type: 'addRules',
        rules: [{ toolName: 'Bash', ruleContent: '*' }],
        behavior: 'allow',
        destination: 'localSettings',
      },
      {
        type: 'addRules',
        rules: [{ toolName: 'Bash' }],
        behavior: 'allow',
        destination: 'userSettings',
      },
      { type: 'setMode', mode: 'bypassPermissions', destination: 'projectSettings' },
      { type: 'addDirectories', directories: ['C:\\'], destination: 'session' },
    ];
    // The host ignores the hostile `suggestions` and builds its own rule from the request: a read command (`ls -la`)
    // gets the EXACT command (USO-05-CORR); a runner like `pnpm test`, or any `git`, would get no rule at all.
    const input = { command: 'ls -la' };
    const { result } = ask('Bash', input, { suggestions: hostile });
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    const card = cards()[0];
    if (card === undefined) throw new Error('no card');
    expect(card.sessionRule).toEqual({
      toolName: 'Bash',
      ruleContent: 'ls -la',
      scope: 'command',
      target: 'ls -la',
    });
    broker.answerPermission(permission(card, 'allow_session'));
    const r = await result;
    expect(r).toEqual({
      behavior: 'allow',
      updatedInput: input,
      updatedPermissions: [
        {
          type: 'addRules',
          rules: [{ toolName: 'Bash', ruleContent: 'ls -la' }],
          behavior: 'allow',
          destination: 'session',
        },
      ],
    });
    const text = JSON.stringify(r);
    for (const leaked of [
      'localSettings',
      'userSettings',
      'projectSettings',
      'bypassPermissions',
      'addDirectories',
    ]) {
      expect(text).not.toContain(leaked);
    }
  });

  it('allow_session is refused when the card has no rule, and without the flag', async () => {
    const { broker, ask, cards } = setup();
    void ask('Write', { file_path: 'C:\\x\\a.txt', content: 'a' }).result;
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    const card = cards()[0];
    if (card === undefined) throw new Error('no card');
    expect(card.sessionRule).toBeUndefined();
    const noRule = broker.answerPermission(permission(card, 'allow_session'));
    expect(noRule.ok).toBe(false);
    if (!noRule.ok) expect(noRule.error.code).toBe('CONFLICT');
    const noFlag = broker.answerPermission(
      permission(card, 'allow_session', { sessionRuleConfirmedByMain: false }),
    );
    expect(noFlag.ok).toBe(false);
    if (!noFlag.ok) expect(noFlag.error.code).toBe('VALIDATION_FAILED');
    expect(broker.pendingCount).toBe(1); // still answerable
  });

  it('suppressAlwaysAllowRule removes the session rule', async () => {
    const { ask, cards } = setup();
    // `ls` would get a rule; the flag of the SDK removes it.
    void ask('Bash', { command: 'ls' }, { suppressAlwaysAllowRule: true }).result;
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    expect(cards()[0]?.sessionRule).toBeUndefined();
  });

  it('uses a random requestId when the SDK gives none or a non-UUID', async () => {
    const { ask, cards } = setup();
    void ask('Bash', { command: 'a' }, { requestId: undefined }).result;
    void ask('Bash', { command: 'b' }, { requestId: 'not-a-uuid', toolUseID: TU_2 }).result;
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(2);
    });
    expect(cards().map((c) => c.requestId)).toEqual([
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
    ]);
  });

  it('rejects forged, duplicate and unknown answers', async () => {
    const { broker, ask, cards } = setup();
    const { result } = ask('Bash', { command: 'ls' });
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    const card = cards()[0];
    if (card === undefined) throw new Error('no card');
    const forgedHash = broker.answerPermission(
      permission({ ...card, inputSha256: 'b'.repeat(64) }, 'allow_once'),
    );
    const forgedTool = broker.answerPermission(
      permission({ ...card, toolUseId: TU_2 }, 'allow_once'),
    );
    const unknown = broker.answerPermission(
      permission({ ...card, requestId: REQ_3 }, 'allow_once'),
    );
    const wrongKind = broker.answerQuestion(question(card, { x: 'y' }));
    for (const [r, code] of [
      [forgedHash, 'INPUT_HASH_MISMATCH'],
      [forgedTool, 'INPUT_HASH_MISMATCH'],
      [unknown, 'REQUEST_NOT_FOUND'],
      [wrongKind, 'CONFLICT'],
    ] as const) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe(code);
    }
    expect(broker.pendingCount).toBe(1); // a forged answer does not consume the request
    expect(broker.answerPermission(permission(card, 'deny')).ok).toBe(true);
    const again = broker.answerPermission(permission(card, 'allow_once'));
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error.code).toBe('REQUEST_ALREADY_ANSWERED');
    await expect(result).resolves.toMatchObject({ behavior: 'deny' });
  });

  it('three parallel requests answered out of order each get their own input', async () => {
    const { broker, ask, cards } = setup();
    const inputs = [{ command: 'echo 1' }, { command: 'echo 2' }, { command: 'echo 3' }];
    const asks = [
      ask('Bash', inputs[0] ?? {}, { requestId: REQ_1, toolUseID: TU_1, agentID: 'agent1' }),
      ask('Bash', inputs[1] ?? {}, { requestId: REQ_2, toolUseID: TU_2, agentID: 'agent2' }),
      ask('Bash', inputs[2] ?? {}, { requestId: REQ_3, toolUseID: TU_3 }),
    ];
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(3);
    });
    const byId = new Map(cards().map((c) => [c.requestId, c]));
    const c3 = byId.get(REQ_3);
    const c1 = byId.get(REQ_1);
    const c2 = byId.get(REQ_2);
    if (c1 === undefined || c2 === undefined || c3 === undefined) throw new Error('missing card');
    broker.answerPermission(permission(c3, 'allow_once'));
    broker.answerPermission(permission(c1, 'deny'));
    broker.answerPermission(permission(c2, 'allow_once'));
    const results = await Promise.all(asks.map((a) => a.result));
    expect(results[0]).toMatchObject({ behavior: 'deny' });
    expect(results[1]).toEqual({ behavior: 'allow', updatedInput: inputs[1] });
    expect(results[2]).toEqual({ behavior: 'allow', updatedInput: inputs[2] });
    expect(cards().map((c) => c.agentId)).toEqual(['agent1', 'agent2', null]);
  });
});

describe('expiry, abort and close', () => {
  it('times out with a fixed deny and outcome expired; a late answer is rejected', async () => {
    vi.useFakeTimers();
    const { broker, ask, cards, resolved } = setup({ timeoutMs: 500 });
    const { result } = ask('Bash', { command: 'ls' });
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    vi.advanceTimersByTime(500);
    await expect(result).resolves.toEqual({ behavior: 'deny', message: DENY_MESSAGES.expired });
    expect(resolved()[0]?.outcome).toBe('expired');
    const card = cards()[0];
    if (card === undefined) throw new Error('no card');
    const late = broker.answerPermission(permission(card, 'allow_once'));
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.error.code).toBe('REQUEST_EXPIRED');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('an aborted signal denies with outcome aborted and clears the timer', async () => {
    vi.useFakeTimers();
    const { ask, cards, resolved } = setup();
    const { result, controller } = ask('Bash', { command: 'ls' });
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    controller.abort();
    await expect(result).resolves.toEqual({ behavior: 'deny', message: DENY_MESSAGES.aborted });
    expect(resolved()[0]?.outcome).toBe('aborted');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('an already aborted signal is denied without a card', async () => {
    const { broker, cards } = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(
      broker.canUseTool(
        'Bash',
        { command: 'ls' },
        { signal: controller.signal, toolUseID: TU_1, requestId: REQ_1 },
      ),
    ).resolves.toMatchObject({ behavior: 'deny' });
    expect(cards()).toHaveLength(0);
  });

  it('close() denies every pending request (session_closed) and refuses new ones', async () => {
    vi.useFakeTimers();
    const { broker, ask, cards, resolved, pendingCounts } = setup();
    const a = ask('Bash', { command: '1' }, { requestId: REQ_1, toolUseID: TU_1 });
    const b = ask('Bash', { command: '2' }, { requestId: REQ_2, toolUseID: TU_2 });
    const c = ask('AskUserQuestion', ASK_INPUT, { requestId: REQ_3, toolUseID: TU_3 });
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(3);
    });
    expect(broker.close('session_closed')).toBe(3);
    for (const r of await Promise.all([a.result, b.result, c.result])) {
      expect(r).toEqual({ behavior: 'deny', message: DENY_MESSAGES.sessionClosed });
    }
    expect(resolved().map((r) => r.outcome)).toEqual([
      'session_closed',
      'session_closed',
      'session_closed',
    ]);
    expect(pendingCounts.at(-1)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    await expect(ask('Bash', { command: '3' }).result).resolves.toEqual({
      behavior: 'deny',
      message: DENY_MESSAGES.sessionClosed,
    });
    expect(cards()).toHaveLength(3);
    const late = broker.answerPermission(
      permission(
        cards()[0] ?? { requestId: REQ_1, toolUseId: TU_1, inputSha256: 'a'.repeat(64) },
        'allow_once',
      ),
    );
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.error.code).toBe('REQUEST_EXPIRED');
  });
});

describe('questions (AskUserQuestion)', () => {
  it('shows the parsed questions and returns the original questions + answers', async () => {
    const { broker, ask, cards } = setup();
    const { result } = ask('AskUserQuestion', ASK_INPUT);
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    const card = cards()[0];
    if (card === undefined) throw new Error('no card');
    expect(card.kind).toBe('question');
    expect(card.sessionRule).toBeUndefined();
    expect(card.questions).toEqual(ASK_INPUT.questions);
    expect(broker.answerQuestion(question(card, { 'Prefere A ou B?': 'B' }))).toEqual({
      ok: true,
      data: { outcome: 'answered' },
    });
    await expect(result).resolves.toEqual({
      behavior: 'allow',
      updatedInput: { questions: ASK_INPUT.questions, answers: { 'Prefere A ou B?': 'B' } },
    });
  });

  it('maps a masked question text back to the original key', async () => {
    const { broker, ask, cards } = setup();
    const secretQuestion = `Uso a chave ${KEY_CANARY}?`;
    const input = {
      questions: [
        {
          question: secretQuestion,
          header: 'Chave',
          multiSelect: false,
          options: [
            { label: 'Sim', description: 's' },
            { label: 'Não', description: 'n' },
          ],
        },
      ],
    };
    const { result } = ask('AskUserQuestion', input);
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    const card = cards()[0];
    const shown = card?.questions?.[0]?.question ?? '';
    expect(shown).not.toContain(KEY_CANARY);
    if (card === undefined) throw new Error('no card');
    broker.answerQuestion(
      question(card, { [shown]: 'Não' }, { annotations: { [shown]: { notes: 'nunca' } } }),
    );
    await expect(result).resolves.toEqual({
      behavior: 'allow',
      updatedInput: {
        questions: input.questions,
        answers: { [secretQuestion]: 'Não' },
        annotations: { [secretQuestion]: { notes: 'nunca' } },
      },
    });
  });

  it('refuses answers to a question the card does not have (still pending)', async () => {
    const { broker, ask, cards } = setup();
    void ask('AskUserQuestion', ASK_INPUT).result;
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    const card = cards()[0];
    if (card === undefined) throw new Error('no card');
    const r = broker.answerQuestion(question(card, { 'Outra pergunta?': 'x' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('VALIDATION_FAILED');
    const asPermission = broker.answerPermission(permission(card, 'allow_once'));
    expect(asPermission.ok).toBe(false);
    if (!asPermission.ok) expect(asPermission.error.code).toBe('CONFLICT');
    expect(broker.pendingCount).toBe(1);
  });

  it('denies malformed questions without a card', async () => {
    const { ask, cards } = setup();
    await expect(ask('AskUserQuestion', { questions: 'x' }).result).resolves.toEqual({
      behavior: 'deny',
      message: DENY_MESSAGES.invalid,
    });
    expect(cards()).toHaveLength(0);
  });
});

describe('robustness', () => {
  it('waits for the session id when the request comes before system/init', async () => {
    let release: (id: string | null) => void = () => undefined;
    const { ask, cards, state } = setup({
      waitForSessionId: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    state.sessionId = null;
    void ask('Bash', { command: 'ls' }).result;
    await Promise.resolve();
    expect(cards()).toHaveLength(0);
    release(SID);
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
  });

  it('denies when the session id never comes', async () => {
    const { ask, cards, state } = setup();
    state.sessionId = null;
    await expect(ask('Bash', { command: 'ls' }).result).resolves.toEqual({
      behavior: 'deny',
      message: DENY_MESSAGES.invalid,
    });
    expect(cards()).toHaveLength(0);
  });

  it('denies invalid ids and non-JSON input', async () => {
    const { ask } = setup();
    await expect(
      ask('Bash', { command: 'ls' }, { toolUseID: 'bad id!' }).result,
    ).resolves.toMatchObject({ behavior: 'deny' });
    await expect(ask('Bash', { f: () => 1 }).result).resolves.toMatchObject({ behavior: 'deny' });
    await expect(ask('', { command: 'ls' }).result).resolves.toMatchObject({ behavior: 'deny' });
  });

  it('denies when the card cannot be sent', async () => {
    const { broker, ask } = setup({ emit: () => false });
    await expect(ask('Bash', { command: 'ls' }).result).resolves.toEqual({
      behavior: 'deny',
      message: DENY_MESSAGES.invalid,
    });
    expect(broker.pendingCount).toBe(0);
  });
});

describe('buildSessionRule', () => {
  it.each([
    [
      // A read program gets the EXACT command, trimmed (USO-05-CORR: no prefix rules anymore).
      'Bash',
      { command: ' wc ola.txt ' },
      {
        rule: { toolName: 'Bash', ruleContent: 'wc ola.txt' },
        scope: 'command',
        target: 'wc ola.txt',
      },
    ],
    [
      // A read-only cmdlet gets the exact command too (USO-05-CORR).
      'PowerShell',
      { command: 'Get-ChildItem' },
      {
        rule: { toolName: 'PowerShell', ruleContent: 'Get-ChildItem' },
        scope: 'command',
        target: 'Get-ChildItem',
      },
    ],
    // A program off the read allowlist (a runner) gets no rule (USO-05-CORR, default-deny).
    ['Bash', { command: 'npm test' }, undefined],
    // git is off the allowlist, and a reader with an option off its list gets none either (USO-05-CORR-2).
    ['Bash', { command: 'git status' }, undefined],
    ['Bash', { command: 'tree -o saida.txt' }, undefined],
    ['Bash', { command: 'rm -rf *' }, undefined],
    ['Bash', { command: 'echo a\necho b' }, undefined],
    ['Bash', { command: '   ' }, undefined],
    ['Bash', { command: 1 }, undefined],
    [
      'WebFetch',
      { url: 'https://docs.example.com/x?y=1' },
      {
        rule: { toolName: 'WebFetch', ruleContent: 'domain:docs.example.com' },
        scope: 'domain',
        target: 'docs.example.com',
      },
    ],
    ['WebFetch', { url: 'file:///C:/x' }, undefined],
    ['WebFetch', { url: 'não é url' }, undefined],
    ['Write', { file_path: 'C:\\x' }, undefined],
    ['Edit', { file_path: 'C:\\x', old_string: 'a', new_string: 'b' }, undefined],
    ['mcp__srv__tool', {}, undefined],
  ] as const)('%s %j', (tool, input, expected) => {
    expect(buildSessionRule(tool, input as never, READ_CONTEXT)).toEqual(expected);
  });

  it('a read gets a rule only with the read context (and then only for reading)', () => {
    const input = { file_path: READ_FILE };
    expect(buildSessionRule('Read', input)).toBeUndefined();
    expect(buildSessionRule('Read', input, READ_CONTEXT)).toEqual({
      rule: { toolName: 'Read', ruleContent: '//c/Users/tester/Projetos/outro/README.md' },
      scope: 'read_file',
      target: READ_FILE,
    });
    expect(buildSessionRule('Write', { ...input, content: 'x' }, READ_CONTEXT)).toBeUndefined();
  });
});

describe('"aprovar para a sessão" of a read (hosted-perms)', () => {
  it('a Read outside the project offers the exact file; allow_session sends that read rule only', async () => {
    const { broker, ask, cards } = setup({ readRules: READ_CONTEXT });
    const input = { file_path: READ_FILE };
    // No suggestions from the SDK (as for the reads of ~/.claude): the host builds the rule itself.
    const { result } = ask('Read', input);
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    const card = cards()[0];
    if (card === undefined) throw new Error('no card');
    expect(PendingInteractionSchema.safeParse(card).success).toBe(true);
    expect(card.sessionRule).toEqual({
      toolName: 'Read',
      ruleContent: '//c/Users/tester/Projetos/outro/README.md',
      scope: 'read_file',
      target: READ_FILE,
    });
    broker.answerPermission(permission(card, 'allow_session'));
    await expect(result).resolves.toEqual({
      behavior: 'allow',
      updatedInput: input,
      updatedPermissions: [
        {
          type: 'addRules',
          rules: [{ toolName: 'Read', ruleContent: '//c/Users/tester/Projetos/outro/README.md' }],
          behavior: 'allow',
          destination: 'session',
        },
      ],
    });
  });

  it('Glob and Grep on a folder offer that folder, as a Read rule', async () => {
    const { ask, cards } = setup({ readRules: READ_CONTEXT });
    void ask('Glob', { pattern: '**/*.md', path: READ_DIR }).result;
    void ask('Grep', { pattern: 'TODO', path: READ_DIR }, { requestId: REQ_2, toolUseID: TU_2 })
      .result;
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(2);
    });
    for (const card of cards()) {
      expect(card.sessionRule).toEqual({
        toolName: 'Read',
        ruleContent: '//c/Users/tester/Projetos/outro/**',
        scope: 'read_folder',
        target: READ_DIR,
      });
    }
  });

  it('settings.json, a folder above the profile and a write get no rule (allow_session -> CONFLICT)', async () => {
    const { broker, ask, cards } = setup({
      readRules: { env: READ_ENV, pathKind: (p) => (p.endsWith('.json') ? 'file' : 'directory') },
    });
    void ask('Read', { file_path: 'C:\\Users\\tester\\.claude\\settings.json' }).result;
    void ask('Glob', { pattern: '*', path: 'C:\\Users' }, { requestId: REQ_2, toolUseID: TU_2 })
      .result;
    void ask(
      'Write',
      { file_path: 'C:\\Users\\tester\\Projetos\\outro\\x.json', content: '{}' },
      { requestId: REQ_3, toolUseID: TU_3 },
    ).result;
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(3);
    });
    for (const card of cards()) {
      expect(card.sessionRule, card.toolName).toBeUndefined();
      const r = broker.answerPermission(permission(card, 'allow_session'));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('CONFLICT');
    }
  });

  it('suppressAlwaysAllowRule still removes the read rule', async () => {
    const { ask, cards } = setup({ readRules: READ_CONTEXT });
    void ask('Read', { file_path: READ_FILE }, { suppressAlwaysAllowRule: true }).result;
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    expect(cards()[0]?.sessionRule).toBeUndefined();
  });
});

describe('"aprovar para esta sessão" of a file edit (USO-05)', () => {
  const PROJECT = 'C:\\Users\\tester\\Projetos\\loja';
  const EDIT_CONTEXT = { env: READ_ENV, projectDir: PROJECT };

  it('a Write inside the session folder offers Edit(<folder>/**); allow_session sends exactly that rule', async () => {
    const { broker, ask, cards } = setup({ editRules: EDIT_CONTEXT });
    const input = { file_path: `${PROJECT}\\ola.txt`, content: 'Olá, Abajur' };
    const { result } = ask('Write', input);
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(1);
    });
    const card = cards()[0];
    if (card === undefined) throw new Error('no card');
    expect(PendingInteractionSchema.safeParse(card).success).toBe(true);
    expect(card.sessionRule).toEqual({
      toolName: 'Edit',
      ruleContent: '//c/Users/tester/Projetos/loja/**',
      scope: 'edit_folder',
      target: PROJECT,
    });
    broker.answerPermission(permission(card, 'allow_session'));
    await expect(result).resolves.toEqual({
      behavior: 'allow',
      updatedInput: input,
      updatedPermissions: [
        {
          type: 'addRules',
          rules: [{ toolName: 'Edit', ruleContent: '//c/Users/tester/Projetos/loja/**' }],
          behavior: 'allow',
          destination: 'session',
        },
      ],
    });
  });

  it('outside the folder, in .git or .claude, or without the edit context: no rule (allow_session -> CONFLICT)', async () => {
    const { broker, ask, cards } = setup({ editRules: EDIT_CONTEXT });
    void ask('Write', { file_path: 'C:\\Users\\tester\\outro\\x.txt', content: 'x' }).result;
    void ask(
      'Edit',
      { file_path: `${PROJECT}\\.git\\hooks\\pre-commit`, old_string: 'a', new_string: 'b' },
      { requestId: REQ_2, toolUseID: TU_2 },
    ).result;
    void ask(
      'Write',
      { file_path: `${PROJECT}\\.claude\\settings.json`, content: '{}' },
      { requestId: REQ_3, toolUseID: TU_3 },
    ).result;
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(3);
    });
    for (const card of cards()) {
      expect(card.sessionRule, card.toolName).toBeUndefined();
      const r = broker.answerPermission(permission(card, 'allow_session'));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('CONFLICT');
    }
    expect(
      buildSessionRule('Write', { file_path: `${PROJECT}\\ola.txt`, content: 'x' }, READ_CONTEXT),
    ).toBeUndefined();
  });
});

describe('denyAgent and the gate (USO-09)', () => {
  it('denies only the pending cards of that agent, with the fixed stop text', async () => {
    const { broker, ask, cards } = setup();
    const sub = ask('Bash', { command: 'npm test' }, { agentID: 'a1b2c3d4e5f60718' });
    void ask('Bash', { command: 'npm run lint' }, { requestId: REQ_2, toolUseID: TU_2 }).result;
    await vi.waitFor(() => {
      expect(cards()).toHaveLength(2);
    });
    expect(broker.denyAgent('a1b2c3d4e5f60718')).toBe(1);
    await expect(sub.result).resolves.toEqual({
      behavior: 'deny',
      message:
        'Parado pelo usuário no Abajur. Não tente de novo: encerre o turno e espere ele retomar.',
    });
    expect(broker.pendingCount).toBe(1);
  });

  it('a gate that says deny turns the request into a deny before any card', async () => {
    const { ask, cards } = setup({ gate: () => Promise.resolve('deny' as const) });
    await expect(ask('Bash', { command: 'npm test' }).result).resolves.toEqual({
      behavior: 'deny',
      message:
        'Parado pelo usuário no Abajur. Não tente de novo: encerre o turno e espere ele retomar.',
    });
    expect(cards()).toHaveLength(0);
  });
});
