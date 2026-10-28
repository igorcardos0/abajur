import { readFile, stat, writeFile } from 'node:fs/promises';

import { describe, expect, it, vi } from 'vitest';

import { HooksInstallError } from './errors.ts';
import { realFs, type FsOps } from './fs-ops.ts';
import { install } from './installer.ts';
import type { JsonObject } from './json.ts';
import type * as MergeModule from './merge.ts';
import { LF2, formatJson } from './test-utils/format.ts';
import { errno, useInstallFixture } from './test-utils/install-fixture.ts';

/**
 * Rollback of the installer (SR-019). The branches here run only when the bytes read back ARE the bytes we wrote
 * (same SHA-256) and still break an invariant, i.e. when the merge itself is wrong. The real merge never does that,
 * so these tests replace `mergeInstall` with one that tampers with its result; everything else is real (real files in
 * a temporary folder, real backup, real atomic write, real verification).
 */

const tamper = vi.hoisted(
  (): { apply: ((merged: JsonObject) => JsonObject) | undefined; failWith: Error | undefined } => ({
    apply: undefined,
    failWith: undefined,
  }),
);

vi.mock('./merge.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof MergeModule>();
  return {
    ...actual,
    mergeInstall: (...args: Parameters<typeof actual.mergeInstall>) => {
      if (tamper.failWith !== undefined) throw tamper.failWith;
      const merged = actual.mergeInstall(...args);
      return tamper.apply === undefined ? merged : tamper.apply(merged);
    },
  };
});

const fixture = useInstallFixture();
const { env, base } = fixture;

const ORIGINAL = {
  permissions: { deny: ['Bash(rm:*)'] },
  model: 'user-model',
};

async function failure(promise: Promise<unknown>): Promise<HooksInstallError> {
  const error = await promise.then(
    () => undefined,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(HooksInstallError);
  return error as HooksInstallError;
}

/** Fails every rename onto the settings file after the first one (the restore cannot put the backup back). */
function failingRestoreFs(settingsPath: string): FsOps {
  let renamed = false;
  return {
    ...realFs,
    rename: async (from, to) => {
      if (renamed && to === settingsPath) throw errno('EPERM');
      await realFs.rename(from, to);
      if (to === settingsPath) renamed = true;
    },
  };
}

describe('rollback of a write whose verification fails (our own bytes)', () => {
  it('protected keys changed by the merge: the previous file is restored byte for byte', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    tamper.apply = (merged) => ({ ...merged, permissions: { deny: [] } });
    try {
      const error = await failure(install(base()));
      expect(error.code).toBe('POST_WRITE_VERIFICATION_FAILED');
      expect(error.message).toContain('(protected keys changed)');
      expect(error.message).toContain(
        `the previous file was restored from ${error.backupPath ?? ''}`,
      );
      expect(error.backupPath).toBeDefined();
      expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
      expect(Buffer.compare(await readFile(error.backupPath ?? ''), original)).toBe(0);
    } finally {
      tamper.apply = undefined;
    }
  });

  it('another preference changed by the merge: restored too', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    tamper.apply = (merged) => ({ ...merged, model: 'changed-by-bug' });
    try {
      const error = await failure(install(base()));
      expect(error.code).toBe('POST_WRITE_VERIFICATION_FAILED');
      expect(error.message).toContain('(the rest of the file is not equal to the previous one)');
      expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
    } finally {
      tamper.apply = undefined;
    }
  });

  it('there was no previous file: the file we created is removed again', async () => {
    const e = env();
    tamper.apply = (merged) => ({ ...merged, permissions: { allow: ['Read'] } });
    try {
      const error = await failure(install(base()));
      expect(error.code).toBe('POST_WRITE_VERIFICATION_FAILED');
      expect(error.backupPath).toBeUndefined();
      expect(error.message).not.toContain('restored from');
      await expect(stat(e.settingsPath)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      tamper.apply = undefined;
    }
  });

  it('the backup cannot be put back: ROLLBACK_FAILED says where the backup is', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    tamper.apply = (merged) => ({ ...merged, permissions: { deny: [] } });
    try {
      const error = await failure(install({ ...base(), fs: failingRestoreFs(e.settingsPath) }));
      expect(error.code).toBe('ROLLBACK_FAILED');
      expect(error.message).toContain('(protected keys changed)');
      expect(error.message).toContain('could not be restored');
      expect(error.message).toContain(`the backup is at ${error.backupPath ?? ''}`);
      expect(error.cause).toBeInstanceOf(HooksInstallError);
      // The backup is the way out: it still holds the previous file, byte for byte.
      expect(Buffer.compare(await readFile(error.backupPath ?? ''), original)).toBe(0);
    } finally {
      tamper.apply = undefined;
    }
  });

  it('the file we created cannot be removed: ROLLBACK_FAILED says there was no previous file', async () => {
    const e = env();
    tamper.apply = (merged) => ({ ...merged, permissions: { allow: ['Read'] } });
    const fs: FsOps = {
      ...realFs,
      unlink: (path) =>
        path === e.settingsPath ? Promise.reject(errno('EPERM')) : realFs.unlink(path),
    };
    try {
      const error = await failure(install({ ...base(), fs }));
      expect(error.code).toBe('ROLLBACK_FAILED');
      expect(error.message).toContain('there was no previous file');
      expect(error.backupPath).toBeUndefined();
    } finally {
      tamper.apply = undefined;
    }
  });
});

describe('errors of the merge', () => {
  it('an error that already names a path keeps it', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    const own = new HooksInstallError('SETTINGS_HOOKS_SHAPE_INVALID', 'with its own path', {
      path: 'C:\\somewhere\\else.json',
    });
    tamper.failWith = own;
    try {
      const error = await failure(install(base()));
      expect(error).toBe(own);
      expect(error.path).toBe('C:\\somewhere\\else.json');
      expect(error.message).toBe('with its own path');
    } finally {
      tamper.failWith = undefined;
    }
    expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
  });

  it('an error that is not a HooksInstallError passes through unchanged', async () => {
    const e = env();
    const original = formatJson(ORIGINAL, LF2);
    await writeFile(e.settingsPath, original);
    const bug = new TypeError('a bug in the merge');
    tamper.failWith = bug;
    try {
      await expect(install(base())).rejects.toBe(bug);
    } finally {
      tamper.failWith = undefined;
    }
    expect(Buffer.compare(await readFile(e.settingsPath), original)).toBe(0);
  });
});
