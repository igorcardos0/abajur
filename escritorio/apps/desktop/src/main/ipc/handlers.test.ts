// One test (at least) per invoke method of IPC_CONTRACT: the table below is typed by `InvokeMethodName`, so a method
// without a case fails the typecheck, and the first test compares it with the contract at runtime.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { IPC_CONTRACT, problem, type InvokeMethodName } from '@escritorio/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import { nodeFs } from './node-fs.ts';
import {
  AGENT,
  HOSTED_ID,
  PROJECT,
  SESSION,
  SHA,
  asResult,
  dataOf,
  emitInteraction,
  errorCode,
  hostedInfo,
  iso,
  sessionRow,
  setup,
  type Harness,
} from './test-support.ts';
import { sessionMetricsDb } from './mappers.test-fixtures.ts';

let h: Harness | undefined;
let tmp: string | undefined;
afterEach(async () => {
  h?.reg.dispose();
  h = undefined;
  if (tmp !== undefined) await rm(tmp, { recursive: true, force: true });
  tmp = undefined;
});

async function tempProject(files: Record<string, string> = {}): Promise<string> {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'escritorio-ipc-'));
  const dir = path.join(tmp, 'projeto');
  await mkdir(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, ...rel.split('/'));
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, 'utf8');
  }
  return dir;
}

async function pickedToken(x: Harness, dir: string): Promise<string> {
  x.dialog.pick({ canceled: false, filePaths: [dir] });
  const r = dataOf(await x.call('pickProjectFolder'));
  expect(r.outcome).toBe('picked');
  return r.folderToken as string;
}

