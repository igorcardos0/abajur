// Wiring of the runtime composition (O2-BE-03c.3 §D) with the real ingestor (inline, temporary folder) and fakes of the
// control API and of the session host bridge: user actions and SDK events reach the database, host cards and failures
// notify, `targetEnded` follows a SessionEnd, failures to start degrade without stopping the app, `dispose` runs once.
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ipcChannel,
  problem,
  uuidv7,
  type NormalizedEvent,
  type UserActionEvent,
} from '@escritorio/contracts';

import type { ControlApi, ControlApiEvent } from '../control/api/control-api.ts';
import { dayDir, dbCounts, removeDir, spoolLine, tempDir, until } from '../ingest/test-support.ts';
import type { SessionHostBridge } from '../session-host-bridge.ts';
import type { ManagerEvent, ManagerListener, SessionInfo } from '../../session-host/manager.ts';
import { startHarness, type Harness } from './e2e/harness.ts';

const SESSION = '5f0c9e8a-1b2c-4d3e-8f40-112233445566';
const HOSTED_ID = '019a2b3c-4d5e-7f60-8a1b-0000000000bb';

const dirs: string[] = [];
const harnesses: Harness[] = [];
afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

function fakeControl() {
  const listeners = new Set<(e: ControlApiEvent) => void>();
  const targetEnded = vi.fn<ControlApi['targetEnded']>(() =>
    Promise.resolve({ ok: true as const, value: { failedMessageIds: [] } }),
  );
  const control = {
    onEvent: (l: (e: ControlApiEvent) => void) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    getState: () => ({
      server: 'up' as const,
      pipeName: null,
      aclApplied: null,
      keyStatus: null,
      maxPauseMs: 0,
      targets: [],
      messages: [],
    }),
    targetEnded,
  } as unknown as ControlApi;
  return {
    control,
    targetEnded,
    emit: (e: ControlApiEvent) => {
      for (const l of listeners) l(e);
    },
  };
}

function fakeBridge() {
  const listeners = new Set<ManagerListener>();
  const sessions: SessionInfo[] = [
    {
      hostedSessionId: HOSTED_ID,
      sessionId: SESSION,
      state: 'running',
      permissionMode: 'default',
      access: 'claude-login',
      startedAt: Date.now(),
    },
  ];
  const dispose = vi.fn(() => Promise.resolve());
  const bridge = {
    api: {} as SessionHostBridge['api'],
    subscribe: (l: ManagerListener) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    list: () => sessions,
    dispose,
  } satisfies SessionHostBridge;
  return {
    bridge,
    dispose,
    emit: (message: ManagerEvent['message']) => {
      for (const l of listeners) l({ hostedSessionId: HOSTED_ID, message });
    },
  };
}

function sdkEvent(over: Partial<NormalizedEvent> = {}): NormalizedEvent {
  return {
    event_id: uuidv7(),
    schema_version: 1,
    source: 'sdk',
    session_id: SESSION,
    project_dir: 'C:\\projetos\\blog',
    ts: new Date().toISOString(),
    redact_version: 'test',
    payload: {},
    kind: 'tool_start',
    tool: 'Bash',
    tool_use_id: 'toolu_sdk_0001',
    ...over,
  } as NormalizedEvent;
}

function userAction(): UserActionEvent {
  return {
    event_id: uuidv7(),
    schema_version: 1,
    source: 'app',
    session_id: SESSION,
    project_dir: null,
    ts: new Date().toISOString(),
    redact_version: 'control-api-no-text-v1',
    payload: {},
    kind: 'user_action',
    action: 'pause',
    outcome: 'applied',
    confirmation: 'none',
  };
}

async function harness(overrides: Parameters<typeof startHarness>[0]['overrides'] = {}) {
  const root = tempDir('runtime');
  dirs.push(root);
  const h = await startHarness({ root, ingestMode: 'inline', overrides });
  harnesses.push(h);
  return h;
}

function notifications(
  h: Harness,
): { kind: string; subkind?: string; body: string; title: string }[] {
  return h.pushes
    .filter((p) => p.channel === ipcChannel('onNotification'))
    .map((p) => p.payload as { kind: string; subkind?: string; body: string; title: string });
}

