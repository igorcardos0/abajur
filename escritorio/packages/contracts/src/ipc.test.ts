import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import { uuidv7 } from './ids.ts';
import {
  AgentMessageTextSchema,
  HOSTED_PERMISSION_MODES,
  IPC_CONTRACT,
  IPC_METHOD_NAMES,
  MAX_ARRAY_LENGTH,
  MAX_MESSAGE_CHARS,
  MAX_PAGE_LIMIT,
  MAX_STRING_LENGTH,
  PERMISSIVE_PERMISSION_MODES,
  PROBLEM_CATALOG,
  ProblemSchema,
  codePointLength,
  ipcChannel,
  isSafeProblemText,
  problem,
  resultSchema,
  type EscritorioApi,
  type InvokeMethodName,
  type InvokeSpec,
  type IpcOutput,
  type Problem,
  type Result,
  type SubscribeMethodName,
  type SubscribeSpec,
  type Unsubscribe,
} from './ipc.ts';
import { sessionMetricsV1 } from './metrics-v1.test-fixtures.ts';

const SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';
const TS = '2026-10-27T21:00:00.000Z';
const SHA = 'a'.repeat(64);
const REQ = '58e8f1b6-5b07-4fe5-ad8b-4256ca81d06b';
const PROJECT = uuidv7();
const MESSAGE = uuidv7();
const event = {
  event_id: uuidv7(),
  schema_version: 1,
  source: 'hook',
  session_id: SESSION,
  project_dir: null,
  kind: 'stop',
  ts: TS,
  redact_version: 'r1',
  payload: {},
};
const pending = {
  requestId: REQ,
  toolUseId: 'toolu_01',
  sessionId: SESSION,
  agentId: null,
  kind: 'permission',
  toolName: 'Bash',
  input: { command: 'node -e "1"' },
  inputSha256: SHA,
  sessionRule: { toolName: 'Bash', ruleContent: 'node -e *' },
  createdAt: TS,
  expiresAt: TS,
};
const connection = { ingest: 'live', controlServer: 'up', hooks: 'installed', lastEventAt: TS };
const tokens = { input: 1, output: 2, cacheCreation: 3, cacheRead: 4 };