const CASES: Record<InvokeMethodName, () => Promise<void>> = {
  async listProjects() {
    h = setup();
    const d = dataOf(await h.call('listProjects', { limit: 10 }));
    expect(d.items).toHaveLength(1);
    expect(h.ingest.queries.listProjects).toHaveBeenCalledWith({ limit: 10 });
  },

  async listSessions() {
    h = setup();
    const d = dataOf(await h.call('listSessions', { status: 'active' }));
    expect(d.items).toEqual([
      expect.objectContaining({ eventCount: 12, activeAgentTypes: ['techlead', 'backend-api'] }),
    ]);
    expect(h.ingest.queries.listSessions).toHaveBeenCalledWith({ status: 'active' });
  },

  async getSession() {
    h = setup();
    expect(dataOf(await h.call('getSession', { sessionId: SESSION })).sessionId).toBe(SESSION);
  },

  async getSessionTimeline() {
    h = setup();
    const d = dataOf(
      await h.call('getSessionTimeline', { sessionId: SESSION, agentId: null, kinds: ['stop'] }),
    );
    expect(d.items).toHaveLength(1);
    expect(h.ingest.queries.getSessionTimeline).toHaveBeenCalledWith({
      sessionId: SESSION,
      agentId: null,
      kinds: ['stop'],
    });
  },

  async getReplaySnapshots() {
    h = setup();
    expect(
      (dataOf(await h.call('getReplaySnapshots', { sessionId: SESSION })).items as unknown[])[0],
    ).toMatchObject({ seq: 3 });
  },

  async getMetrics() {
    h = setup();
    h.ingest.queries.getMetrics.mockResolvedValue({ ok: true, data: sessionMetricsDb });
    const d = dataOf(await h.call('getMetrics', { scope: 'session', sessionId: SESSION }));
    expect(d).toMatchObject({
      version: 0,
      scope: 'session',
      id: SESSION,
      toolCalls: 12,
      errors: 1,
    });
  },

  async getMetricsV1() {
    h = setup();
    h.ingest.queries.getMetrics.mockResolvedValue({ ok: true, data: sessionMetricsDb });
    const d = dataOf(await h.call('getMetricsV1', { scope: 'session', sessionId: SESSION }));
    expect(d).toMatchObject({ version: 1, scope: 'session', durationMs: 1_800_000 });
    expect(errorCode(await h.call('getMetricsV1', { scope: 'session' }))).toBe('VALIDATION_FAILED');
  },

  async getSessionBoard() {
    h = setup();
    expect(dataOf(await h.call('getSessionBoard', { sessionId: SESSION })).wave).toEqual({
      current: 2,
      total: 4,
    });
  },

  async getAgentReport() {
    h = setup();
    expect(dataOf(await h.call('getAgentReport', { sessionId: SESSION, agentId: AGENT }))).toEqual({
      outcome: 'unavailable',
      reason: 'no_file',
    });
  },

  async sendMessage() {
    h = setup();
    // External session -> control channel.
    const ext = dataOf(
      await h.call('sendMessage', { sessionId: SESSION, agentId: AGENT, text: 'olá' }),
    );
    expect(ext.status).toBe('queued');
    expect(h.control.api.enqueueMessage).toHaveBeenCalledWith({
      sessionId: SESSION,
      agentId: AGENT,
      text: 'olá',
    });
    // Hosted session, main thread -> SDK.
    h.host.sessions.push(hostedInfo());
    const hosted = dataOf(
      await h.call('sendMessage', { sessionId: SESSION, agentId: null, text: 'oi' }),
    );
    expect(hosted.status).toBe('queued');
    expect(h.host.api.send).toHaveBeenCalledWith({ hostedSessionId: HOSTED_ID, text: 'oi' });
    // Hosted session, a subagent -> control channel.
    await h.call('sendMessage', { sessionId: SESSION, agentId: AGENT, text: 'sub' });
    expect(h.control.api.enqueueMessage).toHaveBeenCalledTimes(2);
  },

  async getMessageStatus() {
    h = setup();
    const id = '019a2b3c-4d5e-7f60-8a1b-0000000000ff';
    expect(errorCode(await h.call('getMessageStatus', { messageId: id }))).toBe('NOT_FOUND');
    h.control.emit({
      type: 'message_status',
      payload: { messageId: id, status: 'delivered', updatedAt: iso(h.clock.now()) },
    });
    expect(dataOf(await h.call('getMessageStatus', { messageId: id })).status).toBe('delivered');
    const other = '019a2b3c-4d5e-7f60-8a1b-0000000000fe';
    h.control.state = {
      ...h.control.state,
      messages: [
        {
          id: other,
          target: { sessionId: SESSION, agentId: null },
          status: 'failed',
          createdAt: iso(h.clock.now()),
          deliveredAt: null,
          toolUseId: null,
          failure: 'agent_ended',
          contentSha256: SHA,
        },
      ],
    };
    expect(dataOf(await h.call('getMessageStatus', { messageId: other }))).toMatchObject({
      status: 'failed',
      reason: 'agent_ended',
    });
  },

  async pauseAgent() {
    h = setup();
    const d = dataOf(await h.call('pauseAgent', { sessionId: SESSION, agentId: AGENT }));
    expect(d.status).toBe('paused');
    expect(h.pushed('onControlState')).toEqual([
      { sessionId: SESSION, agentId: AGENT, state: 'paused', pausedUntil: d.expiresAt },
    ]);
  },

  async resumeAgent() {
    h = setup();
    expect(dataOf(await h.call('resumeAgent', { sessionId: SESSION, agentId: AGENT }))).toEqual({
      status: 'running',
    });
    expect(h.pushed('onControlState')).toEqual([
      { sessionId: SESSION, agentId: AGENT, state: 'running', pausedUntil: null },
    ]);
  },

  async stopAgent() {
    h = setup();
    h.dialog.respond(1);
    expect(dataOf(await h.call('stopAgent', { sessionId: SESSION, agentId: AGENT }))).toEqual({
      outcome: 'cancelled',
    });
    expect(h.control.api.stop).not.toHaveBeenCalled();
    h.dialog.respond(0);
    expect(dataOf(await h.call('stopAgent', { sessionId: SESSION, agentId: AGENT }))).toEqual({
      outcome: 'stopped',
    });
    expect(h.control.api.stop).toHaveBeenCalledTimes(1);
    expect(h.control.api.stop).toHaveBeenCalledWith({
      sessionId: SESSION,
      agentId: AGENT,
      confirmation: 'native_dialog',
    });
    expect(h.dialog.messageBoxes[1]?.message).toMatch(/^Parar o .+ \(backend-api\)\?$/);
    expect(h.dialog.messageBoxes[1]).toMatchObject({
      type: 'warning',
      buttons: ['Parar agente', 'Cancelar'],
    });
    expect(h.dialog.messageBoxes[1]?.detail).toContain('Sessão: loja · Landing page');
  },

  async stopSession() {
    h = setup();
    // External: ONE stopSession of the control channel after the confirmation (L-20), then the live state of the
    // main thread and of every known agent.
    expect(dataOf(await h.call('stopSession', { sessionId: SESSION }))).toEqual({
      outcome: 'stopped',
    });
    expect(h.control.api.stop).not.toHaveBeenCalled();
    expect(h.control.api.stopSession).toHaveBeenCalledTimes(1);
    expect(h.control.api.stopSession).toHaveBeenCalledWith({
      sessionId: SESSION,
      confirmation: 'native_dialog',
    });
    expect(h.pushed('onControlState')).toEqual([
      { sessionId: SESSION, agentId: null, state: 'stopped', pausedUntil: null },
      { sessionId: SESSION, agentId: AGENT, state: 'stopped', pausedUntil: null },
    ]);
    expect(h.dialog.messageBoxes[0]?.message).toBe('Parar a sessão de "loja"?');
    // Hosted -> the host.
    h.host.sessions.push(hostedInfo());
    expect(dataOf(await h.call('stopSession', { sessionId: SESSION }))).toEqual({
      outcome: 'stopped',
    });
    expect(h.host.api.stop).toHaveBeenCalledWith({ hostedSessionId: HOSTED_ID });
  },

  async resumeSession() {
    h = setup();
    // R29: external -> the control channel lifts the stop of the whole session and the renderer sees it running.
    expect(dataOf(await h.call('resumeSession', { sessionId: SESSION }))).toEqual({
      outcome: 'resumed',
    });
    expect(h.control.api.resumeSession).toHaveBeenCalledWith({
      sessionId: SESSION,
      source: 'user',
    });
    expect(h.pushed('onControlState')).toEqual([
      { sessionId: SESSION, agentId: null, state: 'running', pausedUntil: null },
    ]);
    // Hosted: a hosted session has no such stop (its stop ends it).
    h.host.sessions.push(hostedInfo());
    expect(dataOf(await h.call('resumeSession', { sessionId: SESSION }))).toEqual({
      outcome: 'not_stopped',
    });
    expect(h.control.api.resumeSession).toHaveBeenCalledTimes(1);
  },
  async getControlState() {
    h = setup();
    const now = h.clock.now();
    h.control.state = {
      ...h.control.state,
      targets: [
        {
          target: { sessionId: SESSION, agentId: null },
          pausedUntil: now + 10_000,
          stoppedAt: null,
          queued: 2,
        },
        {
          target: { sessionId: SESSION, agentId: AGENT },
          pausedUntil: now + 10_000,
          stoppedAt: iso(now),
          queued: 0,
        },
        {
          target: { sessionId: SESSION, agentId: 'aold' },
          pausedUntil: now - 1,
          stoppedAt: null,
          queued: 0,
        },
        {
          target: { sessionId: 'outra-sessao-1234', agentId: null },
          pausedUntil: null,
          stoppedAt: null,
          queued: 0,
        },
      ],
    };
    expect(dataOf(await h.call('getControlState', { sessionId: SESSION }))).toEqual({
      maxPauseMs: 565_000,
      targets: [
        { agentId: null, state: 'paused', pausedUntil: iso(now + 10_000), queued: 2 },
        { agentId: AGENT, state: 'stopped', pausedUntil: null, queued: 0 },
        { agentId: 'aold', state: 'running', pausedUntil: null, queued: 0 },
      ],
      sessionStoppedAt: null,
    });
    // O2-BE-03d: a session stop shows every target of that session stopped (also after a reload).
    h.control.state = {
      ...h.control.state,
      stoppedSessions: [{ sessionId: SESSION, stoppedAt: iso(now) }],
    };
    expect(dataOf(await h.call('getControlState', { sessionId: SESSION }))).toEqual({
      maxPauseMs: 565_000,
      targets: [
        { agentId: null, state: 'stopped', pausedUntil: null, queued: 2 },
        { agentId: AGENT, state: 'stopped', pausedUntil: null, queued: 0 },
        { agentId: 'aold', state: 'stopped', pausedUntil: null, queued: 0 },
      ],
      sessionStoppedAt: iso(now),
    });
  },

  async pickProjectFolder() {
    const dir = await tempProject({
      '.mcp.json': '{"mcpServers":{}}',
      '.claude/settings.json': '{}',
    });
    h = setup({ fs: nodeFs, knownFolders: [path.dirname(dir)] });
    h.dialog.pick({ canceled: true, filePaths: [] });
    expect(dataOf(await h.call('pickProjectFolder'))).toEqual({ outcome: 'cancelled' });
    h.dialog.pick({ canceled: false, filePaths: [dir] });
    const d = dataOf(await h.call('pickProjectFolder'));
    expect(d).toMatchObject({ outcome: 'picked' });
    expect(d.warnings).toEqual([
      'desktop_or_documents_root',
      'has_project_settings',
      'has_project_mcp',
    ]);
    // Disallowed folders.
    h.dialog.pick({ canceled: false, filePaths: ['C:\\Windows\\System32'] });
    expect(errorCode(await h.call('pickProjectFolder'))).toBe('FOLDER_NOT_ALLOWED');
  },

  async inspectProjectFolder() {
    const dir = await tempProject({
      '.claude/settings.json': JSON.stringify({
        hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node canario.js' }] }] },
        permissions: { allow: ['Bash(pnpm test:*)'], defaultMode: 'acceptEdits' },
        env: { API_TOKEN: 'valor-que-nunca-sai' },
      }),
      '.mcp.json': JSON.stringify({
        mcpServers: { docs: { command: 'npx' }, web: { url: 'https://x' } },
      }),
      '.claude/agents/revisor.md': '# revisor',
      '.claude/commands/deploy.md': '# deploy',
      '.claude/skills/pdf/SKILL.md': '# pdf',
    });
    h = setup({ fs: nodeFs });
    const token = await pickedToken(h, dir);
    const d = dataOf(await h.call('inspectProjectFolder', { folderToken: token }));
    expect(d.hooks).toEqual([
      {
        file: '.claude/settings.json',
        event: 'SessionStart',
        matcher: null,
        command: 'node canario.js',
      },
      // O2-BE-03d: what each MCP server runs or where it connects (contract v1.2 has no list of its own).
      { file: '.mcp.json', event: 'mcp:docs', matcher: null, command: 'npx' },
      { file: '.mcp.json', event: 'mcp:web', matcher: null, command: 'url=https://x' },
    ]);
    expect(d.mcpServers).toEqual([
      { file: '.mcp.json', name: 'docs', type: 'stdio' },
      { file: '.mcp.json', name: 'web', type: 'http' },
    ]);
    expect(d.allowRules).toEqual([{ file: '.claude/settings.json', rule: 'Bash(pnpm test:*)' }]);
    expect(d.envNames).toEqual([{ file: '.claude/settings.json', name: 'API_TOKEN' }]);
    expect(d.defaultModes).toEqual([{ file: '.claude/settings.json', mode: 'acceptEdits' }]);
    expect([d.agents, d.commands, d.skills]).toEqual([['revisor'], ['deploy'], ['pdf']]);
    expect(d.settingsSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(d)).not.toContain('valor-que-nunca-sai');
    // The inspection does not consume the token.
    expect(asResult(await h.call('inspectProjectFolder', { folderToken: token })).ok).toBe(true);
    expect(
      errorCode(
        await h.call('inspectProjectFolder', {
          folderToken: '019a2b3c-4d5e-7f60-8a1b-0000000000bb',
        }),
      ),
    ).toBe('NOT_FOUND');
  },

  async createHostedSession() {
    const dir = await tempProject();
    h = setup({ fs: nodeFs });
    const token = await pickedToken(h, dir);
    const d = dataOf(
      await h.call('createHostedSession', {
        folderToken: token,
        access: 'claude-login',
        permissionMode: 'default',
        description: 'Uma landing page',
        loadProjectSettings: false,
      }),
    );
    expect(d).toEqual({ outcome: 'created', hostedSessionId: HOSTED_ID, sessionId: null });
    expect(h.dialog.messageBoxes).toHaveLength(0);
    expect(h.host.api.start).toHaveBeenCalledWith({
      cwd: dir,
      access: 'claude-login',
      permissionMode: 'default',
      projectSettings: { load: false },
      initialPrompt: '/techlead Uma landing page',
    });
    // Single use.
    expect(
      errorCode(
        await h.call('createHostedSession', {
          folderToken: token,
          access: 'claude-login',
          permissionMode: 'default',
          description: 'de novo',
          loadProjectSettings: false,
        }),
      ),
    ).toBe('NOT_FOUND');
  },

  async setSessionPermissionMode() {
    h = setup();
    h.host.sessions.push(hostedInfo({ permissionMode: 'default' }));
    // Lowering: no dialog.
    expect(
      dataOf(await h.call('setSessionPermissionMode', { sessionId: SESSION, mode: 'plan' })),
    ).toEqual({
      outcome: 'applied',
      mode: 'plan',
    });
    expect(h.dialog.messageBoxes).toHaveLength(0);
    // Elevation: dialog; cancel changes nothing.
    h.dialog.respond(1);
    expect(
      dataOf(await h.call('setSessionPermissionMode', { sessionId: SESSION, mode: 'auto' })),
    ).toEqual({ outcome: 'cancelled' });
    expect(h.host.api.setPermissionMode).toHaveBeenCalledTimes(1);
    h.dialog.respond(0);
    expect(
      dataOf(await h.call('setSessionPermissionMode', { sessionId: SESSION, mode: 'auto' })).mode,
    ).toBe('auto');
    expect(h.host.api.setPermissionMode).toHaveBeenLastCalledWith({
      hostedSessionId: HOSTED_ID,
      mode: 'auto',
      permissiveConfirmedByMain: true,
    });
    expect(h.dialog.messageBoxes[1]?.message).toBe('Mudar a sessão para o modo Automático?');
    expect(
      errorCode(
        await h.call('setSessionPermissionMode', { sessionId: SESSION, mode: 'bypassPermissions' }),
      ),
    ).toBe('VALIDATION_FAILED');
  },

  async getHostedSessionInfo() {
    h = setup();
    expect(errorCode(await h.call('getHostedSessionInfo', { sessionId: SESSION }))).toBe(
      'SESSION_NOT_FOUND',
    );
    h.host.sessions.push(hostedInfo({ access: 'api-key', permissionMode: 'acceptEdits' }));
    expect(dataOf(await h.call('getHostedSessionInfo', { sessionId: SESSION }))).toEqual({
      hostedSessionId: HOSTED_ID,
      access: 'api-key',
      permissionMode: 'acceptEdits',
      projectSettingsLoaded: false,
      state: 'running',
      startedAt: iso(h.host.sessions[0]?.startedAt ?? 0),
    });
  },

  async interruptSession() {
    h = setup();
    expect(errorCode(await h.call('interruptSession', { sessionId: SESSION }))).toBe(
      'SESSION_NOT_FOUND',
    );
    h.host.sessions.push(hostedInfo());
    expect(dataOf(await h.call('interruptSession', { sessionId: SESSION }))).toEqual({
      outcome: 'interrupted',
    });
    expect(h.host.api.interrupt).toHaveBeenCalledWith({ hostedSessionId: HOSTED_ID });
  },

  async listPendingInteractions() {
    h = setup();
    const i = emitInteraction(h);
    expect(dataOf(await h.call('listPendingInteractions', {})).items).toEqual([i]);
    expect(
      dataOf(await h.call('listPendingInteractions', { sessionId: 'outra-sessao-1234' })).items,
    ).toEqual([]);
  },

  async answerQuestion() {
    h = setup();
    const i = emitInteraction(h, {
      kind: 'question',
      toolName: 'AskUserQuestion',
      questions: [
        {
          question: 'A ou B?',
          header: 'Escolha',
          multiSelect: false,
          options: [{ label: 'A', description: 'a' }],
        },
      ],
    });
    const input = {
      sessionId: SESSION,
      requestId: i.requestId,
      toolUseId: i.toolUseId,
      inputSha256: i.inputSha256,
      answers: { 'A ou B?': 'A' },
    };
    expect(dataOf(await h.call('answerQuestion', input))).toEqual({ outcome: 'answered' });
    expect(h.host.api.answerQuestion).toHaveBeenCalledWith({
      hostedSessionId: HOSTED_ID,
      requestId: i.requestId,
      toolUseId: i.toolUseId,
      inputSha256: i.inputSha256,
      answers: { 'A ou B?': 'A' },
    });
    expect(errorCode(await h.call('answerQuestion', input))).toBe('REQUEST_ALREADY_ANSWERED');
  },

  async answerPermission() {
    h = setup();
    const i = emitInteraction(h);
    const base = {
      sessionId: SESSION,
      requestId: i.requestId,
      toolUseId: i.toolUseId,
      inputSha256: i.inputSha256,
    };
    expect(
      dataOf(await h.call('answerPermission', { ...base, decision: 'deny', message: 'não' })),
    ).toEqual({ outcome: 'applied' });
    const { sessionId: _s, ...binding } = base;
    expect(h.host.api.answerPermission).toHaveBeenCalledWith({
      hostedSessionId: HOSTED_ID,
      ...binding,
      decision: 'deny',
      message: 'não',
    });
    expect(h.dialog.messageBoxes).toHaveLength(0);
  },

  async getHooksStatus() {
    h = setup();
    h.hooks.status.mockResolvedValue({
      ok: true,
      data: { state: 'broken', version: '1', issues: ['executable_missing'] },
    });
    expect(dataOf(await h.call('getHooksStatus'))).toEqual({
      state: 'broken',
      version: '1',
      issues: ['executable_missing'],
    });
    expect(dataOf(await h.call('getConnectionState')).hooks).toBe('broken');
  },

  async installHooks() {
    h = setup();
    h.dialog.respond(1);
    expect(dataOf(await h.call('installHooks'))).toEqual({ outcome: 'cancelled' });
    expect(h.hooks.install).not.toHaveBeenCalled();
    expect(dataOf(await h.call('installHooks'))).toEqual({
      outcome: 'installed',
      backupCreated: true,
      backupFileName: 'settings.json.2026-10-28.bak',
    });
    expect(h.hooks.install).toHaveBeenCalledTimes(1);
    expect(h.dialog.messageBoxes[1]?.message).toBe('Instalar os hooks do Abajur no Claude Code?');
    expect(h.dialog.messageBoxes[1]?.detail).toContain('+ PreToolUse  escritorio-hook-ctl.exe ctl');
    // A backup path from the port is reduced to its name (L-05).
    h.hooks.install.mockResolvedValueOnce({
      ok: true,
      data: { backupCreated: true, backupFileName: 'C:\\Users\\x\\.claude\\s.bak' },
    });
    expect(dataOf(await h.call('installHooks')).backupFileName).toBe('s.bak');
    // On a broken installation the dialog says "Reparar".
    h.hooks.status.mockResolvedValueOnce({
      ok: true,
      data: { state: 'broken', version: null, issues: [] },
    });
    await h.call('installHooks');
    expect(h.dialog.messageBoxes.at(-1)?.buttons[0]).toBe('Reparar hooks');
  },

  async uninstallHooks() {
    h = setup();
    h.dialog.respond(1);
    expect(dataOf(await h.call('uninstallHooks'))).toEqual({ outcome: 'cancelled' });
    expect(h.hooks.uninstall).not.toHaveBeenCalled();
    expect(dataOf(await h.call('uninstallHooks'))).toEqual({
      outcome: 'uninstalled',
      backupCreated: true,
      backupFileName: null,
    });
    expect(h.dialog.messageBoxes[1]?.type).toBe('warning');
  },

  async getApiKeyStatus() {
    h = setup();
    expect(dataOf(await h.call('getApiKeyStatus'))).toEqual({ configured: false });
  },

  async setApiKey() {
    h = setup();
    h.dialog.respond(1);
    const key = 'sk-ant-api03-TESTE-0000000000000000000000';
    expect(dataOf(await h.call('setApiKey', { apiKey: key }))).toEqual({ outcome: 'cancelled' });
    expect(h.apiKey.set).not.toHaveBeenCalled();
    expect(dataOf(await h.call('setApiKey', { apiKey: key }))).toEqual({
      outcome: 'saved',
      configured: true,
    });
    expect(h.apiKey.set).toHaveBeenCalledTimes(1);
    expect(h.dialog.messageBoxes[1]?.message).toBe('Salvar a chave da API no Abajur?');
    // With a key already saved: C11.
    await h.call('setApiKey', { apiKey: key });
    expect(h.dialog.messageBoxes[2]?.message).toBe('Trocar a chave da API?');
  },

  async removeApiKey() {
    h = setup();
    h.host.sessions.push(
      hostedInfo({ access: 'api-key' }),
      hostedInfo({ hostedSessionId: 'x', access: 'api-key', state: 'ended' }),
    );
    h.dialog.respond(1);
    expect(dataOf(await h.call('removeApiKey'))).toEqual({ outcome: 'cancelled' });
    expect(h.apiKey.remove).not.toHaveBeenCalled();
    expect(dataOf(await h.call('removeApiKey'))).toEqual({
      outcome: 'removed',
      configured: false,
      sessionsUsingPreviousKey: 1,
    });
  },

  async getSoundSettings() {
    h = setup();
    // R29: the app starts silent.
    expect(dataOf(await h.call('getSoundSettings'))).toEqual({ muted: true, volume: 0.6 });
  },

  async setSoundSettings() {
    h = setup();
    const bus = { enabled: true, volume: 0.3 };
    const s = {
      muted: true,
      volume: 0.2,
      buses: { ui: bus, cena: bus, ambiente: { enabled: false, volume: 0 } },
    };
    expect(dataOf(await h.call('setSoundSettings', s))).toEqual(s);
    expect(dataOf(await h.call('getSoundSettings'))).toEqual(s);
    expect(errorCode(await h.call('setSoundSettings', { muted: true, volume: 2 }))).toBe(
      'VALIDATION_FAILED',
    );
  },

  async deleteProject() {
    h = setup();
    h.ingest.queries.listSessions.mockResolvedValue({
      ok: true,
      data: { items: [], nextCursor: null },
    });
    h.dialog.respond(1);
    expect(dataOf(await h.call('deleteProject', { projectId: PROJECT }))).toEqual({
      outcome: 'cancelled',
    });
    expect(h.ingest.queries.deleteProject).not.toHaveBeenCalled();
    expect(dataOf(await h.call('deleteProject', { projectId: PROJECT }))).toEqual({
      outcome: 'deleted',
    });
    expect(h.ingest.queries.deleteProject).toHaveBeenCalledTimes(1);
    expect(h.dialog.messageBoxes[0]?.message).toBe('Apagar o histórico do projeto "loja"?');
    expect(h.dialog.messageBoxes[0]?.detail).toContain('3 sessões e 2.048 eventos (5 MB)');
  },

  async getConnectionState() {
    h = setup();
    expect(dataOf(await h.call('getConnectionState'))).toEqual({
      ingest: 'live',
      controlServer: 'up',
      hooks: 'not_installed',
      lastEventAt: h.ingest.state.lastEventAt,
      pendingEvents: 0,
      electronSupport: 'supported',
      lastErrorCode: null,
    });
  },

  async openExternal() {
    // SR-081 fails closed: the default list has only code.claude.com, so the hosts of this case are listed explicitly.
    h = setup({ externalHostAllowlist: ['example.com', 'xn--pple-43d.com'] });
    h.dialog.respond(1);
    expect(dataOf(await h.call('openExternal', { url: 'https://аpple.com/x' }))).toEqual({
      outcome: 'cancelled',
    });
    expect(h.shell.openExternal).not.toHaveBeenCalled();
    expect(h.dialog.messageBoxes[0]?.detail).toContain('https://xn--pple-43d.com/x');
    expect(dataOf(await h.call('openExternal', { url: 'https://example.com/a?b=1' }))).toEqual({
      outcome: 'opened',
    });
    expect(h.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.com/a?b=1');
  },
};

describe('every invoke method has a test', () => {
  it('the case table covers IPC_CONTRACT', () => {
    const invokes = Object.entries(IPC_CONTRACT)
      .filter(([, s]) => s.kind === 'invoke')
      .map(([n]) => n)
      .sort();
    expect(Object.keys(CASES).sort()).toEqual(invokes);
  });

  it.each(Object.entries(CASES))('%s', async (_name, run) => {
    await run();
  });
});

describe('services unavailable', () => {
  it('control down -> HOST_UNAVAILABLE for control methods, nothing else breaks', async () => {
    h = setup({ controlAvailable: false });
    expect(errorCode(await h.call('pauseAgent', { sessionId: SESSION, agentId: null }))).toBe(
      'HOST_UNAVAILABLE',
    );
    expect(errorCode(await h.call('getControlState', { sessionId: SESSION }))).toBe(
      'HOST_UNAVAILABLE',
    );
    expect(errorCode(await h.call('stopAgent', { sessionId: SESSION, agentId: null }))).toBe(
      'HOST_UNAVAILABLE',
    );
    expect(h.dialog.messageBoxes).toHaveLength(0);
    expect(dataOf(await h.call('getConnectionState')).controlServer).toBe('down');
  });

  it('host down -> HOST_UNAVAILABLE for hosted methods', async () => {
    h = setup({ hostAvailable: false });
    expect(
      errorCode(
        await h.call('answerPermission', {
          sessionId: SESSION,
          requestId: '58e8f1b6-5b07-4fe5-ad8b-4256ca81d06b',
          toolUseId: 't',
          inputSha256: SHA,
          decision: 'allow_once',
        }),
      ),
    ).toBe('HOST_UNAVAILABLE');
  });
});

describe('sendMessage target checks', () => {
  it('refuses an ended session, an unknown agent and an unknown session; queue full maps the control problem', async () => {
    h = setup();
    h.ingest.queries.getSession.mockResolvedValueOnce({
      ok: true,
      data: sessionRow({ status: 'ended' }),
    });
    expect(
      errorCode(await h.call('sendMessage', { sessionId: SESSION, agentId: null, text: 'x' })),
    ).toBe('SESSION_NOT_ACTIVE');
    expect(
      errorCode(
        await h.call('sendMessage', { sessionId: SESSION, agentId: 'anotherone', text: 'x' }),
      ),
    ).toBe('AGENT_NOT_FOUND');
    expect(h.control.api.enqueueMessage).not.toHaveBeenCalled();
    h.control.api.enqueueMessage.mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'rate_limited',
        problem: {
          type: 'urn:escritorio:problem:queue-full',
          title: 'A fila de mensagens deste agente está cheia.',
          status: 429,
          code: 'QUEUE_FULL',
        },
      },
    });
    expect(
      errorCode(await h.call('sendMessage', { sessionId: SESSION, agentId: null, text: 'x' })),
    ).toBe('QUEUE_FULL');
  });

  it('createHostedSession: api-key without a key, permissive mode and project settings ask natively', async () => {
    const dir = await tempProject({
      '.claude/settings.json': '{"permissions":{"allow":["Bash"]}}',
    });
    h = setup({ fs: nodeFs });
    const token = await pickedToken(h, dir);
    const base = { folderToken: token, description: 'x', loadProjectSettings: false } as const;
    expect(
      errorCode(
        await h.call('createHostedSession', {
          ...base,
          access: 'api-key',
          permissionMode: 'default',
        }),
      ),
    ).toBe('API_KEY_NOT_CONFIGURED');
    h.dialog.respond(1);
    expect(
      dataOf(
        await h.call('createHostedSession', {
          ...base,
          access: 'claude-login',
          permissionMode: 'acceptEdits',
          loadProjectSettings: true,
        }),
      ),
    ).toEqual({ outcome: 'cancelled' });
    expect(h.host.api.start).not.toHaveBeenCalled();
    expect(h.dialog.messageBoxes[0]?.message).toBe(
      'Começar no modo Aceitar edições e com as configurações do projeto?',
    );
    expect(h.dialog.messageBoxes[0]?.detail).toContain('Regras que liberam ferramentas: Bash');
    // The token survives a cancel; confirming starts with the confirmed settings hash.
    const r = dataOf(
      await h.call('createHostedSession', {
        ...base,
        access: 'claude-login',
        permissionMode: 'acceptEdits',
        loadProjectSettings: true,
      }),
    );
    expect(r.outcome).toBe('created');
    const start = h.host.api.start.mock.calls[0]?.[0];
    expect(start).toMatchObject({
      permissiveConfirmedByMain: true,
      projectSettings: { load: true, confirmedByMain: true },
    });
    h.host.sessions.push(hostedInfo());
    expect(
      dataOf(await h.call('getHostedSessionInfo', { sessionId: SESSION })).projectSettingsLoaded,
    ).toBe(true);
  });

  it('createHostedSession (O2-BE-03d): C4 lists executable settings and MCP launch lines, masked', async () => {
    const fakeKey = `sk-ant-api03-${'W'.repeat(80)}AA`;
    const dir = await tempProject({
      '.claude/settings.json': JSON.stringify({ apiKeyHelper: `echo ${fakeKey}` }),
      '.mcp.json': JSON.stringify({ mcpServers: { srv: { command: 'npx', args: ['-y', 'srv'] } } }),
    });
    h = setup({ fs: nodeFs });
    const token = await pickedToken(h, dir);
    h.dialog.respond(1);
    const r = await h.call('createHostedSession', {
      folderToken: token,
      access: 'claude-login',
      permissionMode: 'default',
      description: 'x',
      loadProjectSettings: true,
    });
    expect(dataOf(r)).toEqual({ outcome: 'cancelled' });
    const detail = h.dialog.messageBoxes[0]?.detail ?? '';
    expect(detail).toContain('apiKeyHelper → echo');
    expect(detail).toContain('mcp:srv → npx -y srv');
    expect(detail).not.toContain(fakeKey);
  });

  it('createHostedSession (O2-BE-03d): an unknown settings key refuses loading the project settings', async () => {
    const dir = await tempProject({
      '.claude/settings.json': JSON.stringify({ somethingNew: { run: 'x.exe' } }),
    });
    h = setup({ fs: nodeFs });
    const token = await pickedToken(h, dir);
    const r = await h.call('createHostedSession', {
      folderToken: token,
      access: 'claude-login',
      permissionMode: 'default',
      description: 'x',
      loadProjectSettings: true,
    });
    expect(errorCode(r)).toBe('FOLDER_NOT_ALLOWED');
    expect(h.dialog.messageBoxes).toHaveLength(0);
    expect(h.host.api.start).not.toHaveBeenCalled();
  });

  it('createHostedSession: description + /techlead over 8 000 characters is refused', async () => {
    const dir = await tempProject();
    h = setup({ fs: nodeFs });
    const token = await pickedToken(h, dir);
    const r = await h.call('createHostedSession', {
      folderToken: token,
      access: 'claude-login',
      permissionMode: 'default',
      description: 'x'.repeat(7_995),
      loadProjectSettings: false,
    });
    expect(errorCode(r)).toBe('VALIDATION_FAILED');
    expect(h.host.api.start).not.toHaveBeenCalled();
  });

  it('deleteProject refuses while the project has an active session', async () => {
    h = setup();
    expect(errorCode(await h.call('deleteProject', { projectId: PROJECT }))).toBe('CONFLICT');
    expect(h.dialog.messageBoxes).toHaveLength(0);
  });

  it('openExternal honours the host allowlist when one is configured', async () => {
    h = setup({ externalHostAllowlist: ['example.com'] });
    expect(dataOf(await h.call('openExternal', { url: 'https://docs.example.com/' })).outcome).toBe(
      'opened',
    );
    expect(errorCode(await h.call('openExternal', { url: 'https://evil.test/' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(errorCode(await h.call('openExternal', { url: 'http://example.com/' }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(h.shell.openExternal).toHaveBeenCalledTimes(1);
  });

  it('stopSession external: a refused control call returns its problem and pushes nothing', async () => {
    h = setup();
    h.control.api.stopSession.mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'rate_limited',
        problem: {
          type: 'urn:escritorio:problem:rate-limited',
          title: 'Muitas ações em pouco tempo',
          status: 429,
          code: 'RATE_LIMITED',
        },
      },
    });
    expect(errorCode(await h.call('stopSession', { sessionId: SESSION }))).toBe('RATE_LIMITED');
    expect(h.control.api.stop).not.toHaveBeenCalled();
    expect(h.pushed('onControlState')).toEqual([]);
  });

  it('installHooks (O2-BE-03e.1, P-6): HOOKS_BINARIES_MISSING from the preview reaches the renderer before any dialog', async () => {
    h = setup();
    const missing = problem('HOOKS_BINARIES_MISSING', {
      detail: 'Os programas dos hooks não foram encontrados nesta instalação.',
      errors: [{ path: 'hooks', code: 'MANIFEST_MISSING', message: 'manifesto ausente' }],
    });
    h.hooks.preview.mockResolvedValueOnce({ ok: false, error: missing });
    const r = asResult(await h.call('installHooks'));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('HOOKS_BINARIES_MISSING');
    expect(r.error.status).toBe(412);
    expect(r.error.detail).toBe(missing.detail);
    expect(r.error.errors?.[0]?.code).toBe('MANIFEST_MISSING');
    expect(h.dialog.messageBoxes).toHaveLength(0);
    expect(h.hooks.install).not.toHaveBeenCalled();
  });

  it('installHooks (O2-BE-03e.1): a problem from install() is returned as it came, code and detail unchanged', async () => {
    h = setup();
    h.dialog.respond(0);
    const missing = problem('HOOKS_BINARIES_MISSING', {
      detail: 'Reinstale o Abajur.',
      errors: [{ path: 'hooks', code: 'EXECUTABLE_MISSING', message: 'executável ausente' }],
    });
    h.hooks.install.mockResolvedValueOnce({ ok: false, error: missing });
    const r = asResult(await h.call('installHooks'));
    expect(h.dialog.messageBoxes).toHaveLength(1);
    expect(h.hooks.install).toHaveBeenCalledTimes(1);
    expect(!r.ok && r.error).toMatchObject({
      code: 'HOOKS_BINARIES_MISSING',
      status: 412,
      detail: 'Reinstale o Abajur.',
    });
  });
});
