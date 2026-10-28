import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { registerNativeConfirmHandler } from '@/lib/ipc/native-confirm';

import { createTestApi, expectedOf } from './testing';
import type { FixtureApi, FixtureApiOptions } from './types';

const apis: FixtureApi[] = [];
let confirmations: string[] = [];
let confirmAnswer = true;
let release: (() => void) | null = null;
let hold = false;
let unregister: (() => void) | null = null;

beforeEach(() => {
  confirmations = [];
  confirmAnswer = true;
  hold = false;
  release = null;
  unregister = registerNativeConfirmHandler(async (request) => {
    confirmations.push(request.method);
    if (hold) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return confirmAnswer;
  });
});
afterEach(() => {
  unregister?.();
  for (const api of apis.splice(0)) api.fixture.dispose();
});

function make(options: FixtureApiOptions = {}) {
  const test = createTestApi(options);
  apis.push(test.api);
  return test;
}

async function ok<T>(
  promise: Promise<{ ok: true; data: T } | { ok: false; error: { code: string } }>,
): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(`unexpected problem ${result.error.code}`);
  return result.data;
}

describe('hooks', () => {
  it.each([
    ['installed', { state: 'installed', version: '1.0.0', issues: [] }],
    ['not_installed', { state: 'not_installed', version: null, issues: [] }],
    ['outdated', { state: 'outdated', version: '0.9.0', issues: [] }],
    [
      'broken',
      {
        state: 'broken',
        version: '1.0.0',
        issues: ['executable_hash_mismatch', 'disable_all_hooks'],
      },
    ],
  ] as const)('the scenario %s starts that way', async (hooks, expected) => {
    const { api } = make({ scenario: { hooks } });
    expect(await ok(api.getHooksStatus())).toEqual(expected);
    expect((await ok(api.getConnectionState())).hooks).toBe(hooks);
  });

  it('installing asks the native dialog, fixes a broken state and tells the connection listeners', async () => {
    const { api } = make({ scenario: { hooks: 'broken' } });
    const states: string[] = [];
    api.onConnectionState((s) => states.push(s.hooks));
    confirmAnswer = false;
    expect(await ok(api.installHooks())).toEqual({ outcome: 'cancelled' });
    expect((await ok(api.getHooksStatus())).state).toBe('broken');
    confirmAnswer = true;
    // v1.2 (L-05): the repair says the name of the backup, never its path.
    expect(await ok(api.installHooks())).toEqual({
      outcome: 'installed',
      backupCreated: true,
      backupFileName: 'settings-20261028-120000.json',
    });
    expect(await ok(api.getHooksStatus())).toEqual({
      state: 'installed',
      version: '1.0.0',
      issues: [],
    });
    expect(states).toEqual(['installed']);
    const uninstalled = await ok(api.uninstallHooks());
    expect(uninstalled).toMatchObject({ outcome: 'uninstalled', backupCreated: true });
    expect(uninstalled.outcome === 'uninstalled' ? uninstalled.backupFileName : null).toMatch(
      /^settings-\d{8}-\d{6}\.json$/,
    );
    expect((await ok(api.getHooksStatus())).state).toBe('not_installed');
    expect(confirmations).toEqual(['installHooks', 'installHooks', 'uninstallHooks']);
  });

  it('one install at a time', async () => {
    const { api } = make({ scenario: { hooks: 'not_installed' } });
    await api.fixture.ready();
    hold = true;
    const first = api.installHooks();
    await vi.waitFor(
      () => {
        expect(release).not.toBeNull();
      },
      { timeout: 10_000 },
    );
    expect(await api.installHooks()).toMatchObject({
      ok: false,
      error: { code: 'OPERATION_IN_PROGRESS', status: 409 },
    });
    release?.();
    expect(await ok(first)).toMatchObject({ outcome: 'installed' });
  });
});

