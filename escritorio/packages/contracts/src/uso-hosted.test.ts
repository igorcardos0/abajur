// Compatible additions of the hosted-session fixes of 2026-10-28 (USO-04, USO-05, USO-06, USO-08, USO-11): the SDK
// `prompt` event, the `session_end.error_code`, the `AUTH_REQUIRED` problem, the two new session rule scopes, the
// optional `ProjectFolderInspection.otherSettings` and the answer limit.
import { describe, expect, it } from 'vitest';

import { NormalizedEventSchema, dedupKey, type NormalizedEvent } from './events.ts';
import { createUuidV7Generator, isUuidV7 } from './ids.ts';
import {
  IPC_CONTRACT,
  PROBLEM_CATALOG,
  PendingInteractionSchema,
  ProblemSchema,
  ProjectFolderInspectionSchema,
  SessionRuleScopeSchema,
  problem,
} from './ipc.ts';
import {
  SDK_PROMPT_MAX_LENGTH,
  normalizeSdkMessage,
  normalizeSdkSessionEnd,
  normalizeSdkUserPrompt,
  type NormalizeResult,
} from './normalize.ts';

const SESSION = '314c7ee5-f671-4ff8-a384-eaeca39559e0';
const META = {
  ts: '2026-10-28T21:30:00.000Z',
  redact_version: 'test-1',
  project_dir: 'C:\\Users\\tester\\abajur',
} as const;

function only(result: NormalizeResult): NormalizedEvent {
  if (!result.ok) throw new Error(`normalize failed: ${result.code} ${result.detail ?? ''}`);
  expect(result.events).toHaveLength(1);
  const [event] = result.events;
  if (event === undefined) throw new Error('no event');
  return event;
}

describe('normalizeSdkUserPrompt (USO-04)', () => {
  it('builds a main-thread prompt from the SDK with the text under payload.prompt, like UserPromptSubmit', () => {
    const event = only(
      normalizeSdkUserPrompt(
        { session_id: SESSION, prompt: '/techlead Quero uma loja de bolos' },
        { ...META, newEventId: createUuidV7Generator() },
      ),
    );
    expect(event).toEqual({
      event_id: event.event_id,
      schema_version: 1,
      source: 'sdk',
      session_id: SESSION,
      project_dir: META.project_dir,
      kind: 'prompt',
      ts: META.ts,
      redact_version: 'test-1',
      payload: { prompt: '/techlead Quero uma loja de bolos' },
    });
    expect(isUuidV7(event.event_id)).toBe(true);
    expect(event.agent_id).toBeUndefined();
    expect(event.target).toBeUndefined();
    expect(event.hook_event_name).toBeUndefined();
    expect(NormalizedEventSchema.safeParse(event).success).toBe(true);
    // No cross-source identity (the hook prompt has none either): two prompts with the same text are two events.
    expect(dedupKey(event)).toBe(`event|${event.event_id}`);
  });

  it('keeps the text exactly (masking is the pipeline job) up to the limit', () => {
    const text = 'a'.repeat(SDK_PROMPT_MAX_LENGTH);
    expect(
      only(normalizeSdkUserPrompt({ session_id: SESSION, prompt: text }, META)).payload,
    ).toEqual({ prompt: text });
  });

  it('refuses a bad session id, a blank or too long prompt and a bad meta, without throwing', () => {
    for (const session_id of ['', 'curto', 'a b c d e f g h', 7, null]) {
      expect(
        normalizeSdkUserPrompt({ session_id: session_id as unknown as string, prompt: 'oi' }, META),
      ).toEqual({ ok: false, code: 'MISSING_SESSION_ID', detail: 'session_id' });
    }
    for (const prompt of ['', '   \n\t ', 'x'.repeat(SDK_PROMPT_MAX_LENGTH + 1), 3, undefined]) {
      expect(
        normalizeSdkUserPrompt({ session_id: SESSION, prompt: prompt as unknown as string }, META),
      ).toEqual({ ok: false, code: 'INVALID_EVENT', detail: 'prompt' });
    }
    expect(
      normalizeSdkUserPrompt({ session_id: SESSION, prompt: 'oi' }, { ...META, ts: 'ontem' }),
    ).toEqual({ ok: false, code: 'INVALID_META' });
  });
});

describe('normalizeSdkSessionEnd error_code (USO-08)', () => {
  it('carries AUTH_REQUIRED next to the reason, and nothing else', () => {
    const event = only(
      normalizeSdkSessionEnd(
        { session_id: SESSION, reason: 'ended', error_code: 'AUTH_REQUIRED' },
        META,
      ),
    );
    expect(event.payload).toEqual({ reason: 'ended', error_code: 'AUTH_REQUIRED' });
    expect(NormalizedEventSchema.safeParse(event).success).toBe(true);
  });

  it('without error_code the payload stays { reason } (v1.3 shape)', () => {
    expect(
      only(normalizeSdkSessionEnd({ session_id: SESSION, reason: 'ended' }, META)).payload,
    ).toEqual({ reason: 'ended' });
  });

  it('refuses a code that is not SCREAMING_SNAKE_CASE (no free text in the payload)', () => {
    for (const error_code of [
      'auth_required',
      'Not logged in',
      'AUTH-REQUIRED',
      '',
      '_X',
      'A'.repeat(65),
    ]) {
      expect(
        normalizeSdkSessionEnd({ session_id: SESSION, reason: 'ended', error_code }, META),
        error_code,
      ).toEqual({ ok: false, code: 'INVALID_EVENT', detail: 'error_code' });
    }
  });
});

