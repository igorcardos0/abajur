// Sweep of the audit trail (SR-040, IP-07, SD-10; O3-CORR-2.2 / QA-102). Iterates IPC_CONTRACT: every invoke method is
// classified (privileged with its actions, or not privileged with the reason), and every privileged method, called with
// fake dependencies, leaves a trail line with one of its actions. A method that stops recording, or a new method
// without a decision, fails here.
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  IPC_CONTRACT,
  USER_ACTIONS,
  createUuidV7Generator,
  type UserActionEvent,
} from '@escritorio/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import { createControlApi, type ControlApi } from '../control/api/control-api.ts';
import { createScriptedTransport } from '../control/api/test-transports.ts';
import type { AppActionLine } from './audit-trail.ts';
import { messageSha256 } from './handlers-control.ts';
import { nodeFs } from './node-fs.ts';
import {
  NON_PRIVILEGED_METHODS,
  PRIVILEGED_ACTIONS,
  type PrivilegedMethod,
} from './privileged-actions.ts';
import { INVOKE_METHODS, registerIpc } from './register.ts';
import {
  AGENT,
  HOSTED_ID,
  PROJECT,
  SESSION,
  SHA,
  dataOf,
  emitInteraction,
  errorCode,
  hostedInfo,
  setup,
  type Harness,
} from './test-support.ts';

const SECRET_TEXT = 'segredo sk-ant-api03-FAKE-NAO-REAL-0000 do usuário';

let h: Harness | undefined;
let tmp: string | undefined;
const apis: ControlApi[] = [];
afterEach(async () => {
  h?.reg.dispose();
  h = undefined;
  for (const api of apis.splice(0)) await api.dispose();
  if (tmp !== undefined) await rm(tmp, { recursive: true, force: true });
  tmp = undefined;
});

type Record_ = UserActionEvent | AppActionLine;
const actionsOf = (x: Harness): string[] => x.audit.all().map((r) => r.action);

describe('classification of IPC_CONTRACT', () => {
  it('every invoke method is in exactly one table', () => {
    const privileged = Object.keys(PRIVILEGED_ACTIONS);
    const other = Object.keys(NON_PRIVILEGED_METHODS);
    expect(privileged.filter((m) => other.includes(m))).toEqual([]);
    expect([...privileged, ...other].sort()).toEqual([...INVOKE_METHODS].sort());
    for (const reason of Object.values(NON_PRIVILEGED_METHODS)) {
      expect(reason.length).toBeGreaterThan(10);
    }
  });

  it('a natively confirmed method outside the trail is an explicit exception (openExternal only)', () => {
    const confirmedOutside = INVOKE_METHODS.filter(
      (m) => IPC_CONTRACT[m].nativeConfirmation !== 'never' && !(m in PRIVILEGED_ACTIONS),
    );
    expect(confirmedOutside).toEqual(['openExternal']);
  });

  it('the privileged table covers the 16 USER_ACTIONS, each once (resume: agent and, since R29, whole session)', () => {
    const actions = Object.values(PRIVILEGED_ACTIONS).flatMap((p) => [...p.actions]);
    const resumes = actions.filter((a) => a === 'resume');
    expect(resumes).toHaveLength(2);
    expect([...new Set(actions)].sort()).toEqual([...USER_ACTIONS].sort());
    expect(actions.filter((a) => a !== 'resume')).toHaveLength(USER_ACTIONS.length - 1);
  });
});

async function tempProject(): Promise<string> {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'escritorio-audit-'));
  const dir = path.join(tmp, 'projeto');
  await mkdir(dir, { recursive: true });
  return dir;
}

