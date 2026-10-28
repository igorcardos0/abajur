// QA-230 (RF-19, F4 passo 8) end to end without Electron: the REAL runtime composition (`startRuntime`, ingestor inline
// over a temporary SQLite database, IPC with fake Electron objects) with the REAL session host bridge and manager, whose
// "utilityProcess" is the REAL host core in this process driven by a fake Agent SDK.
//
//   SDK canUseTool -> host `interaction` -> runtime -> needs_attention ON in the database -> onSessionsChanged ->
//   listSessions/getSession `needsAttention: true` (what the title "(1) …", the counter and the building read);
//   answerPermission through the IPC layer -> host `interaction_resolved` -> OFF -> onSessionsChanged again.
// The same for a request the SDK aborts, and for one still pending when the app closes (the next start clears it).
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ipcChannel, uuidv7 } from '@escritorio/contracts';
import { openDatabase, setSessionLiveState } from '@escritorio/db';

import { createSessionHostBridge, type SessionHostBridge } from '../../session-host-bridge.ts';
import { removeDir, tempDir, until } from '../../ingest/test-support.ts';
import { createRecordingLogger } from '../../../session-host/test-support.ts';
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
import { startHarness, type Harness } from './harness.ts';

const ON_SESSIONS_CHANGED = ipcChannel('onSessionsChanged');
/** The card lock of the IPC layer (CARD_MIN_AGE_MS) plus a margin. */
const CARD_LOCK_MS = 800;

const dirs: string[] = [];
const harnesses: Harness[] = [];
afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.stop();
  for (const d of dirs.splice(0)) removeDir(d);
});

function data(result: unknown): unknown {
  const r = result as { ok: boolean; data?: unknown; error?: { code: string } };
  if (!r.ok) throw new Error(`IPC call failed: ${r.error?.code ?? 'unknown'}`);
  return r.data;
}

