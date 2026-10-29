// The main side of the hosted-session fixes of 2026-10-28: USO-09 (pause / resume / stop of a hosted agent go to the
// host, never to the hooks; the expired pause comes back as the usual notice), C-17 (the mode of an ended hosted
// session after a restart, from its own events), USO-11 (20 answers in 10 s per session) and USO-06 (the native C4
// dialog lists the data settings apart from the hooks).
import { afterEach, describe, expect, it } from 'vitest';

import { PAUSE_AUTO_RELEASED_TEXT } from './register.ts';
import { c1AllowSession, c2c4Start } from './texts.ts';
import {
  dataOf,
  emitInteraction,
  errorCode,
  event,
  HOSTED_ID,
  hostedInfo,
  iso,
  SESSION,
  setup,
  START_MS,
  type Harness,
} from './test-support.ts';
import { NOTICE_MESSAGES } from '../control/api/control-api.ts';

const SUB = 'a1b2c3d4e5f60718';

let h: Harness | undefined;
afterEach(() => {
  h?.reg.dispose();
  h = undefined;
});

describe('USO-09: pause / resume / stop of a HOSTED agent go to its host', () => {
  it('pauseAgent: the host holds the agent; the control channel of the hooks is not used', async () => {
    h = setup();
    h.host.sessions.push(hostedInfo());
    const r = dataOf(await h.call('pauseAgent', { sessionId: SESSION, agentId: SUB }));
    expect(r).toEqual({
      status: 'paused',
      maxPauseMs: 565_000,
      expiresAt: new Date(START_MS + 565_000).toISOString(),
    });
    expect(h.host.api.pauseAgent).toHaveBeenCalledWith({
      hostedSessionId: HOSTED_ID,
      agentId: SUB,
    });
    expect(h.control.api.pause).not.toHaveBeenCalled();
    expect(h.pushed('onControlState')).toEqual([
      {
        sessionId: SESSION,
        agentId: SUB,
        state: 'paused',
        pausedUntil: new Date(START_MS + 565_000).toISOString(),
      },
    ]);
    // The trail records it (the host path is not delegated to the control API).
    const line = h.audit.events.find((e) => e.action === 'pause');
    expect(line).toMatchObject({ outcome: 'applied', agent_id: SUB, payload: { hosted: true } });
  });

  it('resumeAgent: the host lets it go; state running', async () => {
    h = setup();
    h.host.sessions.push(hostedInfo());
    expect(dataOf(await h.call('resumeAgent', { sessionId: SESSION, agentId: null }))).toEqual({
      status: 'running',
    });
    expect(h.host.api.resumeAgent).toHaveBeenCalledWith({
      hostedSessionId: HOSTED_ID,
      agentId: null,
    });
    expect(h.control.api.resume).not.toHaveBeenCalled();
    expect(h.pushed('onControlState')).toEqual([
      { sessionId: SESSION, agentId: null, state: 'running', pausedUntil: null },
    ]);
  });

  it('stopAgent: the native C7 (hosted text) first, then the host; Cancelar does nothing', async () => {
    h = setup();
    h.host.sessions.push(hostedInfo());
    h.dialog.respond(1);
    expect(dataOf(await h.call('stopAgent', { sessionId: SESSION, agentId: SUB }))).toEqual({
      outcome: 'cancelled',
    });
    expect(h.host.api.stopAgent).not.toHaveBeenCalled();
    expect(h.dialog.messageBoxes[0]?.detail).toContain('Ele é interrompido agora');
    expect(dataOf(await h.call('stopAgent', { sessionId: SESSION, agentId: SUB }))).toEqual({
      outcome: 'stopped',
    });
    expect(h.host.api.stopAgent).toHaveBeenCalledWith({ hostedSessionId: HOSTED_ID, agentId: SUB });
    expect(h.control.api.stop).not.toHaveBeenCalled();
    expect(h.pushed('onControlState')).toEqual([
      { sessionId: SESSION, agentId: SUB, state: 'stopped', pausedUntil: null },
    ]);
  });

  it('a hosted session that is not running, or no host: refused without touching the hooks', async () => {
    h = setup();
    h.host.sessions.push(hostedInfo({ state: 'ended' }));
    expect(errorCode(await h.call('pauseAgent', { sessionId: SESSION, agentId: null }))).toBe(
      'SESSION_NOT_ACTIVE',
    );
    expect(errorCode(await h.call('stopAgent', { sessionId: SESSION, agentId: null }))).toBe(
      'SESSION_NOT_ACTIVE',
    );
    expect(h.control.api.pause).not.toHaveBeenCalled();
    expect(h.host.api.pauseAgent).not.toHaveBeenCalled();
    // Without a host no session is known as hosted: the control channel answers, as for an external one.
    h.reg.dispose();
    h = setup({ hostAvailable: false });
    expect(dataOf(await h.call('resumeAgent', { sessionId: SESSION, agentId: null }))).toEqual({
      status: 'running',
    });
    expect(h.control.api.resume).toHaveBeenCalledTimes(1);
  });

  it('an external session keeps going to the control channel', async () => {
    h = setup();
    await h.call('pauseAgent', { sessionId: SESSION, agentId: null });
    expect(h.control.api.pause).toHaveBeenCalledTimes(1);
    expect(h.host.api.pauseAgent).not.toHaveBeenCalled();
  });

  it('control_released of the host: the same notice and state as an expired pause of the hooks', () => {
    h = setup();
    h.host.sessions.push(hostedInfo());
    h.host.emit({
      hostedSessionId: HOSTED_ID,
      message: {
        v: 1,
        type: 'control_released',
        agentId: SUB,
        reason: 'pause_expired',
        at: iso(START_MS + 565_000),
      },
    });
    expect(PAUSE_AUTO_RELEASED_TEXT).toBe(NOTICE_MESSAGES.pause_auto_released);
    expect(h.pushed('onControlNotice')).toEqual([
      {
        kind: 'pause_auto_released',
        target: { sessionId: SESSION, agentId: SUB },
        at: iso(START_MS + 565_000),
        message: PAUSE_AUTO_RELEASED_TEXT,
      },
    ]);
    expect(h.pushed('onControlState')).toEqual([
      { sessionId: SESSION, agentId: SUB, state: 'running', pausedUntil: null },
    ]);
  });
});

