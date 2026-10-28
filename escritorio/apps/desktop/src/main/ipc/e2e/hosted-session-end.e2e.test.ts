// End-to-end of P-7 (O2-BE-03e.2): a hosted session that ends is `ended` in the database. The REAL runtime composition
// (`startRuntime`: ingestor inline over a temporary SQLite database, IPC layer with fake Electron objects) with the REAL
// session host bridge and manager, whose "utilityProcess" is the REAL host core running in this process with a fake
// Agent SDK (`createInProcessRuntime`). The renderer side is the harness `invoke` + the recorded pushes.
//
//   pickProjectFolder -> createHostedSession -> system/init -> stopSession -> host session_end -> manager -> runtime
//   -> ingestor (sdk) -> database `ended` -> onIngested -> onSessionsChanged; a second stopSession -> SESSION_NOT_ACTIVE.
//
// The second case kills the host process abruptly (no session_end from it): the manager's fallback reaches the database.
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ipcChannel, uuidv7 } from '@escritorio/contracts';

import { createSessionHostBridge, type SessionHostBridge } from '../../session-host-bridge.ts';
import { removeDir, tempDir, until } from '../../ingest/test-support.ts';
import { createFakeRuntime, createRecordingLogger } from '../../../session-host/test-support.ts';
import { createSessionHostWorker } from '../../../session-host/worker/host.ts';
import {
  createFakeSdk,
  createInProcessRuntime,
  FAKE_ENV,
  FAKE_EXE,
  FAKE_SESSION_ID,
  initMessage,
  type FakeSdk,
} from '../../../session-host/worker/test-fakes.ts';
import type { ForkFn, HostChannel } from '../../../session-host/manager.ts';
import { startHarness, type Harness } from './harness.ts';

const ON_SESSIONS_CHANGED = ipcChannel('onSessionsChanged');

const dirs: string[] = [];
const harnesses: Harness[] = [];
afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

/** `data` of a successful IPC result (the shape is the test's claim, checked by its assertions). */
function data(result: unknown): unknown {
  const r = result as { ok: boolean; data?: unknown; error?: { code: string } };
  if (!r.ok) throw new Error(`IPC call failed: ${r.error?.code ?? 'unknown'}`);
  return r.data;
}

function bridgeOver(runtime: {
  fork: ForkFn;
  createChannel: () => HostChannel;
}): SessionHostBridge {
  return createSessionHostBridge({
    fork: runtime.fork,
    createChannel: runtime.createChannel,
    getApiKey: () => Promise.resolve(null),
    workerPath: 'C:\\app\\dist\\session-host\\index.mjs',
    env: FAKE_ENV,
    now: Date.now,
    uuid: uuidv7,
    logger: createRecordingLogger().logger,
    ackTimeoutMs: 2_000,
    exitGraceMs: 200,
  });
}

/** The real host core in process, driven by a fake SDK. */
function inProcessBridge(sdk: FakeSdk): SessionHostBridge {
  return bridgeOver(
    createInProcessRuntime((port, exit) =>
      createSessionHostWorker({
        port,
        query: sdk.queryFn,
        now: Date.now,
        uuid: uuidv7,
        exit,
        sourceEnv: FAKE_ENV,
        resolveBundled: () => FAKE_EXE,
        executableExists: (file) => file === FAKE_EXE,
        controlTimeoutMs: 500,
        closeWaitMs: 50,
      }),
    ),
  );
}

async function harnessWith(bridge: SessionHostBridge): Promise<{ h: Harness; project: string }> {
  const root = tempDir('hosted-end');
  dirs.push(root);
  const project = path.join(root, 'projeto');
  fs.mkdirSync(project, { recursive: true });
  const h = await startHarness({
    root,
    ingestMode: 'inline',
    pickFolder: project,
    overrides: { initSessionHost: () => Promise.resolve(bridge) },
  });
  harnesses.push(h);
  return { h, project };
}

/** pickProjectFolder + createHostedSession through the IPC layer, as the renderer does. */
async function createHosted(h: Harness): Promise<{ hostedSessionId: string }> {
  const picked = data(await h.invoke('pickProjectFolder')) as {
    outcome: string;
    folderToken: string;
  };
  expect(picked.outcome).toBe('picked');
  const created = data(
    await h.invoke('createHostedSession', {
      folderToken: picked.folderToken,
      access: 'claude-login',
      permissionMode: 'default',
      description: 'Montar um blog simples.',
      loadProjectSettings: false,
    }),
  ) as { outcome: string; hostedSessionId: string };
  expect(created.outcome).toBe('created');
  return { hostedSessionId: created.hostedSessionId };
}