/** One valid input and output per invoke method (adding a method without samples fails the suite). */
const SAMPLES: Record<InvokeMethodName, { input: unknown; output: unknown }> = {
  listProjects: {
    input: { limit: 20 },
    output: {
      items: [
        {
          projectId: PROJECT,
          name: 'escritorio',
          dir: 'C:\\p',
          lastActivityAt: TS,
          sessionCount: 2,
          activeSessionCount: 1,
        },
      ],
      nextCursor: 'abc_DEF-1',
    },
  },
  listSessions: {
    input: { projectId: PROJECT, status: 'active' },
    output: {
      items: [
        {
          sessionId: SESSION,
          projectId: PROJECT,
          origin: 'external',
          status: 'active',
          title: null,
          startedAt: TS,
          lastEventAt: TS,
          activeAgents: 3,
          needsAttention: true,
        },
      ],
      nextCursor: null,
    },
  },
  getSessionTimeline: {
    input: {
      sessionId: SESSION,
      kinds: ['tool_start', 'stop'],
      from: TS,
      agentId: null,
      cursor: 'c1',
      limit: MAX_PAGE_LIMIT,
    },
    output: { items: [event], nextCursor: null },
  },
  getReplaySnapshots: {
    input: { sessionId: SESSION },
    output: {
      items: [{ seq: 0, ts: TS, eventId: uuidv7(), stateVersion: 1, state: { agents: [] } }],
      nextCursor: null,
    },
  },
  getMetrics: {
    input: { scope: 'agent', sessionId: SESSION, agentId: 'a7ef54b8dcf846b4e' },
    output: {
      version: 0,
      scope: 'agent',
      id: 'a7ef54b8dcf846b4e',
      from: null,
      to: null,
      durationMs: 10,
      tokens,
      toolCalls: 1,
      errors: 0,
      agents: [
        { agentId: null, agentType: null, durationMs: null, tokens: null, toolCalls: 0, errors: 0 },
      ],
    },
  },
  getSession: {
    input: { sessionId: SESSION },
    output: {
      sessionId: SESSION,
      projectId: PROJECT,
      origin: 'hosted',
      status: 'idle',
      title: 'Landing',
      startedAt: TS,
      lastEventAt: TS,
      activeAgents: 0,
      needsAttention: false,
      activeAgentTypes: ['techlead'],
      eventCount: 10,
    },
  },
  getMetricsV1: { input: { scope: 'session', sessionId: SESSION }, output: sessionMetricsV1 },
  getSessionBoard: {
    input: { sessionId: SESSION },
    output: {
      outcome: 'available',
      relativePath: 'docs/techlead/status.md',
      markdown: '# Status\n\n| Onda | Estado |\n|---|---|\n| 1 | em andamento |',
      truncated: false,
      updatedAt: TS,
    },
  },
  getAgentReport: {
    input: { sessionId: SESSION, agentId: 'a7ef54b8dcf846b4e' },
    output: {
      outcome: 'available',
      source: 'last_assistant_message',
      relativePath: null,
      markdown: 'STATUS: CONCLUIDO',
      truncated: false,
      updatedAt: TS,
    },
  },
  sendMessage: {
    input: { sessionId: SESSION, agentId: null, text: 'olá' },
    output: { messageId: MESSAGE, status: 'queued' },
  },
  getMessageStatus: {
    input: { messageId: MESSAGE },
    output: { messageId: MESSAGE, status: 'failed', reason: 'agent_ended', updatedAt: TS },
  },
  pauseAgent: {
    input: { sessionId: SESSION, agentId: 'a7ef54b8dcf846b4e' },
    output: { status: 'paused', maxPauseMs: 1000, expiresAt: TS },
  },
  resumeAgent: { input: { sessionId: SESSION, agentId: null }, output: { status: 'running' } },
  stopAgent: { input: { sessionId: SESSION, agentId: null }, output: { outcome: 'cancelled' } },
  stopSession: { input: { sessionId: SESSION }, output: { outcome: 'stopping' } },
  resumeSession: { input: { sessionId: SESSION }, output: { outcome: 'resumed' } },
  getControlState: {
    input: { sessionId: SESSION },
    output: {
      maxPauseMs: 565_000,
      targets: [{ agentId: null, state: 'paused', pausedUntil: TS, queued: 2 }],
      sessionStoppedAt: null,
    },
  },
  inspectProjectFolder: {
    input: { folderToken: uuidv7() },
    output: {
      displayPath: 'C:\\proj',
      files: [{ relativePath: '.mcp.json', status: 'read', bytes: 10, sha256: SHA }],
      settingsSha256: SHA,
      hooks: [],
      mcpServers: [{ file: '.mcp.json', name: 'docs', type: 'stdio' }],
      allowRules: [],
      envNames: [],
      defaultModes: [],
      agents: [],
      commands: [],
      skills: [],
      truncated: false,
    },
  },
  getHostedSessionInfo: {
    input: { sessionId: SESSION },
    output: {
      hostedSessionId: uuidv7(),
      access: 'claude-login',
      permissionMode: 'default',
      projectSettingsLoaded: false,
      state: 'running',
      startedAt: TS,
    },
  },
  interruptSession: { input: { sessionId: SESSION }, output: { outcome: 'interrupted' } },
  pickProjectFolder: {
    input: {},
    output: {
      outcome: 'picked',
      folderToken: uuidv7(),
      displayPath: 'C:\\proj',
      warnings: ['has_project_settings'],
    },
  },
  createHostedSession: {
    input: {
      folderToken: uuidv7(),
      access: 'claude-login',
      permissionMode: 'default',
      description: 'Landing page',
      loadProjectSettings: false,
    },
    output: { outcome: 'created', hostedSessionId: uuidv7(), sessionId: null },
  },
  setSessionPermissionMode: {
    input: { sessionId: SESSION, mode: 'plan' },
    output: { outcome: 'applied', mode: 'plan' },
  },
  listPendingInteractions: { input: {}, output: { items: [pending] } },
  answerQuestion: {
    input: {
      sessionId: SESSION,
      requestId: REQ,
      toolUseId: 'toolu_01',
      inputSha256: SHA,
      answers: { 'Prefere A ou B?': 'B' },
    },
    output: { outcome: 'answered' },
  },
  answerPermission: {
    input: {
      sessionId: SESSION,
      requestId: REQ,
      toolUseId: 'toolu_01',
      inputSha256: SHA,
      decision: 'deny',
      message: 'não',
    },
    output: { outcome: 'applied' },
  },
  getHooksStatus: { input: {}, output: { state: 'installed', version: '1.0.0', issues: [] } },
  installHooks: { input: {}, output: { outcome: 'installed', backupCreated: true } },
  uninstallHooks: { input: {}, output: { outcome: 'cancelled' } },
  getApiKeyStatus: { input: {}, output: { configured: false } },
  setApiKey: {
    input: { apiKey: 'sk-ant-test-0000000000000000' },
    output: { outcome: 'saved', configured: true },
  },
  removeApiKey: {
    input: {},
    output: { outcome: 'removed', configured: false, sessionsUsingPreviousKey: 0 },
  },
  getSoundSettings: { input: {}, output: { muted: false, volume: 0.5 } },
  setSoundSettings: { input: { muted: true, volume: 0 }, output: { muted: true, volume: 0 } },
  deleteProject: { input: { projectId: PROJECT }, output: { outcome: 'deleted' } },
  getConnectionState: { input: {}, output: connection },
  openExternal: { input: { url: 'https://example.com/docs' }, output: { outcome: 'opened' } },
};

