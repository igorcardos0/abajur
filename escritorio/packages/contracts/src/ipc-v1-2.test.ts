// Contract v1.2 (O2-BE-03c.1): new methods and optional fields, and compatibility with v1.1 producers.
import { describe, expect, it } from 'vitest';
import { UserActionEventSchema } from './events.ts';
import { uuidv7 } from './ids.ts';
import {
  CONTROL_NOTICE_KINDS,
  ControlNoticeSchema,
  IPC_CONTRACT,
  IPC_CONTRACT_VERSION,
  MessageStatusPayloadSchema,
  MAX_ACTIVE_AGENT_TYPES,
  MAX_EXTERNAL_URL_LENGTH,
  MAX_INSPECTION_ITEMS,
  NOTIFICATION_SUBKINDS,
  PROBLEM_CATALOG,
  ProblemSchema,
  USER_ACTION_REDACT_VERSION,
  normalizeExternalUrl,
  problem,
} from './ipc.ts';
import { MetricsV1Schema } from './metrics-v1.ts';
import {
  agentScopeMetricsV1,
  projectMetricsV1,
  sessionMetricsV1,
  tokensV1,
} from './metrics-v1.test-fixtures.ts';

const SESSION = '2420a440-4efe-4f52-ba7b-770525fb8b92';
const TS = '2026-10-27T21:00:00.000Z';
const SHA = 'b'.repeat(64);

describe('version', () => {
  it('exports IPC_CONTRACT_VERSION 1.4 (1.2 plus compatible additions, see ipc-v1-3/ipc-v1-4.test.ts)', () => {
    expect(IPC_CONTRACT_VERSION).toBe('1.4');
  });
});

describe('compatibility: v1.1 outputs stay valid (only optional fields were added)', () => {
  const session11 = {
    sessionId: SESSION,
    projectId: uuidv7(),
    origin: 'external',
    status: 'active',
    title: null,
    startedAt: TS,
    lastEventAt: TS,
    activeAgents: 1,
    needsAttention: false,
  };

  it('SessionSummary without activeAgentTypes / eventCount', () => {
    expect(
      IPC_CONTRACT.listSessions.output.safeParse({ items: [session11], nextCursor: null }).success,
    ).toBe(true);
    expect(IPC_CONTRACT.getSession.output.safeParse(session11).success).toBe(true);
  });

  it('ConnectionState without pendingEvents / electronSupport', () => {
    const c = { ingest: 'live', controlServer: 'down', hooks: 'broken', lastEventAt: null };
    expect(IPC_CONTRACT.getConnectionState.output.safeParse(c).success).toBe(true);
    expect(IPC_CONTRACT.onConnectionState.payload.safeParse(c).success).toBe(true);
  });

  it('getSessionBoard without wave', () => {
    const board = {
      outcome: 'available',
      relativePath: 'docs/techlead/status.md',
      markdown: '# Status',
      truncated: false,
      updatedAt: TS,
    };
    expect(IPC_CONTRACT.getSessionBoard.output.safeParse(board).success).toBe(true);
  });

  it('sound settings without buses (input and output)', () => {
    const s = { muted: false, volume: 0.6 };
    expect(IPC_CONTRACT.setSoundSettings.input.safeParse(s).success).toBe(true);
    expect(IPC_CONTRACT.getSoundSettings.output.safeParse(s).success).toBe(true);
  });

  it('notification without subkind / systemSound', () => {
    const n = {
      notificationId: uuidv7(),
      kind: 'error',
      sessionId: SESSION,
      title: 't',
      body: 'b',
      createdAt: TS,
    };
    expect(IPC_CONTRACT.onNotification.payload.safeParse(n).success).toBe(true);
  });

  it('installHooks / uninstallHooks without backupFileName', () => {
    expect(
      IPC_CONTRACT.installHooks.output.safeParse({ outcome: 'installed', backupCreated: false })
        .success,
    ).toBe(true);
    expect(
      IPC_CONTRACT.uninstallHooks.output.safeParse({ outcome: 'uninstalled', backupCreated: true })
        .success,
    ).toBe(true);
  });

  it('getMetrics still returns MetricsV0', () => {
    const v0 = {
      version: 0,
      scope: 'session',
      id: SESSION,
      from: null,
      to: null,
      durationMs: null,
      tokens: null,
      toolCalls: 0,
      errors: 0,
      agents: [],
    };
    expect(IPC_CONTRACT.getMetrics.output.safeParse(v0).success).toBe(true);
    expect(IPC_CONTRACT.getMetrics.output.safeParse(sessionMetricsV1).success).toBe(false);
  });

  it('answerPermission / answerQuestion inputs are unchanged (the SDK host reuses their shapes)', () => {
    expect(Object.keys(IPC_CONTRACT.answerPermission.input.shape).sort()).toEqual(
      ['decision', 'inputSha256', 'message', 'requestId', 'sessionId', 'toolUseId'].sort(),
    );
    expect(Object.keys(IPC_CONTRACT.answerQuestion.input.shape).sort()).toEqual(
      ['annotations', 'answers', 'inputSha256', 'requestId', 'sessionId', 'toolUseId'].sort(),
    );
  });
});

