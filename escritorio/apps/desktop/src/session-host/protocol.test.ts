import { ProblemSchema } from '@escritorio/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  AckDataSchemas,
  extractCmdId,
  parseAttachMessage,
  parseCommand,
  parseHostMessage,
  parseStartInput,
  type Command,
} from './protocol.ts';
import {
  KEY_CANARY,
  SAMPLE_CMD_ID,
  validCommands,
  validHostMessages,
  validStartCommand,
  validStartInput,
} from './test-support.ts';

function errorCode(result: ReturnType<typeof parseCommand>): string | undefined {
  return result.ok ? undefined : result.error.code;
}

describe('parseCommand: valid commands', () => {
  it.each(Object.entries(validCommands()))('accepts a valid %s', (type, raw) => {
    const result = parseCommand(raw);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.type).toBe(type);
  });

  it('fills projectSettings with { load: false } when omitted', () => {
    const { projectSettings: _omit, ...raw } = validStartCommand();
    const result = parseCommand(raw);
    expect(result.ok && result.data.type === 'start' && result.data.projectSettings).toEqual({
      load: false,
    });
  });

  it('accepts a start with every optional field', () => {
    const result = parseCommand(
      validStartCommand({
        access: 'api-key',
        apiKey: KEY_CANARY,
        permissionMode: 'acceptEdits',
        permissiveConfirmedByMain: true,
        projectSettings: { load: true, confirmedByMain: true, settingsSha256: 'b'.repeat(64) },
        claudeExecutablePath: 'C:\\Tools\\claude.exe',
        model: 'haiku',
        maxTurns: 3,
        tools: ['AskUserQuestion', 'Bash'],
        persistSession: false,
        interactionTimeoutMs: 200,
        stopGraceMs: 500,
      }),
    );
    expect(result.ok).toBe(true);
  });
});