const SUBSCRIPTION_SAMPLES: Record<SubscribeMethodName, unknown> = {
  onEvents: { events: [event] },
  onConnectionState: connection,
  onSessionsChanged: { sessionIds: [SESSION] },
  onMessageStatus: { messageId: MESSAGE, status: 'delivered', updatedAt: TS },
  onInteractionRequest: pending,
  onInteractionResolved: { requestId: REQ, sessionId: SESSION, outcome: 'expired' },
  onNotification: {
    notificationId: uuidv7(),
    kind: 'needs_you',
    sessionId: SESSION,
    title: 't',
    body: 'b',
    createdAt: TS,
  },
  onOpenSession: { sessionId: SESSION },
  onControlNotice: { kind: 'server_down', at: TS, code: 'exit_1', message: 'fora do ar' },
  onControlState: { sessionId: SESSION, agentId: null, state: 'running', pausedUntil: null },
};

const entries = Object.entries(IPC_CONTRACT) as [string, InvokeSpec | SubscribeSpec][];
const invokes = entries.filter((e): e is [InvokeMethodName, InvokeSpec] => e[1].kind === 'invoke');
const subscriptions = entries.filter(
  (e): e is [SubscribeMethodName, SubscribeSpec] => e[1].kind === 'subscribe',
);

function withExtra(value: unknown): unknown {
  return { ...(value as Record<string, unknown>), unexpected: 1 };
}

describe('IPC_CONTRACT table (SR-073)', () => {
  it('is one table of named methods, no generic invoke/send/on', () => {
    expect(IPC_METHOD_NAMES).toEqual(Object.keys(IPC_CONTRACT));
    for (const generic of ['invoke', 'send', 'on', 'emit', 'ipcRenderer', 'require']) {
      expect(IPC_METHOD_NAMES).not.toContain(generic);
    }
    for (const [name] of subscriptions) expect(name.startsWith('on'), name).toBe(true);
    for (const [name] of invokes) expect(name.startsWith('on'), name).toBe(false);
    expect(ipcChannel('sendMessage')).toBe('escritorio:sendMessage');
  });

  it('has samples for every method', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(invokes.map(([n]) => n).sort());
    expect(Object.keys(SUBSCRIPTION_SAMPLES).sort()).toEqual(subscriptions.map(([n]) => n).sort());
  });

  it('declares native confirmation for every critical action (REC-13)', () => {
    const always = invokes
      .filter(([, s]) => s.nativeConfirmation === 'always')
      .map(([n]) => n)
      .sort();
    expect(always).toEqual(
      [
        'deleteProject',
        'installHooks',
        'openExternal',
        'removeApiKey',
        'setApiKey',
        'stopAgent',
        'stopSession',
        'uninstallHooks',
      ].sort(),
    );
    const conditional = invokes
      .filter(([, s]) => s.nativeConfirmation === 'conditional')
      .map(([n]) => n)
      .sort();
    expect(conditional).toEqual([
      'answerPermission',
      'createHostedSession',
      'setSessionPermissionMode',
    ]);
    for (const [, s] of invokes)
      if (s.nativeConfirmation === 'conditional') expect(s.confirmationNote).toBeTruthy();
  });

  it('declares the SR-039 rate limits', () => {
    expect(IPC_CONTRACT.sendMessage.rateLimit).toEqual({ max: 10, windowMs: 60_000, per: 'agent' });
    for (const n of ['pauseAgent', 'resumeAgent', 'stopAgent', 'stopSession'] as const) {
      expect(IPC_CONTRACT[n].rateLimit).toEqual({ max: 30, windowMs: 60_000, per: 'app' });
    }
    for (const n of ['answerPermission', 'answerQuestion'] as const) {
      expect(IPC_CONTRACT[n].rateLimit).toEqual({ max: 20, windowMs: 10_000, per: 'session' });
    }
    expect(IPC_CONTRACT.installHooks.rateLimit).toEqual({ concurrency: 1 });
  });
});