describe('C-17: getHostedSessionInfo of an ENDED hosted session after a restart', () => {
  const start = (over: Record<string, unknown> = {}) =>
    event({
      event_id: '019a2b3c-4d5e-7f60-8a1b-0000000000b1',
      source: 'sdk',
      kind: 'session_start',
      ts: iso(START_MS),
      payload: {
        type: 'system',
        subtype: 'init',
        permissionMode: 'acceptEdits',
        host_session: {
          hosted_session_id: HOSTED_ID,
          access: 'api-key',
          permission_mode: 'acceptEdits',
          project_settings_loaded: true,
        },
      },
      ...over,
    });
  const modeChange = (to: string, outcome = 'applied') =>
    event({
      event_id: '019a2b3c-4d5e-7f60-8a1b-0000000000c1',
      source: 'app',
      kind: 'user_action',
      action: 'set_permission_mode',
      outcome,
      confirmation: 'native_dialog',
      payload: { to, from: 'acceptEdits' },
    });

  it('reads the mode at the start and the last change applied; state ended', async () => {
    h = setup();
    h.ingest.queries.getSessionTimeline.mockImplementation((input) =>
      Promise.resolve({
        ok: true as const,
        data: {
          items:
            input.kinds?.[0] === 'session_start'
              ? [event({ kind: 'session_start', source: 'hook' }), start()]
              : [modeChange('plan'), modeChange('auto', 'cancelled')],
          nextCursor: null,
        },
      }),
    );
    expect(dataOf(await h.call('getHostedSessionInfo', { sessionId: SESSION }))).toEqual({
      hostedSessionId: HOSTED_ID,
      access: 'api-key',
      permissionMode: 'plan',
      projectSettingsLoaded: true,
      state: 'ended',
      startedAt: iso(START_MS),
    });
  });

  it('without the host_session of the host (an older session, an external one): SESSION_NOT_FOUND, never a guess', async () => {
    h = setup();
    h.ingest.queries.getSessionTimeline.mockResolvedValue({
      ok: true,
      data: { items: [start({ payload: { permissionMode: 'default' } })], nextCursor: null },
    });
    expect(errorCode(await h.call('getHostedSessionInfo', { sessionId: SESSION }))).toBe(
      'SESSION_NOT_FOUND',
    );
    h.ingest.queries.getSessionTimeline.mockResolvedValue({
      ok: true,
      data: {
        items: [
          start({
            payload: {
              host_session: {
                hosted_session_id: 'nao-e-uuid',
                access: 'api-key',
                permission_mode: 'bypassPermissions',
                project_settings_loaded: false,
              },
            },
          }),
        ],
        nextCursor: null,
      },
    });
    expect(errorCode(await h.call('getHostedSessionInfo', { sessionId: SESSION }))).toBe(
      'SESSION_NOT_FOUND',
    );
  });

  it('a running session still comes from the host', async () => {
    h = setup();
    h.host.sessions.push(hostedInfo({ permissionMode: 'dontAsk' }));
    expect(
      dataOf(await h.call('getHostedSessionInfo', { sessionId: SESSION })).permissionMode,
    ).toBe('dontAsk');
    expect(h.ingest.queries.getSessionTimeline).not.toHaveBeenCalled();
  });
});