describe('new optional fields', () => {
  it('SessionSummary.activeAgentTypes: at most 33', () => {
    const base = {
      sessionId: SESSION,
      projectId: uuidv7(),
      origin: 'hosted',
      status: 'idle',
      title: null,
      startedAt: TS,
      lastEventAt: TS,
      activeAgents: 0,
      needsAttention: false,
      eventCount: 3,
    };
    const types = Array.from({ length: MAX_ACTIVE_AGENT_TYPES }, (_, i) => `t${String(i)}`);
    const s = IPC_CONTRACT.getSession.output;
    expect(s.safeParse({ ...base, activeAgentTypes: types }).success).toBe(true);
    expect(s.safeParse({ ...base, activeAgentTypes: [...types, 'x'] }).success).toBe(false);
    expect(s.safeParse({ ...base, eventCount: -1 }).success).toBe(false);
    expect(s.safeParse({ ...base, eventCount: 1.5 }).success).toBe(false);
  });

  it('ConnectionState.pendingEvents and electronSupport', () => {
    const c = { ingest: 'catching_up', controlServer: 'up', hooks: 'installed', lastEventAt: TS };
    const s = IPC_CONTRACT.getConnectionState.output;
    expect(s.safeParse({ ...c, pendingEvents: 12, electronSupport: 'eol' }).success).toBe(true);
    expect(s.safeParse({ ...c, electronSupport: 'old' }).success).toBe(false);
    expect(s.safeParse({ ...c, pendingEvents: -1 }).success).toBe(false);
  });

  it('getSessionBoard.wave: { current <= total } or null', () => {
    const board = {
      outcome: 'available',
      relativePath: 'docs/techlead/status.md',
      markdown: 'Onda 2 de 4',
      truncated: false,
      updatedAt: TS,
    };
    const s = IPC_CONTRACT.getSessionBoard.output;
    expect(s.safeParse({ ...board, wave: { current: 2, total: 4 } }).success).toBe(true);
    expect(s.safeParse({ ...board, wave: null }).success).toBe(true);
    expect(s.safeParse({ ...board, wave: { current: 5, total: 4 } }).success).toBe(false);
    expect(s.safeParse({ ...board, wave: { current: 0, total: 4 } }).success).toBe(false);
    expect(s.safeParse({ ...board, wave: { current: 1, total: 2, extra: 1 } }).success).toBe(false);
    // The agent report does not get a wave.
    expect(
      IPC_CONTRACT.getAgentReport.output.safeParse({
        ...board,
        source: 'report_file',
        relativePath: 'docs/techlead/relatorios/x.md',
        wave: null,
      }).success,
    ).toBe(false);
  });

  it('SoundSettings.buses: the three buses, volume 0..1', () => {
    const bus = { enabled: true, volume: 0.5 };
    const s = IPC_CONTRACT.setSoundSettings.input;
    const ok = { muted: false, volume: 1, buses: { ui: bus, cena: bus, ambiente: bus } };
    expect(s.safeParse(ok).success).toBe(true);
    expect(s.safeParse({ ...ok, buses: { ui: bus, cena: bus } }).success).toBe(false);
    expect(
      s.safeParse({ ...ok, buses: { ui: bus, cena: bus, ambiente: { enabled: true, volume: 2 } } })
        .success,
    ).toBe(false);
    expect(
      s.safeParse({ ...ok, buses: { ui: bus, cena: bus, ambiente: bus, musica: bus } }).success,
    ).toBe(false);
  });

  it('NotificationPayload.subkind and systemSound', () => {
    const n = {
      notificationId: uuidv7(),
      kind: 'needs_you',
      sessionId: SESSION,
      title: 't',
      body: 'b',
      createdAt: TS,
    };
    const s = IPC_CONTRACT.onNotification.payload;
    for (const subkind of NOTIFICATION_SUBKINDS) {
      expect(s.safeParse({ ...n, subkind, systemSound: true }).success, subkind).toBe(true);
    }
    expect(s.safeParse({ ...n, subkind: 'other' }).success).toBe(false);
    expect(s.safeParse({ ...n, systemSound: 'yes' }).success).toBe(false);
  });

  it('backupFileName is a file name, never a path (L-05)', () => {
    const s = IPC_CONTRACT.installHooks.output;
    const base = { outcome: 'installed', backupCreated: true };
    expect(
      s.safeParse({ ...base, backupFileName: 'settings.json.2026-10-28T02-00-00.bak' }).success,
    ).toBe(true);
    expect(s.safeParse({ ...base, backupFileName: null }).success).toBe(true);
    for (const bad of [
      'C:\\Users\\x\\.claude\\settings.json.bak',
      '../settings.json.bak',
      'a/b.bak',
      'C:x.bak',
      '',
      '..',
    ]) {
      expect(s.safeParse({ ...base, backupFileName: bad }).success, bad).toBe(false);
    }
  });
});