/** One call of each privileged method on the path the IPC layer records (fake dependencies). */
const SCENARIOS: Record<PrivilegedMethod, () => Promise<Harness>> = {
  async sendMessage() {
    const x = setup();
    x.host.sessions.push(hostedInfo());
    dataOf(await x.call('sendMessage', { sessionId: SESSION, agentId: null, text: SECRET_TEXT }));
    return x;
  },
  async pauseAgent() {
    const x = setup({ controlAvailable: false });
    expect(errorCode(await x.call('pauseAgent', { sessionId: SESSION, agentId: null }))).toBe(
      'HOST_UNAVAILABLE',
    );
    return x;
  },
  async resumeAgent() {
    const x = setup({ controlAvailable: false });
    await x.call('resumeAgent', { sessionId: SESSION, agentId: AGENT });
    return x;
  },
  async stopAgent() {
    const x = setup();
    x.dialog.respond(1);
    expect(dataOf(await x.call('stopAgent', { sessionId: SESSION, agentId: null }))).toEqual({
      outcome: 'cancelled',
    });
    return x;
  },
  async stopSession() {
    const x = setup();
    x.host.sessions.push(hostedInfo());
    dataOf(await x.call('stopSession', { sessionId: SESSION }));
    return x;
  },
  async resumeSession() {
    // The hosted path answers in the IPC layer (the external one is recorded by the control channel).
    const x = setup();
    x.host.sessions.push(hostedInfo());
    dataOf(await x.call('resumeSession', { sessionId: SESSION }));
    return x;
  },
  async createHostedSession() {
    const dir = await tempProject();
    const x = setup({ fs: nodeFs });
    x.dialog.pick({ canceled: false, filePaths: [dir] });
    const token = dataOf(await x.call('pickProjectFolder')).folderToken as string;
    dataOf(
      await x.call('createHostedSession', {
        folderToken: token,
        access: 'claude-login',
        permissionMode: 'default',
        description: SECRET_TEXT,
        loadProjectSettings: false,
      }),
    );
    return x;
  },
  async setSessionPermissionMode() {
    const x = setup();
    x.host.sessions.push(hostedInfo({ permissionMode: 'default' }));
    dataOf(await x.call('setSessionPermissionMode', { sessionId: SESSION, mode: 'acceptEdits' }));
    return x;
  },
  async answerPermission() {
    const x = setup();
    const i = emitInteraction(x);
    dataOf(
      await x.call('answerPermission', {
        sessionId: SESSION,
        requestId: i.requestId,
        toolUseId: i.toolUseId,
        inputSha256: i.inputSha256,
        decision: 'deny',
        message: SECRET_TEXT,
      }),
    );
    return x;
  },
  async answerQuestion() {
    const x = setup();
    const i = emitInteraction(x, { kind: 'question', toolName: 'AskUserQuestion' });
    dataOf(
      await x.call('answerQuestion', {
        sessionId: SESSION,
        requestId: i.requestId,
        toolUseId: i.toolUseId,
        inputSha256: i.inputSha256,
        answers: { 'Qual?': SECRET_TEXT },
      }),
    );
    return x;
  },
  async installHooks() {
    const x = setup();
    dataOf(await x.call('installHooks'));
    return x;
  },
  async uninstallHooks() {
    const x = setup();
    x.dialog.respond(1);
    dataOf(await x.call('uninstallHooks'));
    return x;
  },
  async setApiKey() {
    const x = setup();
    dataOf(await x.call('setApiKey', { apiKey: 'sk-ant-api03-CANARY-AUDIT-0000000000000000' }));
    return x;
  },
  async removeApiKey() {
    const x = setup();
    dataOf(await x.call('removeApiKey'));
    return x;
  },
  async deleteProject() {
    const x = setup();
    x.ingest.queries.listSessions.mockResolvedValue({
      ok: true,
      data: { items: [], nextCursor: null },
    });
    dataOf(await x.call('deleteProject', { projectId: PROJECT }));
    return x;
  },
};