describe('USO-11: 20 answers to cards every 10 s per session', () => {
  it('a person approving cards in a row is not stopped at the 6th; the 21st in 10 s is', async () => {
    h = setup();
    const answer = {
      sessionId: SESSION,
      requestId: '58e8f1b6-5b07-4fe5-ad8b-4256ca81d06b',
      toolUseId: 'toolu_01',
      inputSha256: 'a'.repeat(64),
      decision: 'allow_once',
    };
    for (let i = 0; i < 20; i += 1) {
      // Each answer fails for another reason (the request is unknown here): never RATE_LIMITED.
      expect(errorCode(await h.call('answerPermission', answer)), String(i)).not.toBe(
        'RATE_LIMITED',
      );
    }
    expect(errorCode(await h.call('answerPermission', answer))).toBe('RATE_LIMITED');
    // Questions share the same window.
    expect(
      errorCode(
        await h.call('answerQuestion', {
          sessionId: SESSION,
          requestId: '58e8f1b6-5b07-4fe5-ad8b-4256ca81d06b',
          toolUseId: 'toolu_01',
          inputSha256: 'a'.repeat(64),
          answers: { x: 'y' },
        }),
      ),
    ).toBe('RATE_LIMITED');
    // Another session has its own window; after 10 s the window is free again.
    expect(
      errorCode(await h.call('answerPermission', { ...answer, sessionId: 'outra-sessao-1234' })),
    ).not.toBe('RATE_LIMITED');
    h.clock.advance(10_000);
    expect(errorCode(await h.call('answerPermission', answer))).not.toBe('RATE_LIMITED');
  });
});

describe('USO-06: the native C4 dialog lists the data settings apart', () => {
  it('"model → haiku" is under "Outras configurações", the hooks line says "nenhum"', () => {
    const text = c2c4Start({
      mode: 'default',
      permissive: false,
      loadSettings: true,
      project: 'teste',
      folder: 'C:\\Users\\tester\\abajur-qa-teste',
      rootWarning: false,
      preflight: {
        hooks: [],
        otherSettings: ['model → haiku'],
        mcpServers: [],
        allowRules: [],
        envNames: [],
        defaultModes: [],
        extensions: [],
      },
    });
    expect(text.detail).toContain('• Hooks (rodam comandos): nenhum');
    expect(text.detail).toContain('• Outras configurações: model → haiku');
  });
});

describe('USO-05: the native C1 says what the rules cover', () => {
  it('edit_folder names the folder and the sensitive caveat; a command rule shows only the exact command', async () => {
    h = setup();
    h.host.sessions.push(hostedInfo());
    const card = emitInteraction(h, {
      toolName: 'Write',
      input: { file_path: 'C:\\Users\\tester\\loja\\ola.txt', content: 'x' },
      sessionRule: {
        toolName: 'Edit',
        ruleContent: '//c/Users/tester/loja/**',
        scope: 'edit_folder',
        target: 'C:\\Users\\tester\\loja',
      },
    });
    const r = await h.call('answerPermission', {
      sessionId: SESSION,
      requestId: card.requestId,
      toolUseId: card.toolUseId,
      inputSha256: card.inputSha256,
      decision: 'allow_session',
    });
    expect(dataOf(r)).toEqual({ outcome: 'applied' });
    const detail = h.dialog.messageBoxes.at(-1)?.detail ?? '';
    expect(detail).toContain('Regra: Edit(//c/Users/tester/loja/**)');
    expect(detail).toContain(
      'Vale para criar e editar arquivos em C:\\Users\\tester\\loja e nas subpastas.',
    );
    expect(detail).toContain('continuam pedindo');
    // USO-05-CORR: a command rule is always the exact command (no prefix rules anymore), so the C1 shows it verbatim in
    // the "Regra" line and adds no coverage line.
    const command = c1AllowSession({
      tool: 'Bash',
      rule: 'Bash(wc ola.txt)',
      project: 'loja',
      scope: 'command',
      target: 'wc ola.txt',
    }).detail;
    expect(command).toContain('Regra: Bash(wc ola.txt)');
    expect(command).not.toContain('Vale para');
    // A v1.4 rule (no scope) also keeps no coverage line.
    expect(
      c1AllowSession({ tool: 'Read', rule: 'Read(//c/x)', project: 'loja' }).detail,
    ).not.toContain('Vale para');
  });
});
