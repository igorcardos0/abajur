// SEC-058: the smoke in --dev starts its own `next dev` and trusts only that child (scripts/lib/dev-renderer.ts).
import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

import { describe, expect, it } from 'vitest';

import { startOwnedNextDev } from '../../scripts/lib/dev-renderer.ts';
import { readListenerPids } from '../../scripts/lib/port-owner.ts';

function fakeChild(): ChildProcess {
  // No pid: stop() never calls taskkill in these tests.
  return new EventEmitter() as unknown as ChildProcess;
}

describe('startOwnedNextDev', () => {
  it('refuses a port already in use, without starting anything', async () => {
    let spawned = false;
    await expect(
      startOwnedNextDev('http://127.0.0.1:3417', {
        readPids: () => Promise.resolve([4242]),
        spawnNext: () => {
          spawned = true;
          return fakeChild();
        },
      }),
    ).rejects.toThrow(/already in use \(pid 4242\).*SEC-058/);
    expect(spawned).toBe(false);
  });

  it('returns the verified listener only after the owner check', async () => {
    const owned = await startOwnedNextDev('http://127.0.0.1:3417', {
      readPids: () => Promise.resolve([]),
      spawnNext: fakeChild,
      answers: () => Promise.resolve(true),
      assertOwner: () => Promise.resolve([502]),
    });
    expect(owned.verifiedPids).toEqual([502]);
  });

  it('fails (and stops the child) when the owner check fails', async () => {
    await expect(
      startOwnedNextDev('http://127.0.0.1:3417', {
        readPids: () => Promise.resolve([]),
        spawnNext: fakeChild,
        answers: () => Promise.resolve(true),
        assertOwner: () => Promise.reject(new Error('servidor de dev não reconhecido')),
      }),
    ).rejects.toThrow(/não reconhecido/);
  });

  it('fails when next dev exits before answering', async () => {
    const child = fakeChild();
    setTimeout(() => child.emit('exit', 1), 10);
    await expect(
      startOwnedNextDev('http://127.0.0.1:3417', {
        readPids: () => Promise.resolve([]),
        spawnNext: () => child,
        answers: () => Promise.resolve(false),
      }),
    ).rejects.toThrow(/exited before answering/);
  });
});

describe.skipIf(process.platform !== 'win32')('readListenerPids with the real netstat', () => {
  it('finds this process listening on an ephemeral port', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    try {
      expect(await readListenerPids(port)).toEqual([process.pid]);
    } finally {
      server.close();
    }
  });
});