describe('sweep: every privileged handler records (SR-040 / IP-07)', () => {
  it('the scenario table covers the privileged table', () => {
    expect(Object.keys(SCENARIOS).sort()).toEqual(Object.keys(PRIVILEGED_ACTIONS).sort());
  });

  it.each(Object.keys(PRIVILEGED_ACTIONS) as PrivilegedMethod[])('%s', async (method) => {
    h = await SCENARIOS[method]();
    const records: Record_[] = h.audit.all();
    expect(records.length, `${method} left no trail line`).toBeGreaterThanOrEqual(1);
    const allowed: readonly string[] = PRIVILEGED_ACTIONS[method].actions;
    for (const r of records) {
      expect(allowed).toContain(r.action);
      expect(['none', 'card', 'native_dialog']).toContain(r.confirmation);
      expect(r.redact_version).toBe('control-api-no-text-v1');
    }
    // Never the content: message text, description, deny message, answers, the API key.
    const json = JSON.stringify(records);
    expect(json).not.toContain('segredo');
    expect(json).not.toContain('sk-ant');
    expect(json).not.toContain('CANARY');
  });
});

describe('what each line says', () => {
  it('hosted message: by the SHA-256 of the text, outcome from the host status', async () => {
    h = await SCENARIOS.sendMessage();
    expect(h.audit.events).toEqual([
      expect.objectContaining({
        action: 'message',
        outcome: 'queued',
        confirmation: 'none',
        session_id: SESSION,
        content_sha256: messageSha256(SECRET_TEXT),
      }),
    ]);
    expect(h.audit.events[0]?.payload).toMatchObject({ hosted: true, status: 'queued' });
  });

  it('SD-10: a card decision carries the request, the tool and the hash the MAIN stored', async () => {
    h = setup();
    const i = emitInteraction(h, { inputSha256: SHA });
    // The renderer sends another hash: refused, and the line keeps the stored one.
    expect(
      errorCode(
        await h.call('answerPermission', {
          sessionId: SESSION,
          requestId: i.requestId,
          toolUseId: i.toolUseId,
          inputSha256: 'f'.repeat(64),
          decision: 'allow_once',
        }),
      ),
    ).toBe('INPUT_HASH_MISMATCH');
    dataOf(
      await h.call('answerPermission', {
        sessionId: SESSION,
        requestId: i.requestId,
        toolUseId: i.toolUseId,
        inputSha256: SHA,
        decision: 'allow_once',
      }),
    );
    expect(
      h.audit.events.map((e) => [e.action, e.outcome, e.confirmation, e.content_sha256, e.tool]),
    ).toEqual([
      ['approve_once', 'rejected', 'card', SHA, 'Bash'],
      ['approve_once', 'applied', 'card', SHA, 'Bash'],
    ]);
    for (const e of h.audit.events) {
      expect(e.tool_use_id).toBe('toolu_01');
      expect(e.payload).toMatchObject({ request_id: i.requestId, decision: 'allow_once' });
    }
    expect(h.audit.events[0]?.payload.error).toBe('INPUT_HASH_MISMATCH');
  });

  it('approve for the session: native dialog; cancelling it is `cancelled`', async () => {
    h = setup();
    const i = emitInteraction(h);
    const base = {
      sessionId: SESSION,
      requestId: i.requestId,
      toolUseId: i.toolUseId,
      inputSha256: i.inputSha256,
      decision: 'allow_session' as const,
    };
    h.dialog.respond(1);
    dataOf(await h.call('answerPermission', base));
    dataOf(await h.call('answerPermission', base));
    expect(h.audit.events.map((e) => [e.action, e.outcome, e.confirmation])).toEqual([
      ['approve_session', 'cancelled', 'native_dialog'],
      ['approve_session', 'applied', 'native_dialog'],
    ]);
  });

  it('create_session: the description only as a hash; no session id yet -> the local record', async () => {
    h = await SCENARIOS.createHostedSession();
    expect(h.audit.events).toEqual([]);
    expect(h.audit.lines).toEqual([
      expect.objectContaining({
        action: 'create_session',
        outcome: 'applied',
        confirmation: 'none',
        content_sha256: messageSha256(`/techlead ${SECRET_TEXT}`),
        payload: {
          access: 'claude-login',
          permission_mode: 'default',
          load_project_settings: false,
          hosted_session_id: HOSTED_ID,
        },
      }),
    ]);
  });

  it('create_session with the session id: the event goes to the ingestor with the project folder', async () => {
    const dir = await tempProject();
    h = setup({ fs: nodeFs });
    h.host.api.start.mockResolvedValue({
      ok: true,
      data: { hostedSessionId: HOSTED_ID, sessionId: SESSION, claudeExecutablePath: 'C:\\x' },
    });
    h.dialog.pick({ canceled: false, filePaths: [dir] });
    const token = dataOf(await h.call('pickProjectFolder')).folderToken as string;
    dataOf(
      await h.call('createHostedSession', {
        folderToken: token,
        access: 'claude-login',
        permissionMode: 'acceptEdits',
        description: 'x',
        loadProjectSettings: false,
      }),
    );
    expect(h.audit.events).toEqual([
      expect.objectContaining({
        action: 'create_session',
        confirmation: 'native_dialog',
        session_id: SESSION,
        project_dir: dir,
      }),
    ]);
  });

  it('settings actions without a session go to the local record, with the decision and no secret', async () => {
    h = setup();
    dataOf(await h.call('setApiKey', { apiKey: 'sk-ant-api03-CANARY-AUDIT-0000000000000000' }));
    dataOf(await h.call('setApiKey', { apiKey: 'sk-ant-api03-CANARY-AUDIT-1111111111111111' }));
    h.dialog.respond(1);
    dataOf(await h.call('removeApiKey'));
    dataOf(await h.call('installHooks'));
    expect(
      h.audit.lines.map((l) => [l.action, l.outcome, l.confirmation, l.payload.replacing ?? null]),
    ).toEqual([
      ['set_api_key', 'applied', 'native_dialog', false],
      ['set_api_key', 'applied', 'native_dialog', true],
      ['remove_api_key', 'cancelled', 'native_dialog', null],
      ['install_hooks', 'applied', 'native_dialog', null],
    ]);
    expect(h.audit.lines[3]?.payload).toMatchObject({
      state_before: 'not_installed',
      mode: 'install',
      backup_created: true,
    });
    expect(h.audit.events).toEqual([]);
  });

  it('delete_project: outside `events` (the deletion erases the project sessions)', async () => {
    h = await SCENARIOS.deleteProject();
    expect(h.audit.events).toEqual([]);
    expect(h.audit.lines).toEqual([
      expect.objectContaining({
        action: 'delete_project',
        outcome: 'applied',
        confirmation: 'native_dialog',
        payload: { project_id: PROJECT, sessions: 3, events: 2048 },
      }),
    ]);
  });

  it('a refused precondition is `rejected` without a dialog', async () => {
    h = setup();
    h.host.sessions.push(hostedInfo({ state: 'ended' }));
    expect(errorCode(await h.call('stopSession', { sessionId: SESSION }))).toBe(
      'SESSION_NOT_ACTIVE',
    );
    expect(h.audit.events).toEqual([
      expect.objectContaining({
        action: 'stop_session',
        outcome: 'rejected',
        confirmation: 'none',
        payload: { hosted: true, error: 'SESSION_NOT_ACTIVE' },
      }),
    ]);
  });

  it('hosted stop is stamped when requested (before the session_end it causes)', async () => {
    h = setup();
    h.host.sessions.push(hostedInfo());
    const requested = h.clock.now();
    h.host.api.stop.mockImplementation(() => {
      h?.clock.advance(5_000);
      return Promise.resolve({ ok: true, data: { outcome: 'stopped' } });
    });
    dataOf(await h.call('stopSession', { sessionId: SESSION }));
    expect(h.audit.events[0]?.ts).toBe(new Date(requested).toISOString());
  });
});

