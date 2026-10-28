import type { IpcOutput, NormalizedEvent } from '@escritorio/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { registerNativeConfirmHandler } from '@/lib/ipc/native-confirm';

import { createManualClock } from './clock';
import { createFixtureApi } from './create-api';
import { createDiskFixtureSource, must } from './testing';
import type { FixtureApi, FixtureApiOptions } from './types';

type Pending = IpcOutput<'listPendingInteractions'>['items'][number];

const apis: FixtureApi[] = [];
let confirmations: { method: string; input: unknown }[] = [];
let confirmAnswer = true;
let unregister: (() => void) | null = null;

beforeEach(() => {
  confirmations = [];
  confirmAnswer = true;
  unregister = registerNativeConfirmHandler((request) => {
    confirmations.push({ method: request.method, input: request.input });
    return Promise.resolve(confirmAnswer);
  });
});
afterEach(() => {
  unregister?.();
  for (const api of apis.splice(0)) api.fixture.dispose();
});

function make(options: FixtureApiOptions = {}) {
  const clock = createManualClock();
  const api = createFixtureApi({
    source: createDiskFixtureSource(),
    clock,
    speed: 'instant',
    hostedStepDelayMs: 1000,
    ...options,
  });
  apis.push(api);
  return { api, clock };
}

async function ok<T>(
  promise: Promise<{ ok: true; data: T } | { ok: false; error: { code: string } }>,
): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(`unexpected problem ${result.error.code}`);
  return result.data;
}

/** Picks a folder and starts a hosted session; returns its id. */
async function start(
  api: FixtureApi,
  extra: Partial<Parameters<FixtureApi['createHostedSession']>[0]> = {},
) {
  const picked = await ok(api.pickProjectFolder());
  if (picked.outcome !== 'picked') throw new Error('expected a folder');
  const created = await ok(
    api.createHostedSession({
      folderToken: picked.folderToken,
      access: 'claude-login',
      permissionMode: 'default',
      description: 'Quero uma loja',
      loadProjectSettings: false,
      ...extra,
    }),
  );
  if (created.outcome !== 'created') throw new Error('expected a session');
  return created.hostedSessionId;
}

async function pending(api: FixtureApi, sessionId: string): Promise<Pending[]> {
  return (await ok(api.listPendingInteractions({ sessionId }))).items;
}

async function timeline(
  api: FixtureApi,
  sessionId: string,
  kinds?: NormalizedEvent['kind'][],
): Promise<NormalizedEvent[]> {
  const page = await ok(
    api.getSessionTimeline({ sessionId, limit: 200, ...(kinds === undefined ? {} : { kinds }) }),
  );
  return page.items;
}

/** Answers the pending request as the card would: after the 700 ms guard. */
async function allow(
  api: FixtureApi,
  clock: { advance: (ms: number) => Promise<void> },
  p: Pending,
  decision: 'allow_once' | 'deny' | 'allow_session' = 'allow_once',
  message?: string,
) {
  await clock.advance(800);
  return api.answerPermission({
    sessionId: p.sessionId,
    requestId: p.requestId,
    toolUseId: p.toolUseId,
    inputSha256: p.inputSha256,
    decision,
    ...(message === undefined ? {} : { message }),
  });
}

describe('folder picker', () => {
  it('walks the sample folders: a good one, one with project settings, a Desktop root, a forbidden one, a cancel', async () => {
    const { api } = make();
    const a = await ok(api.pickProjectFolder());
    expect(a).toMatchObject({ outcome: 'picked', warnings: [] });
    const b = await ok(api.pickProjectFolder());
    expect(b).toMatchObject({
      outcome: 'picked',
      warnings: ['has_project_settings', 'has_project_mcp'],
    });
    const c = await ok(api.pickProjectFolder());
    expect(c).toMatchObject({ outcome: 'picked', warnings: ['desktop_or_documents_root'] });
    expect(await api.pickProjectFolder()).toMatchObject({
      ok: false,
      error: { code: 'FOLDER_NOT_ALLOWED', status: 422 },
    });
    expect(await ok(api.pickProjectFolder())).toEqual({ outcome: 'cancelled' });
    expect(await ok(api.pickProjectFolder())).toMatchObject({ outcome: 'picked' });
  });

  it('a scenario sets the sequence', async () => {
    const { api } = make({ scenario: { folderPicks: ['forbidden', 'cancel'] } });
    expect(await api.pickProjectFolder()).toMatchObject({
      ok: false,
      error: { code: 'FOLDER_NOT_ALLOWED' },
    });
    expect(await ok(api.pickProjectFolder())).toEqual({ outcome: 'cancelled' });
  });
});