describe('parseCommand: strictness', () => {
  it.each(Object.entries(validCommands()))('rejects an extra field in %s', (_type, raw) => {
    const result = parseCommand({ ...raw, extra: 1 });
    expect(errorCode(result)).toBe('VALIDATION_FAILED');
  });

  it.each(Object.entries(validCommands()))(
    'rejects a wrong protocol version in %s',
    (_type, raw) => {
      expect(errorCode(parseCommand({ ...raw, v: 2 }))).toBe('VALIDATION_FAILED');
      expect(errorCode(parseCommand({ ...raw, v: '1' }))).toBe('VALIDATION_FAILED');
    },
  );

  it.each(Object.entries(validCommands()))(
    'rejects a missing or malformed cmdId in %s',
    (_type, raw) => {
      const { cmdId: _omit, ...withoutId } = raw;
      expect(errorCode(parseCommand(withoutId))).toBe('VALIDATION_FAILED');
      expect(errorCode(parseCommand({ ...raw, cmdId: 'not-a-uuid' }))).toBe('VALIDATION_FAILED');
    },
  );

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'start'],
    ['an array', []],
    ['a number', 7],
    ['an empty object', {}],
    ['an unknown type', { v: 1, type: 'exec', cmdId: SAMPLE_CMD_ID }],
    ['a type that is not a string', { v: 1, type: 7, cmdId: SAMPLE_CMD_ID }],
  ])('rejects %s without throwing', (_label, raw) => {
    expect(errorCode(parseCommand(raw))).toBe('VALIDATION_FAILED');
  });

  it('rejects wrong types in start', () => {
    for (const patch of [
      { cwd: 7 },
      { cwd: '' },
      { access: 'oauth' },
      { hostedSessionId: 'not-a-uuid' },
      { hostedSessionId: '5b3c8e1a-6c0e-4f6b-9a67-0d1e2f3a4b5c' },
      { initialPrompt: '' },
      { initialPrompt: '   ' },
      { initialPrompt: 42 },
      { maxTurns: 0 },
      { maxTurns: 1.5 },
      { model: 'has space' },
      { tools: ['bad name!'] },
      { persistSession: 'no' },
      { interactionTimeoutMs: 0 },
      { stopGraceMs: -1 },
      { projectSettings: { load: 'yes' } },
      { projectSettings: {} },
      { cwd: 'C:\\x'.padEnd(5000, 'x') },
    ]) {
      expect(errorCode(parseCommand(validStartCommand(patch))), JSON.stringify(patch)).toBe(
        'VALIDATION_FAILED',
      );
    }
  });

  it('limits the initial prompt to 8000 code points, not UTF-16 units', () => {
    const atLimit = '😀'.repeat(8000);
    expect(parseCommand(validStartCommand({ initialPrompt: atLimit })).ok).toBe(true);
    expect(errorCode(parseCommand(validStartCommand({ initialPrompt: `${atLimit}x` })))).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('limits the size of send text and answers', () => {
    const commands = validCommands();
    expect(errorCode(parseCommand({ ...commands.send, text: 'a'.repeat(8001) }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      errorCode(
        parseCommand({
          ...commands.answer_question,
          answers: { q: 'a'.repeat(4097) },
        }),
      ),
    ).toBe('VALIDATION_FAILED');
    expect(
      errorCode(
        parseCommand({
          ...commands.answer_question,
          answers: { a: '1', b: '2', c: '3', d: '4', e: '5' },
        }),
      ),
    ).toBe('VALIDATION_FAILED');
    expect(errorCode(parseCommand({ ...commands.answer_question, answers: {} }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(errorCode(parseCommand({ ...commands.answer_question, inputSha256: 'XYZ' }))).toBe(
      'VALIDATION_FAILED',
    );
  });
});

describe('parseCommand: permission mode (REC-10, SR-092)', () => {
  it('refuses bypassPermissions in start with PERMISSION_MODE_NOT_ALLOWED', () => {
    for (const confirmed of [undefined, true, false]) {
      const result = parseCommand(
        validStartCommand({
          permissionMode: 'bypassPermissions',
          ...(confirmed === undefined ? {} : { permissiveConfirmedByMain: confirmed }),
        }),
      );
      expect(errorCode(result)).toBe('PERMISSION_MODE_NOT_ALLOWED');
    }
  });

  it('refuses bypassPermissions in set_permission_mode with PERMISSION_MODE_NOT_ALLOWED', () => {
    const base = validCommands().set_permission_mode;
    expect(errorCode(parseCommand({ ...base, mode: 'bypassPermissions' }))).toBe(
      'PERMISSION_MODE_NOT_ALLOWED',
    );
    expect(
      errorCode(
        parseCommand({ ...base, mode: 'bypassPermissions', permissiveConfirmedByMain: true }),
      ),
    ).toBe('PERMISSION_MODE_NOT_ALLOWED');
  });

  it('refuses a mode the SDK does not know with VALIDATION_FAILED', () => {
    expect(errorCode(parseCommand(validStartCommand({ permissionMode: 'yolo' })))).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      errorCode(
        parseCommand({ ...validCommands().set_permission_mode, mode: 'BYPASSPERMISSIONS' }),
      ),
    ).toBe('VALIDATION_FAILED');
  });

  it.each(['acceptEdits', 'auto'])('refuses %s without the main confirmation', (mode) => {
    expect(errorCode(parseCommand(validStartCommand({ permissionMode: mode })))).toBe(
      'PERMISSION_MODE_NOT_ALLOWED',
    );
    expect(
      errorCode(
        parseCommand(validStartCommand({ permissionMode: mode, permissiveConfirmedByMain: false })),
      ),
    ).toBe('PERMISSION_MODE_NOT_ALLOWED');
    expect(errorCode(parseCommand({ ...validCommands().set_permission_mode, mode }))).toBe(
      'PERMISSION_MODE_NOT_ALLOWED',
    );
  });

  it.each(['acceptEdits', 'auto'])('accepts %s with the main confirmation', (mode) => {
    expect(
      parseCommand(validStartCommand({ permissionMode: mode, permissiveConfirmedByMain: true })).ok,
    ).toBe(true);
    expect(
      parseCommand({
        ...validCommands().set_permission_mode,
        mode,
        permissiveConfirmedByMain: true,
      }).ok,
    ).toBe(true);
  });

  it.each(['default', 'plan', 'dontAsk'])('accepts %s without any flag', (mode) => {
    expect(parseCommand(validStartCommand({ permissionMode: mode })).ok).toBe(true);
  });
});

describe('parseCommand: project settings (SR-090)', () => {
  it('refuses load: true without confirmedByMain', () => {
    for (const projectSettings of [
      { load: true },
      { load: true, settingsSha256: 'b'.repeat(64) },
      { load: true, confirmedByMain: false, settingsSha256: 'b'.repeat(64) },
      { load: true, confirmedByMain: 'true', settingsSha256: 'b'.repeat(64) },
    ]) {
      expect(errorCode(parseCommand(validStartCommand({ projectSettings })))).toBe(
        'VALIDATION_FAILED',
      );
    }
  });

  it('refuses load: true without a valid settings hash', () => {
    for (const settingsSha256 of [undefined, 'abc', 'Z'.repeat(64)]) {
      const projectSettings = {
        load: true,
        confirmedByMain: true,
        ...(settingsSha256 === undefined ? {} : { settingsSha256 }),
      };
      expect(errorCode(parseCommand(validStartCommand({ projectSettings })))).toBe(
        'VALIDATION_FAILED',
      );
    }
  });

  it('refuses extra fields next to load: false', () => {
    expect(
      errorCode(
        parseCommand(
          validStartCommand({ projectSettings: { load: false, confirmedByMain: true } }),
        ),
      ),
    ).toBe('VALIDATION_FAILED');
  });
});

describe('parseCommand: access and API key (ADR-010)', () => {
  it('refuses claude-login with an apiKey', () => {
    expect(
      errorCode(parseCommand(validStartCommand({ access: 'claude-login', apiKey: KEY_CANARY }))),
    ).toBe('VALIDATION_FAILED');
  });

  it('refuses api-key without an apiKey', () => {
    expect(errorCode(parseCommand(validStartCommand({ access: 'api-key' })))).toBe(
      'VALIDATION_FAILED',
    );
  });

  it.each([
    ['too short', 'sk-ant-short'],
    ['with whitespace', `${KEY_CANARY} extra`],
    ['too long', 'k'.repeat(513)],
    ['not a string', 12345],
  ])('refuses an api-key start with a key that is %s', (_label, apiKey) => {
    expect(errorCode(parseCommand(validStartCommand({ access: 'api-key', apiKey })))).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('accepts api-key with a key and claude-login without one', () => {
    expect(parseCommand(validStartCommand({ access: 'api-key', apiKey: KEY_CANARY })).ok).toBe(
      true,
    );
    expect(parseCommand(validStartCommand({ access: 'claude-login' })).ok).toBe(true);
  });
});

describe('parseCommand: answers (SR-077, SR-093)', () => {
  it('refuses allow_session without the main confirmation of the rule', () => {
    const base = validCommands().answer_permission;
    expect(errorCode(parseCommand({ ...base, decision: 'allow_session' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      errorCode(
        parseCommand({ ...base, decision: 'allow_session', sessionRuleConfirmedByMain: false }),
      ),
    ).toBe('VALIDATION_FAILED');
    expect(
      parseCommand({ ...base, decision: 'allow_session', sessionRuleConfirmedByMain: true }).ok,
    ).toBe(true);
  });

  it('refuses a free-form updatedInput or updatedPermissions from the renderer', () => {
    const base = validCommands().answer_permission;
    expect(errorCode(parseCommand({ ...base, updatedInput: { command: 'rm -rf /' } }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(errorCode(parseCommand({ ...base, updatedPermissions: [{ type: 'addRules' }] }))).toBe(
      'VALIDATION_FAILED',
    );
  });
});

describe('parseCommand: errors never echo what was received (SR-102)', () => {
  it('keeps secrets out of the problem for wrong values and for unknown keys', () => {
    const attempts = [
      validStartCommand({ cwd: 7, initialPrompt: KEY_CANARY, model: KEY_CANARY }),
      validStartCommand({ [KEY_CANARY]: KEY_CANARY }),
      validStartCommand({ access: KEY_CANARY, apiKey: KEY_CANARY }),
      validStartCommand({ permissionMode: KEY_CANARY }),
      { ...validCommands().answer_question, answers: { [KEY_CANARY]: 5 } },
      { ...validCommands().send, text: KEY_CANARY.repeat(400) },
    ];
    for (const raw of attempts) {
      const result = parseCommand(raw);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain('CANARIO');
      if (!result.ok) expect(ProblemSchema.safeParse(result.error).success).toBe(true);
    }
  });

  it('returns a RFC 9457 problem with only path and code per field', () => {
    const result = parseCommand(validStartCommand({ cwd: 7, extra: true }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.status).toBe(400);
      expect(result.error.errors?.map((e) => e.path).sort()).toEqual(['(root)', 'cwd']);
      expect(result.error.errors?.every((e) => /^[A-Z_]+$/.test(e.code))).toBe(true);
    }
  });

  it('never throws, whatever it is given (fuzz)', () => {
    fc.assert(
      fc.property(fc.anything(), (raw) => {
        const result = parseCommand(raw);
        expect(result.ok).toBe(false);
      }),
      { numRuns: 500 },
    );
    fc.assert(
      fc.property(
        fc.record({
          v: fc.anything(),
          type: fc.constantFrom('start', 'send', 'stop'),
          cmdId: fc.anything(),
        }),
        (raw) => {
          expect(() => parseCommand(raw)).not.toThrow();
        },
      ),
      { numRuns: 300 },
    );
  });

  it('survives hostile objects (throwing getters, revoked proxies)', () => {
    const getter = {
      get type(): string {
        throw new Error('boom');
      },
    };
    expect(errorCode(parseCommand(getter))).toBeDefined();
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(errorCode(parseCommand(proxy))).toBeDefined();
    expect(parseHostMessage(proxy).ok).toBe(false);
  });
});

describe('parseStartInput', () => {
  it('accepts a minimal input and defaults projectSettings', () => {
    const { projectSettings: _omit, ...raw } = validStartInput();
    const result = parseStartInput(raw);
    expect(result.ok && result.data.projectSettings).toEqual({ load: false });
  });

  it('does not accept a key, ids or protocol fields', () => {
    for (const extra of [
      { apiKey: KEY_CANARY },
      { hostedSessionId: '0190a6b0-7c1e-7a3e-8b4d-2f6a1c9d5e11' },
      { cmdId: SAMPLE_CMD_ID },
      { v: 1 },
      { type: 'start' },
    ]) {
      expect(parseStartInput(validStartInput(extra)).ok).toBe(false);
    }
  });

  it('applies the permission rules', () => {
    const bypass = parseStartInput(validStartInput({ permissionMode: 'bypassPermissions' }));
    expect(!bypass.ok && bypass.error.code).toBe('PERMISSION_MODE_NOT_ALLOWED');
    const unconfirmed = parseStartInput(validStartInput({ permissionMode: 'auto' }));
    expect(!unconfirmed.ok && unconfirmed.error.code).toBe('PERMISSION_MODE_NOT_ALLOWED');
    expect(
      parseStartInput(validStartInput({ permissionMode: 'auto', permissiveConfirmedByMain: true }))
        .ok,
    ).toBe(true);
    const unconfirmedSettings = parseStartInput(
      validStartInput({ projectSettings: { load: true, settingsSha256: 'b'.repeat(64) } }),
    );
    expect(unconfirmedSettings.ok).toBe(false);
  });
});

describe('parseHostMessage', () => {
  it.each(Object.entries(validHostMessages()))('accepts a valid %s', (type, raw) => {
    const result = parseHostMessage(raw);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (result.ok) expect(result.data.type).toBe(type);
  });

  it.each(Object.entries(validHostMessages()))('rejects an extra field in %s', (_type, raw) => {
    expect(parseHostMessage({ ...raw, extra: 1 }).ok).toBe(false);
  });

  it.each(Object.entries(validHostMessages()))('rejects a wrong version in %s', (_type, raw) => {
    expect(parseHostMessage({ ...raw, v: 2 }).ok).toBe(false);
  });

  it('rejects unknown types and non-objects without throwing', () => {
    for (const raw of [null, undefined, 'ready', [], 3, {}, { v: 1, type: 'shell' }]) {
      expect(parseHostMessage(raw).ok).toBe(false);
    }
  });

  it('checks the ok/error/data consistency of an ack', () => {
    const base = { v: 1, type: 'ack', cmdId: SAMPLE_CMD_ID };
    const error = {
      type: 'urn:escritorio:problem:internal-error',
      title: 'Erro interno',
      status: 500,
      code: 'INTERNAL_ERROR',
    };
    expect(parseHostMessage({ ...base, ok: true }).ok).toBe(true);
    expect(parseHostMessage({ ...base, ok: false, error }).ok).toBe(true);
    expect(parseHostMessage({ ...base, ok: false }).ok).toBe(false);
    expect(parseHostMessage({ ...base, ok: true, error }).ok).toBe(false);
    expect(parseHostMessage({ ...base, ok: false, error, data: {} }).ok).toBe(false);
    expect(parseHostMessage({ ...base, ok: false, error: { ...error, code: 'NOPE' } }).ok).toBe(
      false,
    );
    expect(parseHostMessage({ ...base, cmdId: 'x', ok: true }).ok).toBe(false);
  });

  it('rejects an ack error that leaks a path or a stack frame', () => {
    const base = { v: 1, type: 'ack', cmdId: SAMPLE_CMD_ID, ok: false };
    const problem = {
      type: 'urn:escritorio:problem:internal-error',
      title: 'Erro interno',
      status: 500,
      code: 'INTERNAL_ERROR',
    };
    expect(
      parseHostMessage({
        ...base,
        error: { ...problem, detail: 'falhou em C:\\Users\\igord\\x.ts' },
      }).ok,
    ).toBe(false);
    expect(
      parseHostMessage({ ...base, error: { ...problem, detail: 'Error\n    at foo (bar.js:1:1)' } })
        .ok,
    ).toBe(false);
  });

  it('accepts only allowlisted fields in a log record (SR-102)', () => {
    const base = validHostMessages().log;
    for (const field of ['input', 'prompt', 'message', 'content', 'env', 'apiKey', 'text']) {
      expect(parseHostMessage({ ...base, fields: { code: 'X', [field]: 'value' } }).ok, field).toBe(
        false,
      );
    }
    expect(parseHostMessage({ ...base, fields: { code: 'x'.repeat(201) } }).ok).toBe(false);
    expect(parseHostMessage({ ...base, event: 'Free Text With Spaces' }).ok).toBe(false);
    expect(parseHostMessage({ ...base, level: 'trace' }).ok).toBe(false);
  });

  it('rejects an invalid normalized event and an invalid interaction', () => {
    const messages = validHostMessages();
    expect(
      parseHostMessage({
        ...messages.event,
        event: { ...(messages.event.event as object), kind: 'nope' },
      }).ok,
    ).toBe(false);
    expect(
      parseHostMessage({
        ...messages.interaction,
        interaction: { ...(messages.interaction.interaction as object), inputSha256: 'short' },
      }).ok,
    ).toBe(false);
    expect(
      parseHostMessage({
        ...messages.interaction,
        interaction: { ...(messages.interaction.interaction as object), requestId: 'x' },
      }).ok,
    ).toBe(false);
  });

  it('never throws, whatever it is given (fuzz)', () => {
    fc.assert(
      fc.property(fc.anything(), (raw) => {
        expect(parseHostMessage(raw).ok).toBe(false);
      }),
      { numRuns: 500 },
    );
  });

  it('keeps received values out of the problem', () => {
    const result = parseHostMessage({
      v: 1,
      type: 'status',
      state: KEY_CANARY,
      [KEY_CANARY]: KEY_CANARY,
    });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('CANARIO');
  });
});

describe('ack payloads, attach and cmdId helpers', () => {
  it('has a payload schema for every command', () => {
    const types = Object.keys(validCommands()).sort();
    expect(Object.keys(AckDataSchemas).sort()).toEqual(types);
  });

  it('validates the ack data of each command strictly', () => {
    expect(AckDataSchemas.stop.safeParse({ outcome: 'stopping' }).success).toBe(true);
    expect(AckDataSchemas.stop.safeParse({ outcome: 'stopping', extra: 1 }).success).toBe(false);
    expect(
      AckDataSchemas.set_permission_mode.safeParse({ mode: 'bypassPermissions' }).success,
    ).toBe(false);
    expect(
      AckDataSchemas.start.safeParse({ claudeExecutablePath: 'C:\\a\\claude.exe' }).success,
    ).toBe(false);
  });

  it('parses the attach message', () => {
    expect(parseAttachMessage({ v: 1, type: 'attach' }).ok).toBe(true);
    expect(parseAttachMessage({ v: 1, type: 'attach', extra: 1 }).ok).toBe(false);
    expect(parseAttachMessage(null).ok).toBe(false);
  });

  it('the attach may carry the main-approved test SDK script (QA-211), and nothing else', () => {
    const scriptPath = 'C:/Temp/e2e/f4-roteiro.json';
    const ok = parseAttachMessage({ v: 1, type: 'attach', testSdk: { scriptPath } });
    expect(ok.ok && ok.data.testSdk?.scriptPath).toBe(scriptPath);
    for (const testSdk of [
      { scriptPath: 'roteiro.json' },
      { scriptPath: 'C:/Temp/roteiro.txt' },
      { scriptPath: '//servidor/share/roteiro.json' },
      { scriptPath: 'C:/Temp/rot' + String.fromCharCode(7) + 'eiro.json' },
      { scriptPath: 'C:/' + 'a'.repeat(1_100) + '.json' },
      { scriptPath, extra: true },
      { path: scriptPath },
      scriptPath,
    ]) {
      expect(parseAttachMessage({ v: 1, type: 'attach', testSdk }).ok).toBe(false);
    }
  });

  it('extracts a cmdId only when it is a UUID', () => {
    expect(extractCmdId({ cmdId: SAMPLE_CMD_ID })).toBe(SAMPLE_CMD_ID);
    expect(extractCmdId({ cmdId: 'x' })).toBeUndefined();
    expect(extractCmdId(null)).toBeUndefined();
    expect(extractCmdId('x')).toBeUndefined();
  });

  it('keeps Command a closed union of exactly the ten commands (pause/resume/stop of an agent: USO-09)', () => {
    const types: Command['type'][] = [
      'start',
      'send',
      'interrupt',
      'answer_question',
      'answer_permission',
      'set_permission_mode',
      'stop',
      'pause_agent',
      'resume_agent',
      'stop_agent',
    ];
    expect(Object.keys(validCommands()).sort()).toEqual([...types].sort());
  });
});