describe.each(invokes)('%s schemas', (name, spec) => {
  const sample = SAMPLES[name];

  it('accepts the valid input and output', () => {
    expect(spec.input.safeParse(sample.input).error).toBeUndefined();
    expect(spec.output.safeParse(sample.output).error).toBeUndefined();
    expect(resultSchema(spec.output).safeParse({ ok: true, data: sample.output }).success).toBe(
      true,
    );
  });

  it('rejects unknown fields in input and output (.strict)', () => {
    expect(spec.input.safeParse(withExtra(sample.input)).success).toBe(false);
    expect(spec.output.safeParse(withExtra(sample.output)).success).toBe(false);
  });

  it('rejects a __proto__ key from JSON', () => {
    const json = JSON.stringify(sample.input).replace(/^\{/, '{"__proto__":{"polluted":1},');
    const parsed = JSON.parse(json.replace(',}', '}')) as unknown;
    expect(spec.input.safeParse(parsed).success).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects non-object input', () => {
    expect(spec.input.safeParse(null).success).toBe(false);
    expect(spec.input.safeParse('x').success).toBe(false);
  });
});

describe.each(subscriptions)('%s payload', (name, spec) => {
  it('accepts the sample and rejects extra fields', () => {
    const sample = SUBSCRIPTION_SAMPLES[name];
    expect(spec.payload.safeParse(sample).error).toBeUndefined();
    expect(spec.payload.safeParse(withExtra(sample)).success).toBe(false);
  });
});

describe('size limits (SR-075 / SR-036)', () => {
  it('message text: 1..8,000 characters (code points), never blank', () => {
    expect(AgentMessageTextSchema.safeParse('x'.repeat(MAX_MESSAGE_CHARS)).success).toBe(true);
    expect(AgentMessageTextSchema.safeParse('x'.repeat(MAX_MESSAGE_CHARS + 1)).success).toBe(false);
    expect(AgentMessageTextSchema.safeParse('😀'.repeat(MAX_MESSAGE_CHARS)).success).toBe(true);
    expect(AgentMessageTextSchema.safeParse('😀'.repeat(MAX_MESSAGE_CHARS + 1)).success).toBe(
      false,
    );
    expect(AgentMessageTextSchema.safeParse('').success).toBe(false);
    expect(AgentMessageTextSchema.safeParse('   \n').success).toBe(false);
    expect(codePointLength('a😀b')).toBe(3);
  });

  it('strings are capped at 64 KB and arrays at 1,000', () => {
    const big = 'x'.repeat(MAX_STRING_LENGTH + 1);
    expect(
      IPC_CONTRACT.answerQuestion.input.safeParse({
        ...(SAMPLES.answerQuestion.input as object),
        answers: { q: big },
      }).success,
    ).toBe(false);
    const ids = Array.from({ length: MAX_ARRAY_LENGTH + 1 }, () => SESSION);
    expect(IPC_CONTRACT.onSessionsChanged.payload.safeParse({ sessionIds: ids }).success).toBe(
      false,
    );
    expect(
      IPC_CONTRACT.onSessionsChanged.payload.safeParse({ sessionIds: ids.slice(1) }).success,
    ).toBe(true);
  });

  it('pagination limit is 1..200 and cursors are opaque base64url', () => {
    const s = IPC_CONTRACT.listProjects.input;
    expect(s.safeParse({ limit: MAX_PAGE_LIMIT }).success).toBe(true);
    expect(s.safeParse({ limit: MAX_PAGE_LIMIT + 1 }).success).toBe(false);
    expect(s.safeParse({ limit: 0 }).success).toBe(false);
    expect(s.safeParse({ cursor: '../etc' }).success).toBe(false);
    expect(s.safeParse({ cursor: 'x'.repeat(513) }).success).toBe(false);
  });

  it('answers: 1 to 4 questions', () => {
    const s = IPC_CONTRACT.answerQuestion.input;
    const base = SAMPLES.answerQuestion.input as Record<string, unknown>;
    expect(s.safeParse({ ...base, answers: {} }).success).toBe(false);
    expect(
      s.safeParse({ ...base, answers: { a: '1', b: '2', c: '3', d: '4', e: '5' } }).success,
    ).toBe(false);
  });
});

describe('security invariants of the contract', () => {
  it('never offers bypassPermissions (REC-10)', () => {
    expect(HOSTED_PERMISSION_MODES).not.toContain('bypassPermissions');
    expect(JSON.stringify(HOSTED_PERMISSION_MODES)).not.toMatch(/bypass/i);
    const create = IPC_CONTRACT.createHostedSession.input;
    const base = SAMPLES.createHostedSession.input as Record<string, unknown>;
    expect(create.safeParse({ ...base, permissionMode: 'bypassPermissions' }).success).toBe(false);
    expect(create.safeParse({ ...base, allowDangerouslySkipPermissions: true }).success).toBe(
      false,
    );
    expect(
      IPC_CONTRACT.setSessionPermissionMode.input.safeParse({
        sessionId: SESSION,
        mode: 'bypassPermissions',
      }).success,
    ).toBe(false);
    expect(PERMISSIVE_PERMISSION_MODES).toEqual(['acceptEdits', 'auto']);
  });

  it('no method returns the API key (SR-100)', () => {
    for (const [name, spec] of invokes) {
      const shape = JSON.stringify(spec.output.toJSONSchema({ unrepresentable: 'any' }));
      expect(shape, name).not.toMatch(/apiKey"|secret|password|credential/i);
      // `getMetricsV1` ranks bottlenecks by a data `key` (agent/task key), not a secret.
      if (name !== 'getMetricsV1') expect(shape, name).not.toMatch(/"key"/i);
    }
    expect(
      IPC_CONTRACT.getApiKeyStatus.output.safeParse({ configured: true, apiKey: 'sk-ant-x' })
        .success,
    ).toBe(false);
    expect(
      IPC_CONTRACT.setApiKey.output.safeParse({ outcome: 'saved', configured: true, apiKey: 'sk' })
        .success,
    ).toBe(false);
  });

  it('createHostedSession takes a folder token from the native picker, not a path', () => {
    const base = SAMPLES.createHostedSession.input as Record<string, unknown>;
    expect(
      IPC_CONTRACT.createHostedSession.input.safeParse({ ...base, folderToken: 'C:\\Windows' })
        .success,
    ).toBe(false);
  });

  it('allow-once and answers are bound to requestId + toolUseId + input hash (SR-077)', () => {
    const s = IPC_CONTRACT.answerPermission.input;
    const base = SAMPLES.answerPermission.input as Record<string, unknown>;
    for (const key of ['requestId', 'toolUseId', 'inputSha256']) {
      const { [key]: _removed, ...rest } = base;
      expect(s.safeParse(rest).success, key).toBe(false);
    }
    expect(s.safeParse({ ...base, inputSha256: 'ABC' }).success).toBe(false);
    expect(s.safeParse({ ...base, decision: 'allow_always' }).success).toBe(false);
    expect(
      s.safeParse({ ...base, updatedPermissions: [{ destination: 'localSettings' }] }).success,
    ).toBe(false);
  });

  it('session documents (board/report) carry only relative display paths and bounded text (SR-045/SR-075)', () => {
    const board = IPC_CONTRACT.getSessionBoard.output;
    const base = SAMPLES.getSessionBoard.output as Record<string, unknown>;
    for (const bad of [
      'C:\\Users\\x\\docs\\techlead\\status.md',
      '\\\\server\\share\\status.md',
      '/etc/passwd',
      'docs/../../../Windows/win.ini',
      '',
    ]) {
      expect(board.safeParse({ ...base, relativePath: bad }).success, bad).toBe(false);
    }
    expect(board.safeParse({ ...base, markdown: 'x'.repeat(MAX_STRING_LENGTH + 1) }).success).toBe(
      false,
    );
    expect(board.safeParse({ outcome: 'unavailable', reason: 'no_file' }).success).toBe(true);
    expect(board.safeParse({ outcome: 'unavailable', reason: 'no_file', path: 'x' }).success).toBe(
      false,
    );
    const report = IPC_CONTRACT.getAgentReport.output;
    const reportBase = SAMPLES.getAgentReport.output as Record<string, unknown>;
    expect(report.safeParse({ ...reportBase, source: 'transcript' }).success).toBe(false);
    expect(report.safeParse(withExtra(reportBase)).success).toBe(false);
  });
});

describe('RFC 9457 problems', () => {
  it('builds valid problems for every catalog code', () => {
    for (const code of Object.keys(PROBLEM_CATALOG) as (keyof typeof PROBLEM_CATALOG)[]) {
      const p = problem(code, { instance: `urn:escritorio:request:${uuidv7()}` });
      expect(ProblemSchema.parse(p)).toEqual(p);
      expect(p.code).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(p.type).toBe(`urn:escritorio:problem:${code.toLowerCase().replaceAll('_', '-')}`);
    }
  });

  it('carries field errors and is a valid Result error', () => {
    const p = problem('VALIDATION_FAILED', {
      detail: 'O texto passa de 8.000 caracteres.',
      errors: [{ path: 'text', code: 'TOO_BIG', message: 'no máximo 8000 caracteres' }],
    });
    expect(
      resultSchema(IPC_CONTRACT.sendMessage.output).safeParse({ ok: false, error: p }).success,
    ).toBe(true);
  });

  it.each([
    ['windows path', 'falhou em C:\\Users\\usuario\\.claude\\settings.json'],
    ['forward slash drive', 'erro em C:/Users/x'],
    ['unc', 'falha em \\\\servidor\\share\\x'],
    ['posix home', 'erro em /home/x/.ssh'],
    ['file url', 'file:///C:/x'],
    ['stack', 'Error: boom\n    at handler (main.js:1:1)'],
  ])('rejects detail with %s', (_label, detail) => {
    expect(isSafeProblemText(detail)).toBe(false);
    expect(ProblemSchema.safeParse({ ...problem('INTERNAL_ERROR'), detail }).success).toBe(false);
  });

  it('rejects stack fields, unknown codes and bad statuses', () => {
    const base = problem('INTERNAL_ERROR');
    expect(ProblemSchema.safeParse({ ...base, stack: 'x' }).success).toBe(false);
    expect(ProblemSchema.safeParse({ ...base, code: 'whatever' }).success).toBe(false);
    expect(ProblemSchema.safeParse({ ...base, status: 200 }).success).toBe(false);
    expect(ProblemSchema.safeParse({ ...base, type: 'https://evil.example/x' }).success).toBe(
      false,
    );
  });
});

describe('EscritorioApi type', () => {
  it('derives functions from the schemas', () => {
    expectTypeOf<EscritorioApi['getApiKeyStatus']>().toEqualTypeOf<
      () => Promise<Result<{ configured: boolean }>>
    >();
    expectTypeOf<EscritorioApi['sendMessage']>().parameters.toEqualTypeOf<
      [{ sessionId: string; agentId: string | null; text: string }]
    >();
    expectTypeOf<IpcOutput<'sendMessage'>['status']>().toEqualTypeOf<
      'queued' | 'sent' | 'delivered' | 'unconfirmed' | 'failed' | 'cancelled'
    >();
    expectTypeOf<EscritorioApi['onOpenSession']>().toEqualTypeOf<
      (listener: (payload: { sessionId: string }) => void) => Unsubscribe
    >();
    expectTypeOf<EscritorioApi['createHostedSession']>()
      .parameter(0)
      .toHaveProperty('permissionMode')
      .toEqualTypeOf<'default' | 'acceptEdits' | 'plan' | 'dontAsk' | 'auto'>();
    expectTypeOf<
      Extract<Awaited<ReturnType<EscritorioApi['stopSession']>>, { ok: false }>['error']
    >().toEqualTypeOf<Problem>();
    expectTypeOf<keyof EscritorioApi>().toEqualTypeOf<(typeof IPC_METHOD_NAMES)[number]>();
  });

  it('a fixture adapter typed as EscritorioApi compiles and returns valid data', async () => {
    const api: Pick<EscritorioApi, 'getApiKeyStatus' | 'onEvents'> = {
      getApiKeyStatus: () => Promise.resolve({ ok: true, data: { configured: false } }),
      onEvents: (listener) => {
        listener({ events: [] });
        return () => undefined;
      },
    };
    const r = await api.getApiKeyStatus();
    expect(IPC_CONTRACT.getApiKeyStatus.output.parse(r.ok ? r.data : null)).toEqual({
      configured: false,
    });
    const seen: z.output<(typeof IPC_CONTRACT)['onEvents']['payload']>[] = [];
    const off = api.onEvents((p) => seen.push(p));
    off();
    expect(seen).toEqual([{ events: [] }]);
  });
});