describe('ControlNotice (pedido O2-BE-03b §2.1)', () => {
  const samples = {
    pause_auto_released: {
      kind: 'pause_auto_released',
      target: { sessionId: SESSION, agentId: 'a7ef54b8dcf846b4e' },
      at: TS,
      message: 'Pausa encerrada: liberado automaticamente.',
    },
    server_down: { kind: 'server_down', at: TS, code: 'control_entry_missing', message: 'x' },
  } as const;

  it('accepts every kind', () => {
    for (const kind of CONTROL_NOTICE_KINDS) {
      const sample =
        kind === 'pause_auto_released' || kind === 'server_down'
          ? samples[kind]
          : { kind, at: TS, message: 'texto' };
      expect(ControlNoticeSchema.safeParse(sample).success, kind).toBe(true);
      expect(IPC_CONTRACT.onControlNotice.payload.safeParse(sample).success, kind).toBe(true);
    }
    expect(ControlNoticeSchema.safeParse({ ...samples.server_down, code: null }).success).toBe(
      true,
    );
    expect(
      ControlNoticeSchema.safeParse({
        ...samples.pause_auto_released,
        target: { sessionId: SESSION, agentId: null },
      }).success,
    ).toBe(true);
  });

  it('is strict and bounded', () => {
    expect(ControlNoticeSchema.safeParse({ kind: 'unknown', at: TS, message: 'x' }).success).toBe(
      false,
    );
    expect(
      ControlNoticeSchema.safeParse({ kind: 'pipe_in_use', at: TS, message: 'x', code: 'c' })
        .success,
    ).toBe(false);
    expect(
      ControlNoticeSchema.safeParse({ kind: 'pipe_in_use', at: TS, message: 'x'.repeat(201) })
        .success,
    ).toBe(false);
    expect(
      ControlNoticeSchema.safeParse({ ...samples.server_down, code: 'has space' }).success,
    ).toBe(false);
    expect(
      ControlNoticeSchema.safeParse({ ...samples.server_down, code: 'x'.repeat(65) }).success,
    ).toBe(false);
    expect(
      ControlNoticeSchema.safeParse({ kind: 'pause_auto_released', at: TS, message: 'x' }).success,
    ).toBe(false);
    expect(
      ControlNoticeSchema.safeParse({ kind: 'pipe_in_use', at: 'ontem', message: 'x' }).success,
    ).toBe(false);
  });
});