describe('AUTH_REQUIRED problem (USO-08)', () => {
  it('is in the catalog with status 401 and builds a valid Problem with a PT-BR detail', () => {
    expect(PROBLEM_CATALOG.AUTH_REQUIRED).toEqual({
      status: 401,
      title: 'O Claude Code não está conectado',
    });
    const p = problem('AUTH_REQUIRED', {
      detail: 'Abra um terminal, rode `claude` e use /login, ou comece com a Chave da API.',
    });
    expect(ProblemSchema.safeParse(p).success).toBe(true);
    expect(p.code).toBe('AUTH_REQUIRED');
  });
});

describe('session rule scopes of USO-05', () => {
  const card = {
    requestId: '5b3c8e1a-6c0e-4f6b-9a67-0d1e2f3a4b5c',
    toolUseId: 'toolu_01AAAAAAAAAAAAAAAAAAAAAA',
    sessionId: SESSION,
    agentId: null,
    kind: 'permission',
    toolName: 'Write',
    input: { file_path: 'C:\\Users\\tester\\abajur\\ola.txt', content: 'Olá' },
    inputSha256: 'a'.repeat(64),
    createdAt: META.ts,
    expiresAt: '2026-10-28T22:00:00.000Z',
  } as const;

  it('accepts edit_folder (Write/Edit) and the exact command scope; rejects the dropped command_prefix', () => {
    expect(SessionRuleScopeSchema.safeParse('edit_folder').success).toBe(true);
    expect(SessionRuleScopeSchema.safeParse('command').success).toBe(true);
    // USO-05-CORR (security review): there are no prefix command rules anymore, so the scope is rejected.
    expect(SessionRuleScopeSchema.safeParse('command_prefix').success).toBe(false);
    const edit = {
      ...card,
      sessionRule: {
        toolName: 'Edit',
        ruleContent: '//c/Users/tester/abajur/**',
        scope: 'edit_folder',
        target: 'C:\\Users\\tester\\abajur',
      },
    };
    expect(PendingInteractionSchema.safeParse(edit).success).toBe(true);
    const command = {
      ...card,
      toolName: 'Bash',
      input: { command: 'wc relatorio.txt' },
      sessionRule: {
        toolName: 'Bash',
        ruleContent: 'wc relatorio.txt',
        scope: 'command',
        target: 'wc relatorio.txt',
      },
    };
    expect(PendingInteractionSchema.safeParse(command).success).toBe(true);
    expect(IPC_CONTRACT.onInteractionRequest.payload.safeParse(command).success).toBe(true);
  });
});

describe('ProjectFolderInspection.otherSettings (USO-06)', () => {
  const inspection = {
    displayPath: 'C:\\Users\\tester\\abajur',
    files: [
      { relativePath: '.claude/settings.json', status: 'read', bytes: 17, sha256: 'b'.repeat(64) },
    ],
    settingsSha256: 'c'.repeat(64),
    hooks: [],
    mcpServers: [],
    allowRules: [],
    envNames: [],
    defaultModes: [],
    agents: [],
    commands: [],
    skills: [],
    truncated: false,
  };

  it('is optional: an inspection without it (older main) stays valid', () => {
    expect(ProjectFolderInspectionSchema.safeParse(inspection).success).toBe(true);
  });

  it('holds file, setting name and masked value; strict and bounded', () => {
    const withData = {
      ...inspection,
      otherSettings: [{ file: '.claude/settings.json', name: 'model', value: 'haiku' }],
    };
    expect(ProjectFolderInspectionSchema.safeParse(withData).success).toBe(true);
    expect(IPC_CONTRACT.inspectProjectFolder.output.safeParse(withData).success).toBe(true);
    const extra = {
      ...inspection,
      otherSettings: [
        { file: '.claude/settings.json', name: 'model', value: 'haiku', command: 'x' },
      ],
    };
    expect(ProjectFolderInspectionSchema.safeParse(extra).success).toBe(false);
    const long = {
      ...inspection,
      otherSettings: [{ file: '.claude/settings.json', name: 'model', value: 'x'.repeat(513) }],
    };
    expect(ProjectFolderInspectionSchema.safeParse(long).success).toBe(false);
    const many = {
      ...inspection,
      otherSettings: Array.from({ length: 101 }, () => ({
        file: '.claude/settings.json',
        key: 'model',
        value: 'haiku',
      })),
    };
    expect(ProjectFolderInspectionSchema.safeParse(many).success).toBe(false);
  });
});

describe('C-18: the input of an SDK tool_use is payload.tool_input (like PreToolUse)', () => {
  it('an Agent call carries its description and briefing where the consumers read them; the block keeps id and name', () => {
    const result = normalizeSdkMessage(
      {
        type: 'assistant',
        session_id: SESSION,
        parent_tool_use_id: null,
        uuid: 'b1c3a5dd-8a45-4724-aa20-cc9ed9d05032',
        message: {
          id: 'msg_01AAAAAAAAAAAAAAAAAAAAAA',
          role: 'assistant',
          model: 'claude-haiku-5-5',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_01AGENTCALL0000000000000',
              name: 'Agent',
              input: {
                subagent_type: 'lead-qa',
                description: 'O0-QA-01',
                prompt: 'Leia o briefing.',
              },
            },
          ],
        },
      },
      META,
    );
    if (!result.ok) throw new Error(result.code);
    const start = result.events.find((e) => e.kind === 'tool_start');
    expect(start?.payload.tool_input).toEqual({
      subagent_type: 'lead-qa',
      description: 'O0-QA-01',
      prompt: 'Leia o briefing.',
    });
    expect(start?.payload.block).toEqual({
      type: 'tool_use',
      id: 'toolu_01AGENTCALL0000000000000',
      name: 'Agent',
    });
    expect(start?.target).toBe('lead-qa');
    expect(start?.tool_use_id).toBe('toolu_01AGENTCALL0000000000000');
  });
});