async function sessionStatus(h: Harness, sessionId: string): Promise<string | null> {
  const r = (await h.invoke('getSession', { sessionId })) as {
    ok: boolean;
    data?: { status: string };
  };
  return r.ok ? (r.data?.status ?? null) : null;
}

async function sessionEndsInDb(
  h: Harness,
  sessionId: string,
): Promise<{ source: string; kind: string }[]> {
  const timeline = data(await h.invoke('getSessionTimeline', { sessionId })) as {
    items: { source: string; kind: string }[];
  };
  return timeline.items.filter((e) => e.kind === 'session_end');
}

function sessionsChangedAfter(h: Harness, from: number, sessionId: string): boolean {
  return h.pushes
    .slice(from)
    .some(
      (p) =>
        p.channel === ON_SESSIONS_CHANGED &&
        (p.payload as { sessionIds: string[] }).sessionIds.includes(sessionId),
    );
}

describe('hosted session end reaches the database (O2-BE-03e.2, P-7)', () => {
  it('stopSession -> session_end -> ended in the database, onSessionsChanged, second stop SESSION_NOT_ACTIVE', async () => {
    const sdk = createFakeSdk();
    const { h, project } = await harnessWith(inProcessBridge(sdk));
    await createHosted(h);
    await until(() => sdk.queries.length === 1, 5_000);
    sdk.last().emit(initMessage({ cwd: project }));
    await until(async () => (await sessionStatus(h, FAKE_SESSION_ID)) === 'active', 10_000);
    expect(
      data(await h.invoke('getHostedSessionInfo', { sessionId: FAKE_SESSION_ID })) as {
        state: string;
      },
    ).toMatchObject({ state: 'running' });

    const before = h.pushes.length;
    const stopped = await h.invoke('stopSession', { sessionId: FAKE_SESSION_ID });
    expect(data(stopped)).toEqual({ outcome: 'stopped' });
    // The SDK was asked to stop the way the host always does (interrupt, end of input).
    expect(sdk.last().inputEnded).toBe(true);

    // (1) the status comes from the database: `ended`, from the host's own session_end (reason `stopped`).
    await until(async () => (await sessionStatus(h, FAKE_SESSION_ID)) === 'ended', 10_000);
    const ends = await sessionEndsInDb(h, FAKE_SESSION_ID);
    expect(ends).toEqual([expect.objectContaining({ source: 'sdk', kind: 'session_end' })]);
    // (2) the renderer was told the session changed.
    await until(() => sessionsChangedAfter(h, before, FAKE_SESSION_ID), 5_000);
    // (3) a second stop is refused: the hosted session is over.
    expect(await h.invoke('stopSession', { sessionId: FAKE_SESSION_ID })).toMatchObject({
      ok: false,
      error: { code: 'SESSION_NOT_ACTIVE' },
    });
    // Nothing else created a second end (the manager's fallback did not fire).
    expect(await sessionEndsInDb(h, FAKE_SESSION_ID)).toHaveLength(1);
  }, 30_000);

  it('a host process that dies without session_end: the manager fallback ends the session in the database', async () => {
    const runtime = createFakeRuntime({ stopBehavior: 'silent' });
    const bridge = bridgeOver(runtime);
    const { h } = await harnessWith(bridge);
    await createHosted(h);
    // The manager knows the Claude session id once it has read the host's `started`.
    await until(() => bridge.list().some((s) => s.sessionId !== null), 5_000);
    const sessionId = bridge.list()[0]?.sessionId ?? '';
    // The fake host emits no events of its own: the session exists in the database only once the end arrives.
    const before = h.pushes.length;
    runtime.children[0]?.exit(3);

    await until(async () => (await sessionStatus(h, sessionId)) === 'ended', 10_000);
    expect(await sessionEndsInDb(h, sessionId)).toEqual([
      expect.objectContaining({ source: 'sdk', kind: 'session_end' }),
    ]);
    await until(() => sessionsChangedAfter(h, before, sessionId), 5_000);
    expect(await h.invoke('stopSession', { sessionId })).toMatchObject({
      ok: false,
      error: { code: 'SESSION_NOT_ACTIVE' },
    });
  }, 30_000);
});
