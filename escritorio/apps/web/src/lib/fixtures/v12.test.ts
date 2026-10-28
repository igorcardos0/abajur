// Methods of the IPC contract v1.2 in the fixture adapter (handlers-v12.ts). Outputs are validated by the adapter itself
// (`validateOutput`), so a successful call already matches the contract schema.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { registerNativeConfirmHandler } from '@/lib/ipc/native-confirm';

import { createManualClock } from './clock';
import { createFixtureApi } from './create-api';
import { createDiskFixtureSource } from './testing';
import type { FixtureApi } from './types';

const UNKNOWN_ID = '018f0000-0000-7000-8000-000000000000';

const apis: FixtureApi[] = [];
let confirmAnswer = true;
let confirmed: string[] = [];
let unregister: (() => void) | null = null;

beforeEach(() => {
  confirmAnswer = true;
  confirmed = [];
  unregister = registerNativeConfirmHandler((request) => {
    confirmed.push(request.method);
    return Promise.resolve(confirmAnswer);
  });
});
afterEach(() => {
  unregister?.();
  for (const api of apis.splice(0)) api.fixture.dispose();
});

function make() {
  const api = createFixtureApi({
    source: createDiskFixtureSource(),
    clock: createManualClock(),
    speed: 'instant',
    hostedStepDelayMs: 1000,
  });
  apis.push(api);
  return api;
}

async function ok<T>(
  promise: Promise<{ ok: true; data: T } | { ok: false; error: { code: string } }>,
): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(`unexpected problem ${result.error.code}`);
  return result.data;
}

async function hosted(api: FixtureApi) {
  const picked = await ok(api.pickProjectFolder());
  if (picked.outcome !== 'picked') throw new Error('expected a folder');
  const created = await ok(
    api.createHostedSession({
      folderToken: picked.folderToken,
      access: 'claude-login',
      permissionMode: 'default',
      description: 'Quero uma loja',
      loadProjectSettings: false,
    }),
  );
  if (created.outcome !== 'created') throw new Error('expected a session');
  return created.hostedSessionId;
}

describe('getSession', () => {
  it('returns the summary of one session and SESSION_NOT_FOUND for an unknown id', async () => {
    const api = make();
    const sessionId = await hosted(api);
    const summary = await ok(api.getSession({ sessionId }));
    expect(summary.sessionId).toBe(sessionId);
    const missing = await api.getSession({ sessionId: UNKNOWN_ID });
    expect(missing).toMatchObject({ ok: false, error: { code: 'SESSION_NOT_FOUND' } });
  });
});

describe('getMetricsV1', () => {
  it('says the v1 aggregates only exist in the main process', async () => {
    const api = make();
    const sessionId = await hosted(api);
    const result = await api.getMetricsV1({ scope: 'session', sessionId });
    expect(result).toMatchObject({ ok: false, error: { code: 'HOST_UNAVAILABLE' } });
  });
});

describe('inspectProjectFolder', () => {
  it('describes a folder with project settings, with the hash the creation is bound to', async () => {
    const api = make();
    await ok(api.pickProjectFolder()); // loja
    const picked = await ok(api.pickProjectFolder()); // blog, with settings
    if (picked.outcome !== 'picked') throw new Error('expected a folder');
    const inspection = await ok(api.inspectProjectFolder({ folderToken: picked.folderToken }));
    expect(inspection.settingsSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(inspection.hooks.map((h) => h.event)).toEqual(['SessionStart']);
    expect(inspection.mcpServers.map((m) => m.name)).toEqual(['docs']);
    // The token is not consumed: the session can still be created from it.
    const created = await ok(
      api.createHostedSession({
        folderToken: picked.folderToken,
        access: 'claude-login',
        permissionMode: 'default',
        description: 'Blog',
        loadProjectSettings: true,
      }),
    );
    expect(created.outcome).toBe('created');
  });

  it('describes a plain folder as empty and refuses an unknown token', async () => {
    const api = make();
    const picked = await ok(api.pickProjectFolder());
    if (picked.outcome !== 'picked') throw new Error('expected a folder');
    const inspection = await ok(api.inspectProjectFolder({ folderToken: picked.folderToken }));
    expect(inspection).toMatchObject({ files: [], settingsSha256: null, hooks: [] });
    const unknown = await api.inspectProjectFolder({ folderToken: UNKNOWN_ID });
    expect(unknown).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});

describe('getHostedSessionInfo and interruptSession', () => {
  it('shows the mode and access of a hosted session and interrupts it', async () => {
    const api = make();
    const sessionId = await hosted(api);
    const info = await ok(api.getHostedSessionInfo({ sessionId }));
    expect(info).toMatchObject({
      access: 'claude-login',
      permissionMode: 'default',
      projectSettingsLoaded: false,
      state: 'running',
    });
    expect(await ok(api.interruptSession({ sessionId }))).toEqual({ outcome: 'interrupted' });
  });

  it('refuses sessions that are not hosted', async () => {
    const api = make();
    const sessions = await ok(api.listSessions({}));
    const external = sessions.items.find((s) => s.origin === 'external');
    if (external === undefined) throw new Error('expected an external fixture session');
    expect(await api.getHostedSessionInfo({ sessionId: external.sessionId })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await api.interruptSession({ sessionId: external.sessionId })).toMatchObject({
      ok: false,
      error: { code: 'SESSION_NOT_ACTIVE' },
    });
  });
});

describe('openExternal', () => {
  it('asks the native dialog and opens only when confirmed', async () => {
    const api = make();
    expect(await ok(api.openExternal({ url: 'https://example.com/docs' }))).toEqual({
      outcome: 'opened',
    });
    confirmAnswer = false;
    expect(await ok(api.openExternal({ url: 'https://example.com/docs' }))).toEqual({
      outcome: 'cancelled',
    });
    expect(confirmed).toEqual(['openExternal', 'openExternal']);
  });

  it('rejects links that are not https before asking anything', async () => {
    const api = make();
    expect(await api.openExternal({ url: 'http://example.com' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(confirmed).toEqual([]);
  });
});

describe('getControlState and onControlState', () => {
  it('reports pauses and stops, and pushes every change', async () => {
    const api = make();
    const sessionId = await hosted(api);
    const pushed: string[] = [];
    const off = api.onControlState((p) => pushed.push(`${p.agentId ?? 'main'}:${p.state}`));
    expect((await ok(api.getControlState({ sessionId }))).targets).toEqual([]);

    await ok(api.pauseAgent({ sessionId, agentId: null }));
    const paused = await ok(api.getControlState({ sessionId }));
    expect(paused.maxPauseMs).toBe(570_000);
    expect(paused.targets).toMatchObject([{ agentId: null, state: 'paused', queued: 0 }]);
    expect(paused.targets[0]?.pausedUntil).not.toBeNull();

    await ok(api.resumeAgent({ sessionId, agentId: null }));
    expect((await ok(api.getControlState({ sessionId }))).targets).toEqual([]);

    await ok(api.stopAgent({ sessionId, agentId: null }));
    expect((await ok(api.getControlState({ sessionId }))).targets).toMatchObject([
      { agentId: null, state: 'stopped', pausedUntil: null },
    ]);
    expect(pushed).toEqual(['main:paused', 'main:running', 'main:stopped']);
    off();
  });

  it('answers SESSION_NOT_FOUND for an unknown session', async () => {
    const api = make();
    const result = await api.getControlState({ sessionId: UNKNOWN_ID });
    expect(result).toMatchObject({ ok: false, error: { code: 'SESSION_NOT_FOUND' } });
  });
});