describe('control state (L-06)', () => {
  it('getControlState output', () => {
    const s = IPC_CONTRACT.getControlState.output;
    const target = { agentId: 'a7ef54b8dcf846b4e', state: 'stopped', pausedUntil: null, queued: 0 };
    // R29: `sessionStoppedAt` is always sent (null when the session is not stopped as a whole).
    const base = { maxPauseMs: 565_000, sessionStoppedAt: null };
    expect(s.safeParse({ ...base, targets: [target] }).success).toBe(true);
    expect(s.safeParse({ ...base, targets: [{ ...target, state: 'halted' }] }).success).toBe(false);
    expect(s.safeParse({ ...base, maxPauseMs: 0, targets: [] }).success).toBe(false);
    expect(
      s.safeParse({ ...base, maxPauseMs: 1, targets: [{ ...target, queued: -1 }] }).success,
    ).toBe(false);
    expect(IPC_CONTRACT.getControlState.input.safeParse({ sessionId: SESSION }).success).toBe(true);
    expect(IPC_CONTRACT.getControlState.input.safeParse({}).success).toBe(false);
  });

  it('onControlState payload', () => {
    const s = IPC_CONTRACT.onControlState.payload;
    expect(
      s.safeParse({ sessionId: SESSION, agentId: null, state: 'paused', pausedUntil: TS }).success,
    ).toBe(true);
    expect(s.safeParse({ sessionId: SESSION, state: 'paused', pausedUntil: TS }).success).toBe(
      false,
    );
  });
});

describe('SESSION_LIMIT_REACHED and message statuses sent/cancelled (pedido O2-BE-03a §2)', () => {
  it('SESSION_LIMIT_REACHED is a 429 problem', () => {
    expect(PROBLEM_CATALOG.SESSION_LIMIT_REACHED.status).toBe(429);
    expect(ProblemSchema.safeParse(problem('SESSION_LIMIT_REACHED')).success).toBe(true);
    expect(problem('SESSION_LIMIT_REACHED').type).toBe(
      'urn:escritorio:problem:session-limit-reached',
    );
  });

  it('message_status accepts sent and cancelled, and the v1.1 failed+cancelled form stays valid', () => {
    const base = { messageId: uuidv7(), updatedAt: TS };
    for (const status of [
      'sent',
      'cancelled',
      'queued',
      'delivered',
      'unconfirmed',
      'failed',
    ] as const) {
      expect(MessageStatusPayloadSchema.safeParse({ ...base, status }).success).toBe(true);
    }
    expect(
      MessageStatusPayloadSchema.safeParse({ ...base, status: 'failed', reason: 'cancelled' })
        .success,
    ).toBe(true);
    expect(MessageStatusPayloadSchema.safeParse({ ...base, status: 'lost' }).success).toBe(false);
  });
});

describe('QUEUE_FULL and USER_ACTION_REDACT_VERSION (pedido O2-BE-03b §2.2/§2.3)', () => {
  it('QUEUE_FULL is a 429 problem with the PT-BR title', () => {
    expect(PROBLEM_CATALOG.QUEUE_FULL).toEqual({
      status: 429,
      title: 'A fila de mensagens deste agente está cheia.',
    });
    expect(ProblemSchema.safeParse(problem('QUEUE_FULL')).success).toBe(true);
    expect(problem('QUEUE_FULL').type).toBe('urn:escritorio:problem:queue-full');
  });

  it('USER_ACTION_REDACT_VERSION is the value the control API records and a valid redact_version', () => {
    expect(USER_ACTION_REDACT_VERSION).toBe('control-api-no-text-v1');
    const event = {
      event_id: uuidv7(),
      schema_version: 1,
      source: 'app',
      session_id: SESSION,
      project_dir: null,
      ts: TS,
      redact_version: USER_ACTION_REDACT_VERSION,
      payload: { message_id: uuidv7() },
      kind: 'user_action',
      action: 'message',
      outcome: 'queued',
      confirmation: 'none',
      content_sha256: SHA,
    };
    expect(UserActionEventSchema.safeParse(event).success).toBe(true);
  });
});