describe('external sessions: the control API records, the IPC does not duplicate', () => {
  it('a call that reaches the control API leaves no IPC line', async () => {
    h = setup();
    await h.call('sendMessage', { sessionId: SESSION, agentId: null, text: 'oi' });
    await h.call('pauseAgent', { sessionId: SESSION, agentId: null });
    await h.call('resumeAgent', { sessionId: SESSION, agentId: null });
    await h.call('stopAgent', { sessionId: SESSION, agentId: null });
    await h.call('stopSession', { sessionId: SESSION });
    expect(actionsOf(h)).toEqual([]);
    expect(h.control.api.enqueueMessage).toHaveBeenCalledTimes(1);
    expect(h.control.api.pause).toHaveBeenCalledTimes(1);
    expect(h.control.api.resume).toHaveBeenCalledTimes(1);
    expect(h.control.api.stop).toHaveBeenCalledWith(
      expect.objectContaining({ confirmation: 'native_dialog' }),
    );
    expect(h.control.api.stopSession).toHaveBeenCalledWith(
      expect.objectContaining({ confirmation: 'native_dialog' }),
    );
  });

  it('what never reaches it is recorded here (cancelled dialog, unknown session)', async () => {
    h = setup();
    h.dialog.respond(1);
    await h.call('stopSession', { sessionId: SESSION });
    h.ingest.queries.getSession.mockResolvedValue({
      ok: false,
      error: {
        type: 'urn:escritorio:problem:session-not-found',
        title: 'x',
        status: 404,
        code: 'SESSION_NOT_FOUND',
      },
    });
    await h.call('sendMessage', { sessionId: SESSION, agentId: null, text: SECRET_TEXT });
    expect(h.audit.events.map((e) => [e.action, e.outcome, e.confirmation])).toEqual([
      ['stop_session', 'cancelled', 'native_dialog'],
      ['message', 'rejected', 'none'],
    ]);
    expect(h.audit.events[1]?.content_sha256).toBe(messageSha256(SECRET_TEXT));
    expect(h.control.api.stopSession).not.toHaveBeenCalled();
    expect(h.control.api.enqueueMessage).not.toHaveBeenCalled();
  });
});