describe('startRuntime wiring', () => {
  it('control user_action and host events go to the database; host cards and failures notify', async () => {
    const control = fakeControl();
    const host = fakeBridge();
    const h = await harness({
      getControlApi: () => control.control,
      initSessionHost: () => Promise.resolve(host.bridge),
    });
    host.emit({ v: 1, type: 'event', event: sdkEvent() });
    control.emit({ type: 'user_action', event: userAction() });
    await until(() => dbCounts(h.databasePath).events === 2, 10_000);
    const timeline = (await h.invoke('getSessionTimeline', { sessionId: SESSION })) as {
      ok: true;
      data: { items: { source: string; kind: string }[] };
    };
    expect(timeline.data.items.map((e) => `${e.source}:${e.kind}`).sort()).toEqual([
      'app:user_action',
      'sdk:tool_start',
    ]);

    host.emit({
      v: 1,
      type: 'interaction',
      interaction: {
        requestId: '0b6d6f4e-9a71-4d1e-a9b2-1f0c3e5d7a90',
        toolUseId: 'toolu_plan_0001',
        sessionId: SESSION,
        agentId: null,
        kind: 'permission',
        toolName: 'ExitPlanMode',
        input: {},
        inputSha256: 'a'.repeat(64),
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    await h.runtime.notifier.idle();
    await until(() => notifications(h).length === 1, 5_000);
    expect(notifications(h)[0]).toMatchObject({
      kind: 'needs_you',
      subkind: 'plan',
      title: 'blog',
      body: 'O TechLead precisa de você: aprovar o plano.',
    });
    host.emit({ v: 1, type: 'status', state: 'ended', error: problem('HOST_UNAVAILABLE') });
    await h.runtime.notifier.idle();
    await until(() => notifications(h).length === 2, 5_000);
    expect(notifications(h)[1]).toMatchObject({ kind: 'error', subkind: 'session' });
  }, 30_000);

  it('a SessionEnd read from the spool calls the control targetEnded (agentId null)', async () => {
    const control = fakeControl();
    const h = await harness({ getControlApi: () => control.control });
    fs.appendFileSync(
      path.join(dayDir(h.dataDir), `${SESSION}.jsonl`),
      spoolLine({ session_id: SESSION, hook_event_name: 'SessionEnd', reason: 'other' }),
    );
    await until(() => control.targetEnded.mock.calls.length === 1, 10_000);
    expect(control.targetEnded).toHaveBeenCalledWith({ sessionId: SESSION, agentId: null });
  }, 30_000);

  it('the session host or the control failing to start leaves the app up (HOST_UNAVAILABLE where they are needed)', async () => {
    const h = await harness({ initSessionHost: () => Promise.reject(new Error('fork failed')) });
    expect(h.logs).toContain('session_host_start_failed');
    expect(h.runtime.sessionHost()).toBeUndefined();
    expect(await h.invoke('getControlState', { sessionId: SESSION })).toMatchObject({
      ok: false,
      error: { code: 'HOST_UNAVAILABLE' },
    });
    expect(await h.invoke('getHostedSessionInfo', { sessionId: SESSION })).toMatchObject({
      ok: false,
    });
    expect(await h.invoke('getApiKeyStatus')).toEqual({ ok: true, data: { configured: false } });
  }, 30_000);

  it('hooks paths that could not be resolved: every hooks call answers with a problem, the rest works', async () => {
    const h = await harness({ hooks: null });
    const r = await h.invoke('getHooksStatus');
    expect(r).toMatchObject({ ok: false, error: { code: 'INTERNAL_ERROR' } });
    expect(await h.invoke('listSessions', {})).toMatchObject({ ok: true });
  }, 30_000);

  it('dispose: one shutdown (host bridge once, IPC handlers removed), later calls share it', async () => {
    const host = fakeBridge();
    const root = tempDir('runtime');
    dirs.push(root);
    const h = await startHarness({
      root,
      ingestMode: 'inline',
      overrides: { initSessionHost: () => Promise.resolve(host.bridge) },
    });
    const first = h.runtime.dispose();
    const second = h.runtime.dispose();
    expect(second).toBe(first);
    await first;
    expect(host.dispose).toHaveBeenCalledTimes(1);
    await expect(h.invoke('listSessions', {})).rejects.toThrow('no handler');
    // The database was closed (PRAGMA optimize inside close): it can be opened read-only by someone else.
    expect(dbCounts(h.databasePath).events).toBe(0);
  }, 30_000);

  it('dispose: the host is stopped with its listener still attached, so the session_end it emits reaches the database (P-7)', async () => {
    const host = fakeBridge();
    host.dispose.mockImplementation(() => {
      host.emit({
        v: 1,
        type: 'event',
        event: sdkEvent({
          kind: 'session_end',
          tool: undefined,
          tool_use_id: undefined,
          payload: { reason: 'stopped' },
        }),
      });
      return Promise.resolve();
    });
    const root = tempDir('runtime');
    dirs.push(root);
    const h = await startHarness({
      root,
      ingestMode: 'inline',
      overrides: { initSessionHost: () => Promise.resolve(host.bridge) },
    });
    await h.runtime.dispose();
    expect(dbCounts(h.databasePath).events).toBe(1);
  }, 30_000);
});
