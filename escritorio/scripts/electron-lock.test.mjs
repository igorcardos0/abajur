// Tests of scripts/electron-lock.mjs (QA-306). Run with `pnpm test:scripts`. No Electron involved.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import { EXIT_WAIT_TIMEOUT, readOwner, release, runLocked, tryAcquire } from './electron-lock.mjs';

/** @type {string[]} */
const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});
const lockPath = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'electron-lock-'));
  tempDirs.push(dir);
  return path.join(dir, 'lock');
};
/**
 * @param {number} pid
 * @param {string} [owner]
 */
const me = (pid, owner = 'a') => ({ pid, owner, command: 'cmd' });

describe('tryAcquire', () => {
  test('the second taker is refused while the owner is alive', () => {
    const lock = lockPath();
    assert.deepEqual(
      tryAcquire(lock, me(1111), () => true),
      { acquired: true },
    );
    const second = tryAcquire(lock, me(2222, 'b'), () => true);
    assert.equal(second.acquired, false);
    assert.equal(second.acquired === false && second.holder.owner, 'a');
  });

  test('a lock whose owner died is taken over', () => {
    const lock = lockPath();
    tryAcquire(lock, me(1111), () => true);
    assert.deepEqual(
      tryAcquire(lock, me(2222, 'b'), () => false),
      { acquired: true },
    );
    assert.equal(readOwner(lock)?.pid, 2222);
  });

  test('only the owner releases', () => {
    const lock = lockPath();
    tryAcquire(lock, me(1111), () => true);
    release(lock, 9999);
    assert.equal(existsSync(lock), true);
    release(lock, 1111);
    assert.equal(existsSync(lock), false);
  });
});

describe('runLocked', () => {
  test('runs the command, returns its exit code and frees the lock', async () => {
    const lock = lockPath();
    const code = await runLocked([process.execPath, '-e', 'process.exit(7)'], {
      wait: 5,
      owner: 't',
      lockDir: lock,
    });
    assert.equal(code, 7);
    assert.equal(existsSync(lock), false);
  });

  test('gives up with 75 when somebody alive holds the lock', async () => {
    const lock = lockPath();
    tryAcquire(lock, me(process.pid, 'other'));
    const code = await runLocked([process.execPath, '-e', '0'], {
      wait: 0,
      owner: 't',
      lockDir: lock,
    });
    assert.equal(code, EXIT_WAIT_TIMEOUT);
    assert.equal(readOwner(lock)?.owner, 'other');
  });
});