describe('API key', () => {
  it('lives in memory, needs the dialog, and is never returned', async () => {
    const { api } = make();
    await api.fixture.ready();
    const apiKey = 'sk-ant-fixture-0123456789abcdef';
    expect(await ok(api.getApiKeyStatus())).toEqual({ configured: false });
    expect(await api.setApiKey({ apiKey: 'curta' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(await api.setApiKey({ apiKey: 'tem espaço dentro da chave 0123456789' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    confirmAnswer = false;
    expect(await ok(api.setApiKey({ apiKey }))).toEqual({ outcome: 'cancelled' });
    expect(await ok(api.getApiKeyStatus())).toEqual({ configured: false });
    confirmAnswer = true;
    const saved = await ok(api.setApiKey({ apiKey }));
    expect(saved).toEqual({ outcome: 'saved', configured: true });
    expect(await ok(api.getApiKeyStatus())).toEqual({ configured: true });
    expect(JSON.stringify([saved, await api.getApiKeyStatus()])).not.toContain(apiKey);
    expect(confirmations.every((m) => m === 'setApiKey')).toBe(true);
  });

  it('removing it counts the running sessions that still use the previous key', async () => {
    const { api, clock } = make({ scenario: { apiKeyConfigured: true }, hostedStepDelayMs: 1000 });
    expect(await ok(api.getApiKeyStatus())).toEqual({ configured: true });
    const picked = await ok(api.pickProjectFolder());
    if (picked.outcome !== 'picked') throw new Error('folder');
    await ok(
      api.createHostedSession({
        folderToken: picked.folderToken,
        access: 'api-key',
        permissionMode: 'default',
        description: 'x',
        loadProjectSettings: false,
      }),
    );
    await clock.advance(1);
    expect(await ok(api.removeApiKey())).toEqual({
      outcome: 'removed',
      configured: false,
      sessionsUsingPreviousKey: 1,
    });
    expect(await ok(api.getApiKeyStatus())).toEqual({ configured: false });
  });
});

describe('sound and history', () => {
  it('sound settings round-trip and are validated', async () => {
    const { api } = make();
    const bus = { enabled: true, volume: 0.7 };
    const buses = { ui: bus, cena: bus, ambiente: bus };
    // v1.2 (L-04): the three buses come with the general settings.
    expect(await ok(api.getSoundSettings())).toEqual({ muted: false, volume: 0.7, buses });
    // A screen that only edits mute and volume keeps the buses already saved.
    expect(await ok(api.setSoundSettings({ muted: true, volume: 0.2 }))).toEqual({
      muted: true,
      volume: 0.2,
      buses,
    });
    const quiet = { ...buses, ambiente: { enabled: false, volume: 0.3 } };
    expect(await ok(api.setSoundSettings({ muted: true, volume: 0.2, buses: quiet }))).toEqual({
      muted: true,
      volume: 0.2,
      buses: quiet,
    });
    expect(await ok(api.getSoundSettings())).toEqual({ muted: true, volume: 0.2, buses: quiet });
    expect(
      await api.setSoundSettings({
        muted: false,
        volume: 0.5,
        buses: { ...buses, ui: { enabled: true, volume: 2 } },
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(await api.setSoundSettings({ muted: false, volume: 1.5 })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
  });

  it('deleting a project asks the dialog, refuses while it has an active session, and tells the lists', async () => {
    const { api } = make({ speed: 30 });
    await api.fixture.ready();
    const changed = vi.fn();
    api.onSessionsChanged(changed);
    const projects = (await ok(api.listProjects({}))).items;
    const live = projects.find((p) => p.name === 'Bistrô Ponto');
    const ended = projects.find((p) => p.name === 'Café Aurora');
    expect(await api.deleteProject({ projectId: live?.projectId ?? '' })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(
      await api.deleteProject({ projectId: '018f0000-0000-7000-8000-000000000000' }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    confirmAnswer = false;
    expect(await ok(api.deleteProject({ projectId: ended?.projectId ?? '' }))).toEqual({
      outcome: 'cancelled',
    });
    expect((await ok(api.listProjects({}))).items).toHaveLength(3);
    confirmAnswer = true;
    expect(await ok(api.deleteProject({ projectId: ended?.projectId ?? '' }))).toEqual({
      outcome: 'deleted',
    });
    expect((await ok(api.listProjects({}))).items.map((p) => p.name)).not.toContain('Café Aurora');
    expect(changed).toHaveBeenCalledWith({
      sessionIds: [expectedOf('landing-pequena').sessions[0]],
    });
    expect(
      await api.getSessionTimeline({ sessionId: expectedOf('landing-pequena').sessions[0] ?? '' }),
    ).toMatchObject({ ok: false, error: { code: 'SESSION_NOT_FOUND' } });
  });
});

describe('connection and notifications', () => {
  it('scenarios set the connection state and setConnection pushes a change', async () => {
    const { api } = make({ scenario: { connection: 'catching_up', controlServer: 'down' } });
    expect(await ok(api.getConnectionState())).toMatchObject({
      ingest: 'catching_up',
      controlServer: 'down',
      hooks: 'installed',
    });
    const states: string[] = [];
    api.onConnectionState((s) => states.push(`${s.ingest}/${s.controlServer}`));
    api.fixture.setConnection({ ingest: 'stopped', controlServer: 'up' });
    await vi.waitFor(() => {
      expect(states).toEqual(['stopped/up']);
    });
  });

  it('open-session clicks on a notification reach the listeners', () => {
    const { api } = make();
    const opened = vi.fn();
    api.onOpenSession(opened);
    api.fixture.simulateOpenSession('abcdefgh-1');
    expect(opened).toHaveBeenCalledWith({ sessionId: 'abcdefgh-1' });
  });
});

describe('scenarios', () => {
  it('an empty world has no project and no session', async () => {
    const { api } = make({ scenario: { list: 'empty' } });
    expect((await ok(api.listProjects({}))).items).toEqual([]);
    expect((await ok(api.listSessions({}))).items).toEqual([]);
  });

  it('failMethod fails a method on purpose, after N calls and for a number of calls', async () => {
    const { api } = make({
      scenario: {
        failMethod: {
          getHooksStatus: { code: 'HOST_UNAVAILABLE', after: 1, times: 2, detail: 'Fora do ar' },
        },
      },
    });
    expect((await api.getHooksStatus()).ok).toBe(true);
    expect(await api.getHooksStatus()).toMatchObject({
      ok: false,
      error: { code: 'HOST_UNAVAILABLE', status: 503, detail: 'Fora do ar' },
    });
    expect((await api.getHooksStatus()).ok).toBe(false);
    expect((await api.getHooksStatus()).ok).toBe(true);
  });

  it('a wildcard fails every method that has no entry of its own', async () => {
    const { api } = make({
      scenario: {
        failMethod: {
          '*': { code: 'INTERNAL_ERROR' },
          getApiKeyStatus: { code: 'ENCRYPTION_UNAVAILABLE' },
        },
      },
    });
    expect(await api.listProjects({})).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL_ERROR' },
    });
    expect(await api.getApiKeyStatus()).toMatchObject({
      ok: false,
      error: { code: 'ENCRYPTION_UNAVAILABLE', status: 503 },
    });
  });

  it('latency delays the answer on the adapter clock', async () => {
    const { api, clock } = make({ scenario: { latencyMs: { listProjects: 500 } } });
    await api.fixture.ready();
    let done = false;
    void api.listProjects({}).then(() => {
      done = true;
    });
    await clock.advance(400);
    expect(done).toBe(false);
    await clock.advance(200);
    expect(done).toBe(true);
  });

  it('a session without events is listed, idle, and unavailable in the metrics', async () => {
    const { api } = make({ scenario: { emptySession: true } });
    const sessions = (await ok(api.listSessions({}))).items;
    expect(sessions.find((s) => s.sessionId === 'empty-0000-session')).toMatchObject({
      status: 'idle',
      activeAgents: 0,
      needsAttention: false,
    });
  });

  it('missing fixtures do not break the settings, and say how to fix the rest', async () => {
    const { api } = make({
      source: {
        manifest: () => Promise.reject(new Error('no fixtures')),
        // eslint-disable-next-line require-yield
        open: async function* () {
          await Promise.resolve();
          throw new Error('no fixtures');
        },
      },
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await api.getHooksStatus()).ok).toBe(true);
    expect(await api.listProjects({})).toMatchObject({
      ok: false,
      error: { code: 'HOST_UNAVAILABLE', detail: expect.stringContaining('sync') as unknown },
    });
    log.mockRestore();
  });
});
