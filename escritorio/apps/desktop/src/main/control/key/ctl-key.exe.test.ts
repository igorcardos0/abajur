// The REAL escritorio-hook-ctl.exe (test-args build, via ensureHookCtlExe) authenticates with a `ctl.key` written by
// the real loader, i.e. with the owner set to the user and the Medium NO_READ_UP label (O2-BE-03d.2, SEC-008): the
// label must not lock out the Medium client, and the client's own key check (step 4b: owner + DACL) must pass.
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { readSddlByIcacls } from '../../secrets/win-security.ts';
import { startPipeServer, type PipeServer } from '../server/pipe-server.ts';
import type { PendingCall } from '../shared/ports.ts';
import {
  currentImage,
  ensureHookCtlExe,
  makePreToolUsePayload,
  runHookCtl,
  testSessionId,
  uniqueTestPipeName,
} from '../testing/hook-ctl.ts';
import { loadOrCreateCtlKey } from './ctl-key.ts';

const SYSTEM32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');

function whoamiSid(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      path.join(SYSTEM32, 'whoami.exe'),
      ['/user', '/fo', 'csv', '/nh'],
      { windowsHide: true, timeout: 20_000, encoding: 'utf8' },
      (error, stdout) => {
        const sid = /"(S-1-[\d-]+)"$/.exec(stdout.trim())?.[1];
        if (error || sid === undefined) reject(new Error('whoami failed'));
        else resolve(sid);
      },
    );
  });
}

let exe = '';
let userSid = '';
let root = '';
const servers: PipeServer[] = [];

beforeAll(async () => {
  [exe, userSid] = await Promise.all([ensureHookCtlExe(), whoamiSid()]);
  root = await fsp.mkdtemp(path.join(os.tmpdir(), 'escritorio-ctlkey-exe-'));
}, 600_000);

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

afterAll(async () => {
  await fsp.rm(root, { recursive: true, force: true });
});

async function serveWith(key: Uint8Array): Promise<{ server: PipeServer; calls: PendingCall[] }> {
  const calls: PendingCall[] = [];
  const server = await startPipeServer({
    pipeName: uniqueTestPipeName(),
    key,
    onCall: (call) => {
      calls.push(call);
      call.respond({ action: 'none' });
    },
  });
  servers.push(server);
  return { server, calls };
}

describe(
  'real exe vs a key written by the real ctl-key (label applied)',
  { timeout: 120_000 },
  () => {
    it('created key: the label is on disk and the Medium client authenticates (action-none)', async () => {
      const dataDir = path.join(root, 'created');
      const { key, status } = await loadOrCreateCtlKey({ dataDir, userSid, sealer: null });
      expect(status).toBe('created');
      const keyFile = path.join(dataDir, 'ctl.key');
      expect(await readSddlByIcacls(keyFile)).toMatch(
        /^D:P[A-Z]*\(A;;FA;;;S-1-5-21-[\d-]+\)S:[A-Z]*\(ML;;NWNR;;;ME\)$/,
      );
      const { server, calls } = await serveWith(new Uint8Array(key));
      const session = testSessionId();
      const r = await runHookCtl(exe, {
        pipeName: server.pipeName,
        keyFile,
        allow: [currentImage()],
        payload: makePreToolUsePayload({ session_id: session, tool_name: 'Read' }),
        connectMs: 500,
        handshakeMs: 5_000,
      });
      expect(r).toMatchObject({ stdout: '', trace: 'action-none', exitCode: 0 });
      expect(calls).toHaveLength(1);
      expect(calls[0]?.request.session_id).toBe(session);
    });

    it('a legacy key relabeled on load still authenticates, and a wrong key is refused (control)', async () => {
      const dataDir = path.join(root, 'legacy');
      await fsp.mkdir(dataDir, { recursive: true });
      const keyFile = path.join(dataDir, 'ctl.key');
      const legacy = Buffer.alloc(32, 0x42);
      await fsp.writeFile(keyFile, legacy);
      const loaded = await loadOrCreateCtlKey({ dataDir, userSid, sealer: null });
      expect(Buffer.compare(loaded.key, legacy)).toBe(0);
      expect(await readSddlByIcacls(keyFile)).toMatch(/\(ML;;NWNR;;;ME\)$/);

      const good = await serveWith(new Uint8Array(legacy));
      const ok = await runHookCtl(exe, {
        pipeName: good.server.pipeName,
        keyFile,
        allow: [currentImage()],
        payload: makePreToolUsePayload({ session_id: testSessionId() }),
        connectMs: 500,
        handshakeMs: 5_000,
      });
      expect(ok).toMatchObject({ trace: 'action-none', exitCode: 0 });

      // Same labeled key file, server with another key: the HMAC fails, so the success above was real.
      const bad = await serveWith(new Uint8Array(32).fill(0x43));
      const refused = await runHookCtl(exe, {
        pipeName: bad.server.pipeName,
        keyFile,
        allow: [currentImage()],
        payload: makePreToolUsePayload({ session_id: testSessionId() }),
        connectMs: 500,
        handshakeMs: 5_000,
      });
      expect(refused.trace).toBe('server-hmac-mismatch');
      expect(bad.calls).toHaveLength(0);
    });
  },
);