describe('SR-040: 1 message + 1 pause + 1 stop -> 3 lines without the text (real control API)', () => {
  it('composition as in runtime.ts: control user_action + IPC trail', async () => {
    const base = setup();
    base.reg.dispose();
    const clock = base.clock;
    const newId = createUuidV7Generator({ now: clock.now });
    const transport = createScriptedTransport();
    const send = transport.send.bind(transport);
    transport.send = (command) => {
      const accepted = send(command);
      const values: Record<string, unknown> = {
        enqueueMessage: { messageId: newId(), contentSha256: messageSha256(SECRET_TEXT) },
        pause: { endsAt: clock.now() + 60_000 },
        stop: { alreadyStopped: false, cancelledMessageIds: [] },
      };
      queueMicrotask(() => {
        transport.reply({ type: 'response', id: command.id, ok: true, value: values[command.cmd] });
      });
      return accepted;
    };
    const api = createControlApi({ transport, now: clock.now, newId, warn: () => undefined });
    apis.push(api);
    const trail: UserActionEvent[] = [];
    api.onEvent((e) => {
      if (e.type === 'user_action') trail.push(e.event);
    });
    transport.reply({ type: 'status', server: 'up', aclApplied: true });
    expect(api.getState().server).toBe('up');

    const reg = registerIpc({ ...base.deps, control: () => api });
    try {
      dataOf(
        await base.call('sendMessage', { sessionId: SESSION, agentId: null, text: SECRET_TEXT }),
      );
      dataOf(await base.call('pauseAgent', { sessionId: SESSION, agentId: null }));
      dataOf(await base.call('stopAgent', { sessionId: SESSION, agentId: null }));
    } finally {
      reg.dispose();
    }
    const all = [...trail, ...base.audit.events, ...base.audit.lines];
    expect(all.map((e) => [e.action, e.outcome, e.confirmation])).toEqual([
      ['message', 'queued', 'none'],
      ['pause', 'applied', 'none'],
      ['stop_agent', 'applied', 'native_dialog'],
    ]);
    expect(trail[0]?.content_sha256).toBe(messageSha256(SECRET_TEXT));
    expect(JSON.stringify(all)).not.toContain('segredo');
  });
});