describe('MetricsV1 (P-1)', () => {
  it('accepts the three scopes', () => {
    for (const sample of [sessionMetricsV1, projectMetricsV1, agentScopeMetricsV1]) {
      expect(MetricsV1Schema.safeParse(sample).error, sample.scope).toBeUndefined();
      expect(IPC_CONTRACT.getMetricsV1.output.safeParse(sample).success).toBe(true);
    }
  });

  it('getMetricsV1 takes the same input as getMetrics', () => {
    expect(IPC_CONTRACT.getMetricsV1.input).toBe(IPC_CONTRACT.getMetrics.input);
  });

  it('rejects snake_case fields, other versions and tokens without total', () => {
    expect(MetricsV1Schema.safeParse({ ...sessionMetricsV1, version: 0 }).success).toBe(false);
    const { durationMs, ...rest } = sessionMetricsV1;
    expect(MetricsV1Schema.safeParse({ ...rest, duration_ms: durationMs }).success).toBe(false);
    expect(
      MetricsV1Schema.safeParse({
        ...sessionMetricsV1,
        totals: { ...sessionMetricsV1.totals, tokens: { ...tokensV1, total: undefined } },
      }).success,
    ).toBe(false);
    expect(
      MetricsV1Schema.safeParse({ ...agentScopeMetricsV1, sessionId: undefined }).success,
    ).toBe(false);
    expect(MetricsV1Schema.safeParse({ ...projectMetricsV1, scope: 'wave' }).success).toBe(false);
  });

  it('record keys are data but never prototype names, and records are bounded', () => {
    const json = JSON.stringify(sessionMetricsV1).replace(
      '"byModel":{"claude-opus-5-5"',
      '"byModel":{"constructor"',
    );
    expect(MetricsV1Schema.safeParse(JSON.parse(json)).success).toBe(false);
    const many = Object.fromEntries(
      Array.from({ length: 1001 }, (_, i) => [`m${String(i)}`, tokensV1]),
    );
    expect(MetricsV1Schema.safeParse({ ...sessionMetricsV1, byModel: many }).success).toBe(false);
    expect(
      MetricsV1Schema.safeParse({
        ...sessionMetricsV1,
        eventsByKind: { tool_start: 1, not_a_kind: 2 },
      }).success,
    ).toBe(false);
  });

  it('null stays null (unavailable), never coerced', () => {
    expect(
      MetricsV1Schema.safeParse({ ...projectMetricsV1, firstTs: null, lastTs: null }).success,
    ).toBe(true);
    expect(MetricsV1Schema.safeParse({ ...projectMetricsV1, workMs: null }).success).toBe(false);
  });
});

describe('hosted sessions (L-08, L-10, L-19)', () => {
  it('getHostedSessionInfo', () => {
    const info = {
      hostedSessionId: uuidv7(),
      access: 'api-key',
      permissionMode: 'acceptEdits',
      projectSettingsLoaded: true,
      state: 'stopping',
      startedAt: TS,
    };
    const s = IPC_CONTRACT.getHostedSessionInfo.output;
    expect(s.safeParse(info).success).toBe(true);
    expect(s.safeParse({ ...info, permissionMode: 'bypassPermissions' }).success).toBe(false);
    expect(s.safeParse({ ...info, apiKey: 'sk-ant-x' }).success).toBe(false);
    expect(s.safeParse({ ...info, cwd: 'C:\\x' }).success).toBe(false);
  });

  it('interruptSession', () => {
    expect(IPC_CONTRACT.interruptSession.input.safeParse({ sessionId: SESSION }).success).toBe(
      true,
    );
    expect(
      IPC_CONTRACT.interruptSession.input.safeParse({ sessionId: SESSION, cancelQueued: true })
        .success,
    ).toBe(false);
    expect(IPC_CONTRACT.interruptSession.output.safeParse({ outcome: 'interrupted' }).success).toBe(
      true,
    );
  });

  const inspection = {
    displayPath: 'C:\\proj',
    files: [
      { relativePath: '.claude/settings.json', status: 'read', bytes: 120, sha256: SHA },
      {
        relativePath: '.claude/settings.local.json',
        status: 'too_large',
        bytes: 2_000_000,
        sha256: null,
      },
    ],
    settingsSha256: SHA,
    hooks: [
      { file: '.claude/settings.json', event: 'SessionStart', matcher: null, command: 'node x.js' },
    ],
    mcpServers: [{ file: '.mcp.json', name: 'docs', type: 'http' }],
    allowRules: [{ file: '.claude/settings.json', rule: 'Bash(pnpm test:*)' }],
    envNames: [{ file: '.claude/settings.json', name: 'API_TOKEN' }],
    defaultModes: [{ file: '.claude/settings.json', mode: 'acceptEdits' }],
    agents: ['revisor'],
    commands: ['deploy'],
    skills: ['pdf'],
    truncated: false,
  };

  it('inspectProjectFolder: token in, names and masked commands out', () => {
    const s = IPC_CONTRACT.inspectProjectFolder.output;
    expect(s.safeParse(inspection).error).toBeUndefined();
    expect(
      IPC_CONTRACT.inspectProjectFolder.input.safeParse({ folderToken: 'C:\\proj' }).success,
    ).toBe(false);
    // env values never travel: the item is strict.
    expect(
      s.safeParse({
        ...inspection,
        envNames: [{ file: '.claude/settings.json', name: 'X', value: 'secret' }],
      }).success,
    ).toBe(false);
    expect(
      s.safeParse({
        ...inspection,
        files: [{ relativePath: '../etc/passwd', status: 'read', bytes: 1, sha256: SHA }],
      }).success,
    ).toBe(false);
    const tooMany = Array.from({ length: MAX_INSPECTION_ITEMS + 1 }, () => 'x');
    expect(s.safeParse({ ...inspection, agents: tooMany }).success).toBe(false);
    expect(
      s.safeParse({ ...inspection, hooks: [{ ...inspection.hooks[0], command: 'x'.repeat(513) }] })
        .success,
    ).toBe(false);
  });
});