/** The real host core in process, driven by a fake SDK. */
function inProcessBridge(sdk: FakeSdk): SessionHostBridge {
  const runtime = createInProcessRuntime((port, exit) =>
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
  );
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

async function hostedHarness(
  root: string,
  bridge: SessionHostBridge,
): Promise<{ h: Harness; project: string }> {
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

/** pickProjectFolder + createHostedSession + the SDK's init: the session is active in the database. */
async function runningSession(h: Harness, sdk: FakeSdk, project: string): Promise<void> {
  const picked = data(await h.invoke('pickProjectFolder')) as { folderToken: string };
  const created = data(
    await h.invoke('createHostedSession', {
      folderToken: picked.folderToken,
      access: 'claude-login',
      permissionMode: 'default',
      description: 'Montar a loja.',
      loadProjectSettings: false,
    }),
  ) as { outcome: string };
  expect(created.outcome).toBe('created');
  await until(() => sdk.queries.length === 1, 5_000);
  sdk.last().emit(initMessage({ cwd: project }));
  await until(async () => (await session(h))?.status === 'active', 10_000);
}

async function session(
  h: Harness,
): Promise<{ status: string; needsAttention: boolean } | undefined> {
  const r = (await h.invoke('getSession', { sessionId: FAKE_SESSION_ID })) as {
    ok: boolean;
    data?: { status: string; needsAttention: boolean };
  };
  return r.ok ? r.data : undefined;
}

async function listedNeedsYou(h: Harness): Promise<boolean | undefined> {
  const page = data(await h.invoke('listSessions', { limit: 10 })) as {
    items: { sessionId: string; needsAttention: boolean }[];
  };
  return page.items.find((s) => s.sessionId === FAKE_SESSION_ID)?.needsAttention;
}

function sessionsChangedAfter(h: Harness, from: number): boolean {
  return h.pushes
    .slice(from)
    .some(
      (p) =>
        p.channel === ON_SESSIONS_CHANGED &&
        (p.payload as { sessionIds: string[] }).sessionIds.includes(FAKE_SESSION_ID),
    );
}

describe('"Precisa de você" of a hosted session (QA-230)', () => {
  it('a pending permission lights it, the answer through the IPC layer turns it off; both are pushed', async () => {
    const root = tempDir('needs-you');
    dirs.push(root);
    const sdk = createFakeSdk();
    const { h, project } = await hostedHarness(root, inProcessBridge(sdk));
    await runningSession(h, sdk, project);
    expect((await session(h))?.needsAttention).toBe(false);

    // The SDK asks to write a file: the card is pending.
    const before = h.pushes.length;
    const asked = sdk.last().ask('Write', {
      file_path: path.join(project, 'index.html'),
      content: '<h1>Loja</h1>',
    });
    await until(async () => (await session(h))?.needsAttention === true, 10_000);
    expect(await listedNeedsYou(h)).toBe(true);
    await until(() => sessionsChangedAfter(h, before), 5_000);
    const shownAt = Date.now();

    // The user answers the displayed card (after the 700 ms lock): OFF again, and the renderer is told.
    const pending = data(
      await h.invoke('listPendingInteractions', { sessionId: FAKE_SESSION_ID }),
    ) as { items: { requestId: string; toolUseId: string; inputSha256: string }[] };
    const card = pending.items[0];
    expect(card).toBeDefined();
    await until(() => Date.now() - shownAt >= CARD_LOCK_MS, 5_000);
    const answeredAt = h.pushes.length;
    expect(
      data(
        await h.invoke('answerPermission', {
          sessionId: FAKE_SESSION_ID,
          requestId: card?.requestId,
          toolUseId: card?.toolUseId,
          inputSha256: card?.inputSha256,
          decision: 'allow_once',
        }),
      ),
    ).toEqual({ outcome: 'applied' });
    await expect(asked.result).resolves.toMatchObject({ behavior: 'allow' });
    await until(async () => (await session(h))?.needsAttention === false, 10_000);
    expect(await listedNeedsYou(h)).toBe(false);
    await until(() => sessionsChangedAfter(h, answeredAt), 5_000);

    // A request the SDK itself aborts (the turn was cancelled) also turns it off.
    const second = sdk.last().ask(
      'Write',
      { file_path: path.join(project, 'sobre.html'), content: '<h1>Sobre</h1>' },
      { toolUseID: 'toolu_01BBBBBBBBBBBBBBBBBBBBBB', requestId: uuidv7() },
    );
    await until(async () => (await session(h))?.needsAttention === true, 10_000);
    second.abort();
    await until(async () => (await session(h))?.needsAttention === false, 10_000);
  }, 60_000);

  it('a request pending when the app closes is turned off; a flag a crash left on is cleared at the next start', async () => {
    const root = tempDir('needs-you-restart');
    dirs.push(root);
    const sdk = createFakeSdk();
    const { h, project } = await hostedHarness(root, inProcessBridge(sdk));
    await runningSession(h, sdk, project);
    sdk.last().ask('Write', { file_path: path.join(project, 'a.html'), content: 'a' });
    await until(async () => (await session(h))?.needsAttention === true, 10_000);
    harnesses.splice(harnesses.indexOf(h), 1);
    // Closing denies the pending card (SR-095): its end turns the flag off before the database closes.
    await h.stop();
    const db = openDatabase({ path: h.databasePath });
    try {
      expect(
        db.sqlite
          .prepare('SELECT needs_attention FROM sessions WHERE session_id = ?')
          .pluck()
          .get(FAKE_SESSION_ID),
      ).toBe(0);
      // What a crash in the middle would leave behind.
      expect(setSessionLiveState(db, FAKE_SESSION_ID, { needsAttention: true })).toBe(true);
    } finally {
      db.close();
    }

    // Same data, no session host this time: nothing can be pending, and nothing says so.
    const again = await startHarness({ root, ingestMode: 'inline' });
    harnesses.push(again);
    await until(async () => (await session(again))?.needsAttention === false, 10_000);
    expect(await listedNeedsYou(again)).toBe(false);
  }, 60_000);
});
