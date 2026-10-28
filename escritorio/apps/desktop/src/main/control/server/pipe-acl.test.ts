// DACL of the control pipe restricted to the current user (REC-02), checked with the real exe.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  currentImage,
  ensureHookCtlExe,
  makePreToolUsePayload,
  runHookCtl,
  testSessionId,
  uniqueTestPipeName,
  writeTestKey,
} from '../testing/hook-ctl.ts';
import { captureLog, findSecret, observedText } from '../testing/log-capture.ts';
import type { LogCapture } from '../testing/log-capture.ts';
import { readPipeSddl, restrictPipeToUser } from './pipe-acl.ts';
import { startPipeServer } from './pipe-server.ts';
import type { PipeServer } from './pipe-server.ts';
import { getCurrentUserSid } from './user-sid.ts';

let exe = '';
let dir = '';
let keyFile = '';
let key: Uint8Array = new Uint8Array(32);
let sid = '';
const servers: PipeServer[] = [];
const logs: LogCapture[] = [];

beforeAll(async () => {
  [exe, sid] = await Promise.all([ensureHookCtlExe(), getCurrentUserSid()]);
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'escritorio-ctl-acl-'));
  ({ keyFile, key } = await writeTestKey(dir));
}, 600_000);

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

afterAll(async () => {
  expect(findSecret(key, observedText(logs.flatMap((l) => l.records)))).toEqual([]);
  await fsp.rm(dir, { recursive: true, force: true });
});

async function serve(): Promise<{ server: PipeServer; log: LogCapture }> {
  const log = captureLog();
  logs.push(log);
  const server = await startPipeServer({
    pipeName: uniqueTestPipeName(),
    key,
    log: log.sink,
    onCall: (c) => c.respond({ action: 'deny' }),
  });
  servers.push(server);
  return { server, log };
}

/** PowerShell start-up is slow when the machine is busy (other test files, games): generous bound in tests. */
const PS_TIMEOUT = 90_000;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('restrictPipeToUser', () => {
  it('leaves a protected DACL with one ACE for the user; later instances inherit it; the exe keeps working', async () => {
    const { server, log } = await serve();
    const before = await readPipeSddl(server.pipeName, { timeoutMs: PS_TIMEOUT });
    // Node default: SYSTEM, Administrators, user, Everyone (read), Anonymous (read).
    expect(before).toMatch(/\(A;;[^;]*;;;WD\)/);

    const t0 = performance.now();
    const res = await restrictPipeToUser(server.pipeName, sid, { timeoutMs: PS_TIMEOUT });
    const ms = performance.now() - t0;
    expect(res).toEqual({ applied: true });

    for (let i = 0; i < 5; i += 1) {
      const r = await runHookCtl(exe, {
        pipeName: server.pipeName,
        keyFile,
        allow: [currentImage()],
        payload: makePreToolUsePayload({ session_id: testSessionId() }),
      });
      expect(r.trace).toBe('emitted-deny');
    }
    // Read through a connection opened after the 5 calls (a brand-new instance).
    const after = await readPipeSddl(server.pipeName, { timeoutMs: PS_TIMEOUT });
    const s = escapeRe(sid);
    expect(after).toMatch(new RegExp(`^O:${s}D:P\\(A;;[^;()]+;;;${s}\\)$`));
    expect((after ?? '').match(/\(A;/g)).toHaveLength(1);
    console.warn(
      `evidence acl: before=${String(before)} after=${String(after)} restrict=${ms.toFixed(0)}ms`,
    );

    // The PowerShell helper connections never sent HELLO: a quiet normal close (or hello-timeout on a slow machine),
    // never an error status.
    expect(
      log.statuses().filter((x) => !['listening', 'deny', 'hello-timeout'].includes(x)),
    ).toEqual([]);
  }, 300_000);

  it('fails with a code (never throws) for an absent pipe, an invalid name or SID', async () => {
    expect(
      await restrictPipeToUser(uniqueTestPipeName(), sid, { timeoutMs: PS_TIMEOUT }),
    ).toMatchObject({
      applied: false,
      code: 'CONNECT_TIMEOUT',
    });
    expect(await restrictPipeToUser("\\\\.\\pipe\\a'b", sid)).toEqual({
      applied: false,
      code: 'INVALID_PIPE_NAME',
    });
    expect(await restrictPipeToUser('\\\\srv\\pipe\\x', sid)).toEqual({
      applied: false,
      code: 'INVALID_PIPE_NAME',
    });
    expect(await restrictPipeToUser(uniqueTestPipeName(), "S-1-5-21'; calc")).toEqual({
      applied: false,
      code: 'INVALID_SID',
    });
    expect(await readPipeSddl('relative')).toBeNull();
  }, 120_000);

  it('a too short timeout is reported as TIMEOUT', async () => {
    const { server } = await serve();
    expect(await restrictPipeToUser(server.pipeName, sid, { timeoutMs: 1 })).toEqual({
      applied: false,
      code: 'TIMEOUT',
    });
  }, 60_000);
});