describe('openExternal (L-21, SR-081)', () => {
  const allowed = [
    'https://example.com',
    'https://example.com/docs?q=1#frag',
    'https://sub.example.com:8443/a/b',
    'https://xn--80ak6aa92e.com/',
  ];
  const denied = [
    'http://example.com',
    'file:///C:/Windows/System32/calc.exe',
    'file://server/share/x',
    'ms-msdt:/id PCWDiagnostic',
    'search-ms:query=x',
    'ms-officecmd:x',
    'ms-settings:privacy',
    'javascript:alert(1)',
    'data:text/html,<script>1</script>',
    'vbscript:msgbox',
    '\\\\attacker\\share\\x',
    '//attacker/share',
    'https://user:pw@example.com',
    'https://user@example.com',
    'https://:pw@example.com',
    'https:\\\\example.com',
    ' https://example.com',
    'https://example.com ',
    'https://exa mple.com',
    'https://example.com/\npath',
    'https://example.com/\tx',
    'https://example.com/\u0000',
    'https://example.com/\u007f',
    'https:',
    'https://',
    'example.com',
    'ftp://example.com',
    'chrome://settings',
    'app://escritorio/index.html',
    'about:blank',
    'blob:https://example.com/uuid',
    `https://example.com/${'a'.repeat(MAX_EXTERNAL_URL_LENGTH)}`,
    '',
  ];

  it('accepts only https without credentials', () => {
    for (const url of allowed) {
      expect(normalizeExternalUrl(url), url).not.toBeNull();
      expect(IPC_CONTRACT.openExternal.input.safeParse({ url }).success, url).toBe(true);
    }
  });

  it.each(denied)('denies %j', (url) => {
    expect(normalizeExternalUrl(url)).toBeNull();
    expect(IPC_CONTRACT.openExternal.input.safeParse({ url }).success).toBe(false);
  });

  it('normalizes the host to punycode (what the confirmation shows)', () => {
    expect(normalizeExternalUrl('https://аpple.com/')).toBe('https://xn--pple-43d.com/');
    expect(normalizeExternalUrl('https://EXAMPLE.com')).toBe('https://example.com/');
  });

  it('asks natively and may be cancelled', () => {
    expect(IPC_CONTRACT.openExternal.nativeConfirmation).toBe('always');
    expect(IPC_CONTRACT.openExternal.output.safeParse({ outcome: 'cancelled' }).success).toBe(true);
    expect(
      IPC_CONTRACT.openExternal.output.safeParse({ outcome: 'opened', url: 'x' }).success,
    ).toBe(false);
  });
});

describe('HOOKS_BINARIES_MISSING (O2-BE-03e.1, P-6)', () => {
  it('is a 412 problem with the PT-BR title, valid against ProblemSchema with a safe detail', () => {
    expect(PROBLEM_CATALOG.HOOKS_BINARIES_MISSING).toEqual({
      status: 412,
      title: 'Programas dos hooks não encontrados',
    });
    const p = problem('HOOKS_BINARIES_MISSING', {
      detail: 'Rode pnpm --filter @escritorio/hooks build:native e tente de novo.',
      errors: [{ path: 'hooks', code: 'MANIFEST_MISSING', message: 'manifest.json ausente' }],
    });
    expect(p.status).toBe(412);
    expect(p.type).toBe('urn:escritorio:problem:hooks-binaries-missing');
    expect(ProblemSchema.safeParse(p).success).toBe(true);
    // An absolute path in the detail is still rejected (SR-021/SR-102).
    expect(ProblemSchema.safeParse({ ...p, detail: 'Pasta C:/repo/target/release' }).success).toBe(
      false,
    );
  });
});