describe('creating a hosted session', () => {
  it('needs a known folder token, a key for the api-key access, and the dialog for permissive modes', async () => {
    const { api } = make();
    const base = {
      access: 'claude-login',
      permissionMode: 'default',
      description: 'x',
      loadProjectSettings: false,
    } as const;
    expect(
      await api.createHostedSession({
        ...base,
        folderToken: '018f0000-0000-7000-8000-000000000000',
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    const picked = await ok(api.pickProjectFolder());
    if (picked.outcome !== 'picked') throw new Error('folder');
    expect(
      await api.createHostedSession({
        ...base,
        folderToken: picked.folderToken,
        access: 'api-key',
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'API_KEY_NOT_CONFIGURED', status: 412 },
    });
    expect(confirmations).toHaveLength(0);

    confirmAnswer = false;
    const cancelled = await ok(
      api.createHostedSession({
        ...base,
        folderToken: picked.folderToken,
        permissionMode: 'acceptEdits',
      }),
    );
    expect(cancelled).toEqual({ outcome: 'cancelled' });
    expect(confirmations).toEqual([
      {
        method: 'createHostedSession',
        input: expect.objectContaining({ permissionMode: 'acceptEdits' }) as unknown,
      },
    ]);

    confirmAnswer = true;
    const created = await ok(
      api.createHostedSession({
        ...base,
        folderToken: picked.folderToken,
        loadProjectSettings: true,
      }),
    );
    expect(created.outcome).toBe('created');
    expect(confirmations).toHaveLength(2);
    // the token is single use
    expect(
      await api.createHostedSession({ ...base, folderToken: picked.folderToken }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('the session appears at once, or later with sessionId null when the scenario lags (system/init)', async () => {
    const { api, clock } = make({ scenario: { hostedSessionIdLag: 600 } });
    const picked = await ok(api.pickProjectFolder());
    if (picked.outcome !== 'picked') throw new Error('folder');
    const created = await ok(
      api.createHostedSession({
        folderToken: picked.folderToken,
        access: 'claude-login',
        permissionMode: 'default',
        description: 'x',
        loadProjectSettings: false,
      }),
    );
    expect(created).toMatchObject({ outcome: 'created', sessionId: null });
    const before = (await ok(api.listSessions({ status: 'active' }))).items.filter(
      (s) => s.origin === 'hosted',
    );
    expect(before).toHaveLength(0);
    await clock.advance(700);
    const after = (await ok(api.listSessions({}))).items.filter((s) => s.origin === 'hosted');
    expect(after).toHaveLength(1);
    expect(after[0]?.sessionId).toBe(created.outcome === 'created' ? created.hostedSessionId : '');
  });
});

describe('the TechLead script', () => {
  it('asks three questions at once, one multi-select, then the plan, then Bash, Edit and Write', async () => {
    const { api, clock } = make();
    const resolved: { requestId: string; outcome: string }[] = [];
    api.onInteractionResolved((r) => resolved.push(r));
    const requested: Pending[] = [];
    api.onInteractionRequest((r) => requested.push(r));
    const sessionId = await start(api);

    // the session is created and the hosted run is "waiting_user" at the questions
    await clock.advance(1100);
    const [questions] = await pending(api, sessionId);
    expect(questions).toMatchObject({
      kind: 'question',
      toolName: 'AskUserQuestion',
      agentId: null,
    });
    expect(questions?.questions).toHaveLength(3);
    expect(questions?.questions?.some((q) => q.multiSelect)).toBe(true);
    expect(questions?.questions?.every((q) => q.options.length >= 2 && q.options.length <= 4)).toBe(
      true,
    );
    const sessions = await ok(api.listSessions({}));
    expect(sessions.items.find((s) => s.sessionId === sessionId)).toMatchObject({
      origin: 'hosted',
      status: 'waiting_user',
      needsAttention: true,
    });

    // the card guard: an answer in the first 700 ms is refused (SR-077)
    const q = must(questions);
    const answers = Object.fromEntries(
      (q.questions ?? []).map((x) => [x.question, x.options[0]?.label ?? '']),
    );
    const body = {
      sessionId,
      requestId: q.requestId,
      toolUseId: q.toolUseId,
      inputSha256: q.inputSha256,
      answers,
    };
    expect(await api.answerQuestion(body)).toMatchObject({
      ok: false,
      error: { code: 'CARD_TOO_RECENT' },
    });
    await clock.advance(800);
    // wrong hash, wrong tool call, wrong set of questions
    expect(await api.answerQuestion({ ...body, inputSha256: 'a'.repeat(64) })).toMatchObject({
      ok: false,
      error: { code: 'INPUT_HASH_MISMATCH' },
    });
    expect(await api.answerQuestion({ ...body, toolUseId: 'toolu_other' })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(await api.answerQuestion({ ...body, answers: { outra: 'x' } })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(await api.answerQuestion({ ...body, sessionId: 'outra-sessao-123' })).toMatchObject({
      ok: false,
      error: { code: 'REQUEST_NOT_FOUND' },
    });
    // a permission answer does not fit a question
    expect(
      await api.answerPermission({
        sessionId,
        requestId: q.requestId,
        toolUseId: q.toolUseId,
        inputSha256: q.inputSha256,
        decision: 'allow_once',
      }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

    // every attempt counts for the limit of 5 answers per 10 s and session (SR-039): let the window pass
    await clock.advance(10_000);
    expect(await ok(api.answerQuestion(body))).toEqual({ outcome: 'answered' });
    expect(resolved).toEqual(
      [{ requestId: q.requestId, outcome: 'answered', sessionId }]
        .map(({ requestId, outcome }) => ({ requestId, outcome }))
        .map((r) => expect.objectContaining(r) as unknown),
    );
    await clock.advance(10_000);
    expect(await api.answerQuestion(body)).toMatchObject({
      ok: false,
      error: { code: 'REQUEST_ALREADY_ANSWERED', status: 409 },
    });

    // the plan: "Pedir mudanças" is a deny with a message and the TechLead proposes it again
    await clock.advance(1100);
    const [plan1] = await pending(api, sessionId);
    expect(plan1).toMatchObject({ kind: 'permission', toolName: 'ExitPlanMode', agentId: null });
    expect(plan1?.input.plan).toEqual(expect.stringContaining('# Plano da loja'));
    expect(await ok(allow(api, clock, must(plan1), 'deny', 'Menos páginas'))).toEqual({
      outcome: 'applied',
    });
    await clock.advance(2100);
    const [plan2] = await pending(api, sessionId);
    expect(plan2?.requestId).not.toBe(plan1?.requestId);
    expect(plan2?.input.plan).toEqual(expect.stringContaining('Revisado'));
    expect(await ok(allow(api, clock, must(plan2)))).toEqual({ outcome: 'applied' });

    // three permissions from the frontend UI sub-agent
    await clock.advance(2100);
    const [bash] = await pending(api, sessionId);
    expect(bash).toMatchObject({
      toolName: 'Bash',
      agentId: 'fx-frontend-ui',
      sessionRule: { toolName: 'Bash', ruleContent: 'pnpm add:*' },
    });
    // "aprovar para a sessão" goes through the native dialog; cancelling leaves the card pending
    confirmAnswer = false;
    expect(await ok(allow(api, clock, must(bash), 'allow_session'))).toEqual({
      outcome: 'cancelled',
    });
    expect(await pending(api, sessionId)).toHaveLength(1);
    confirmAnswer = true;
    expect(await ok(allow(api, clock, must(bash), 'allow_session'))).toEqual({
      outcome: 'applied',
    });
    expect(confirmations.filter((c) => c.method === 'answerPermission')).toHaveLength(2);

    await clock.advance(1100);
    const [edit] = await pending(api, sessionId);
    expect(edit).toMatchObject({
      toolName: 'Edit',
      sessionRule: { toolName: 'Edit', ruleContent: 'src/app/**' },
    });
    expect(await ok(allow(api, clock, must(edit), 'deny'))).toEqual({ outcome: 'applied' });
    await clock.advance(1100);
    const [write] = await pending(api, sessionId);
    expect(write).toMatchObject({ toolName: 'Write' });
    // The host built no session rule for the Write: "aprovar para a sessão" is refused with CONFLICT, like the main does,
    // before any dialog, and the request stays pending (a fresh rate-limit window first, SR-039).
    expect(write).not.toHaveProperty('sessionRule');
    await clock.advance(10_000);
    expect(await allow(api, clock, must(write), 'allow_session')).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(confirmations.filter((c) => c.method === 'answerPermission')).toHaveLength(2);
    expect(await pending(api, sessionId)).toHaveLength(1);
    expect(await ok(allow(api, clock, must(write)))).toEqual({ outcome: 'applied' });
    await clock.advance(10_000);
    expect(await allow(api, clock, must(write))).toMatchObject({
      ok: false,
      error: { code: 'REQUEST_ALREADY_ANSWERED' },
    });

    await clock.advance(3000);
    expect(await pending(api, sessionId)).toHaveLength(0);
    expect(requested.map((r) => r.toolName)).toEqual([
      'AskUserQuestion',
      'ExitPlanMode',
      'ExitPlanMode',
      'Bash',
      'Edit',
      'Write',
    ]);
    expect(resolved).toHaveLength(6);

    // everything is on the timeline: the audit trail with hashes (never the text), the tools that ran or were refused
    const events = await timeline(api, sessionId);
    const actions = events.flatMap((e) =>
      e.kind === 'user_action' ? [`${e.action}/${e.outcome}/${e.confirmation}`] : [],
    );
    expect(actions).toEqual([
      'create_session/applied/none',
      'answer_question/applied/card',
      'deny/applied/card',
      'approve_once/applied/card',
      'approve_session/applied/native_dialog',
      'deny/applied/card',
      'approve_once/applied/card',
    ]);
    expect(
      events
        .flatMap((e) => (e.kind === 'user_action' ? [e.content_sha256] : []))
        .every((h) => h === undefined || /^[0-9a-f]{64}$/.test(h)),
    ).toBe(true);
    expect(events.find((e) => e.kind === 'tool_error' && e.tool === 'Edit')).toBeDefined();
    expect(events.find((e) => e.kind === 'tool_end' && e.tool === 'Write')).toBeDefined();
    const final = (await ok(api.listSessions({}))).items.find((s) => s.sessionId === sessionId);
    expect(final).toMatchObject({ status: 'idle', needsAttention: false });
  });

  it('an unanswered request expires after 30 minutes and the answer is refused', async () => {
    const { api, clock } = make();
    const resolved: string[] = [];
    api.onInteractionResolved((r) => resolved.push(r.outcome));
    const sessionId = await start(api);
    await clock.advance(1100);
    const [q] = await pending(api, sessionId);
    await clock.advance(31 * 60_000);
    expect(resolved[0]).toBe('expired');
    const answers = Object.fromEntries(
      (q?.questions ?? []).map((x) => [x.question, x.options[0]?.label ?? '']),
    );
    expect(
      await api.answerQuestion({
        sessionId,
        requestId: q?.requestId ?? '',
        toolUseId: q?.toolUseId ?? '',
        inputSha256: q?.inputSha256 ?? '',
        answers,
      }),
    ).toMatchObject({ ok: false, error: { code: 'REQUEST_EXPIRED', status: 410 } });
  });

  it('the permission mode decides which tools ask at all', async () => {
    const { api, clock } = make();
    const sessionId = await start(api, { permissionMode: 'acceptEdits' });
    expect(confirmations.map((c) => c.method)).toEqual(['createHostedSession']);
    await clock.advance(1100);
    const [q] = await pending(api, sessionId);
    const answers = Object.fromEntries(
      (q?.questions ?? []).map((x) => [x.question, x.options[0]?.label ?? '']),
    );
    await clock.advance(800);
    await ok(
      api.answerQuestion({
        sessionId,
        requestId: q?.requestId ?? '',
        toolUseId: q?.toolUseId ?? '',
        inputSha256: q?.inputSha256 ?? '',
        answers,
      }),
    );
    await clock.advance(1100);
    const [plan] = await pending(api, sessionId);
    await ok(allow(api, clock, must(plan)));
    await clock.advance(2100);
    // Edit and Write are allowed by the mode: only Bash asks
    const [bash] = await pending(api, sessionId);
    expect(bash).toMatchObject({ toolName: 'Bash' });
    await ok(allow(api, clock, must(bash)));
    await clock.advance(5000);
    expect(await pending(api, sessionId)).toHaveLength(0);
    const events = await timeline(api, sessionId, ['tool_end']);
    expect(events.map((e) => e.tool)).toEqual(expect.arrayContaining(['Bash', 'Edit', 'Write']));
  });

  it('raising the mode asks the native dialog, lowering it does not, and a finished session refuses', async () => {
    const { api, clock } = make();
    const sessionId = await start(api);
    confirmAnswer = false;
    expect(await ok(api.setSessionPermissionMode({ sessionId, mode: 'auto' }))).toEqual({
      outcome: 'cancelled',
    });
    confirmAnswer = true;
    expect(await ok(api.setSessionPermissionMode({ sessionId, mode: 'acceptEdits' }))).toEqual({
      outcome: 'applied',
      mode: 'acceptEdits',
    });
    const calls = confirmations.length;
    expect(await ok(api.setSessionPermissionMode({ sessionId, mode: 'plan' }))).toEqual({
      outcome: 'applied',
      mode: 'plan',
    });
    expect(confirmations).toHaveLength(calls);
    expect(
      await api.setSessionPermissionMode({ sessionId: 'nao-existe-123', mode: 'plan' }),
    ).toMatchObject({ ok: false, error: { code: 'SESSION_NOT_FOUND' } });
    expect(await ok(api.stopSession({ sessionId }))).toEqual({ outcome: 'stopping' });
    await clock.advance(700);
    expect(await api.setSessionPermissionMode({ sessionId, mode: 'plan' })).toMatchObject({
      ok: false,
      error: { code: 'SESSION_NOT_ACTIVE' },
    });
  });

  it('stopping the session closes what was pending and stops the script', async () => {
    const { api, clock } = make();
    const resolved: string[] = [];
    api.onInteractionResolved((r) => resolved.push(r.outcome));
    const sessionId = await start(api);
    await clock.advance(1100);
    expect(await pending(api, sessionId)).toHaveLength(1);
    expect(await ok(api.stopSession({ sessionId }))).toEqual({ outcome: 'stopping' });
    await clock.advance(700);
    expect(resolved).toEqual(['session_closed']);
    expect(await pending(api, sessionId)).toHaveLength(0);
    const s = (await ok(api.listSessions({}))).items.find((x) => x.sessionId === sessionId);
    expect(s?.status).toBe('stopped');
    await clock.advance(20_000);
    expect(await pending(api, sessionId)).toHaveLength(0);
  });

  it('a window that is not focused refuses the approval; a scenario can start with the run in progress', async () => {
    const { api, clock } = make({ scenario: { hostedSession: 'running', windowFocused: false } });
    await api.fixture.ready();
    await clock.advance(1100);
    const sessions = (await ok(api.listSessions({}))).items.filter((s) => s.origin === 'hosted');
    expect(sessions).toHaveLength(1);
    const [q] = await pending(api, sessions[0]?.sessionId ?? '');
    await clock.advance(800);
    const answers = Object.fromEntries(
      (q?.questions ?? []).map((x) => [x.question, x.options[0]?.label ?? '']),
    );
    expect(
      await api.answerQuestion({
        sessionId: q?.sessionId ?? '',
        requestId: q?.requestId ?? '',
        toolUseId: q?.toolUseId ?? '',
        inputSha256: q?.inputSha256 ?? '',
        answers,
      }),
    ).toMatchObject({ ok: false, error: { code: 'WINDOW_NOT_FOCUSED' } });
  });

  it('is deterministic: the same options give the same texts and structure', async () => {
    const run = async () => {
      const { api, clock } = make({ seed: 7 });
      const sessionId = await start(api);
      await clock.advance(1100);
      const [q] = await pending(api, sessionId);
      return JSON.stringify([q?.input, q?.inputSha256]);
    };
    expect(await run()).toBe(await run());
  });
});

describe('notifications of the hosted run', () => {
  it('raises needs_you when a question or a permission appears', async () => {
    const { api, clock } = make();
    const notifications: { kind: string; body: string }[] = [];
    api.onNotification((n) => notifications.push(n));
    const spy = vi.fn();
    api.onSessionsChanged(spy);
    await start(api);
    await clock.advance(1100);
    expect(notifications.map((n) => n.kind)).toEqual(['needs_you']);
    expect(notifications[0]?.body).toMatch(/precisa de você/);
    expect(spy).toHaveBeenCalled();
  });
});
