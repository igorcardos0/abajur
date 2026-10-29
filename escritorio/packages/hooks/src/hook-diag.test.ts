import { mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  archiveHookFailures,
  HOOK_DIAG_READ_LIMIT,
  HOOK_DIAG_ROTATE_BYTES,
  HOOK_FAILURE_REASONS,
  hookDiagFileNames,
  hookFailureReason,
  readHookFailures,
  realHookDiagFs,
  type HookDiagFs,
} from './hook-diag.ts';
import { useTestEnv } from './test-utils/env.ts';

const env = useTestEnv({ withBinaries: false });

const diagDir = (): string => join(env().hooksDir, 'diag');

/** A line exactly as `diag.rs` writes it (the same literal as its `line_format_order_and_size` test). */
function line(code: string, ts = '2026-10-28T21:00:01.123Z', hook = 'observe'): string {
  return `{"schema_version":1,"ts":"${ts}","hook":"${hook}","code":"${code}","version":"0.1.0"}\n`;
}

async function put(name: string, text: string): Promise<void> {
  await mkdir(diagDir(), { recursive: true });
  await writeFile(join(diagDir(), name), text);
}

async function names(): Promise<string[]> {
  return (await readdir(diagDir())).sort();
}

describe('reasons (USO-01 §4)', () => {
  it('the local list is the contract list, in the same order (read from packages/contracts/src/ipc.ts)', async () => {
    const source = await readFile(
      resolve(import.meta.dirname, '../../contracts/src/ipc.ts'),
      'utf8',
    );
    const match = /export const HOOK_FAILURE_REASONS = \[([^\]]*)\] as const;/.exec(source);
    expect(match).not.toBeNull();
    const contract = [...(match?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(contract).toEqual([...HOOK_FAILURE_REASONS]);
  });

  it('maps every raw code of the table and the rest to internal', () => {
    const observe: Record<string, string> = {
      'config-absent': 'config_missing',
      'config-ignored': 'config_invalid',
      'spool-dir-unset': 'config_invalid',
      'spool-reparse': 'spool_redirected',
      'spool-path': 'spool_redirected',
      'spool-dir': 'spool_unwritable',
      'spool-dir-invalid': 'spool_unwritable',
      'spool-open': 'spool_unwritable',
      'spool-write': 'spool_unwritable',
      'spool-sync': 'spool_unwritable',
      'spool-rotate-exhausted': 'spool_full',
      rng: 'internal',
      panic: 'internal',
      deadline: 'internal',
      unknown: 'internal',
      // A code of the other hook is not a reason of this one.
      'server-hmac-mismatch': 'internal',
      constructor: 'internal',
    };
    const ctl: Record<string, string> = {
      'config-absent': 'config_missing',
      'config-ignored': 'config_invalid',
      'pipe-name-invalid': 'config_invalid',
      'server-hmac-mismatch': 'key_mismatch',
      'response-hmac-mismatch': 'key_mismatch',
      'key-unreadable': 'key_unreadable',
      'key-owner-mismatch': 'key_unreadable',
      'key-acl-weak': 'key_unreadable',
      'key-security-query': 'key_unreadable',
      'server-image-not-allowed': 'server_refused',
      'owner-mismatch': 'server_refused',
      'server-token-sid-mismatch': 'server_refused',
      'server-appcontainer': 'server_refused',
      'server-integrity-low': 'server_refused',
      'self-sid': 'internal',
      rng: 'internal',
      hmac: 'internal',
      panic: 'internal',
      'spool-reparse': 'internal',
    };
    for (const [code, reason] of Object.entries(observe)) {
      expect(hookFailureReason('observe', code), code).toBe(reason);
    }
    for (const [code, reason] of Object.entries(ctl)) {
      expect(hookFailureReason('ctl', code), code).toBe(reason);
    }
    expect(hookFailureReason('ctl', '__proto__')).toBe('internal');
  });
});

describe('readHookFailures', () => {
  it('missing folder or empty folder: no failure', async () => {
    expect(await readHookFailures({ diagDir: diagDir() })).toEqual([]);
    await mkdir(diagDir(), { recursive: true });
    expect(await readHookFailures({ diagDir: diagDir() })).toEqual([]);
  });

  it('count, since, lastAt and the reason of the LAST line; observe before ctl', async () => {
    await put(
      'ctl.jsonl',
      line('key-unreadable', '2026-10-28T20:00:00.000Z', 'ctl') +
        line('server-hmac-mismatch', '2026-10-28T20:05:00.000Z', 'ctl'),
    );
    await put(
      'observe.jsonl',
      line('config-absent', '2026-10-28T21:00:00.000Z') +
        // Out of order on purpose (clock moved back): since/lastAt are min/max, the reason is the last line.
        line('spool-dir', '2026-10-28T20:59:00.000Z') +
        line('spool-reparse', '2026-10-28T21:01:00.000Z'),
    );
    expect(await readHookFailures({ diagDir: diagDir() })).toEqual([
      {
        hook: 'observe',
        reason: 'spool_redirected',
        code: 'spool-reparse',
        since: '2026-10-28T20:59:00.000Z',
        lastAt: '2026-10-28T21:01:00.000Z',
        count: 3,
      },
      {
        hook: 'ctl',
        reason: 'key_mismatch',
        code: 'server-hmac-mismatch',
        since: '2026-10-28T20:00:00.000Z',
        lastAt: '2026-10-28T20:05:00.000Z',
        count: 2,
      },
    ]);
  });

  it('the rotated file is read before the active one', async () => {
    await put('observe.1.jsonl', line('spool-open', '2026-10-27T10:00:00.000Z'));
    await put('observe.jsonl', line('config-ignored', '2026-10-28T10:00:00.000Z'));
    const [observe] = await readHookFailures({ diagDir: diagDir() });
    expect(observe).toMatchObject({
      count: 2,
      since: '2026-10-27T10:00:00.000Z',
      code: 'config-ignored',
      reason: 'config_invalid',
    });
    // Only the rotated one (the hook was cut between the rename and the new file): still a failure.
    await put('observe.jsonl', '');
    const [only] = await readHookFailures({ diagDir: diagDir() });
    expect(only).toMatchObject({ count: 1, code: 'spool-open' });
  });

  it('strict parse: anything but the exact line is skipped; a file with no valid line is no failure', async () => {
    const valid = line('spool-dir', '2026-10-28T21:00:00.000Z');
    const invalid = [
      '',
      'garbage',
      '{"schema_version":1}',
      // key order
      '{"ts":"2026-10-28T21:00:01.123Z","schema_version":1,"hook":"observe","code":"spool-dir","version":"0.1.0"}',
      // extra key
      '{"schema_version":1,"ts":"2026-10-28T21:00:01.123Z","hook":"observe","code":"spool-dir","version":"0.1.0","x":1}',
      // other schema
      '{"schema_version":2,"ts":"2026-10-28T21:00:01.123Z","hook":"observe","code":"spool-dir","version":"0.1.0"}',
      // a line of the other hook
      line('spool-dir', '2026-10-28T21:00:01.123Z', 'ctl').trimEnd(),
      // a date that does not exist, no milliseconds, local time
      line('spool-dir', '2026-02-30T21:00:01.123Z').trimEnd(),
      line('spool-dir', '2026-10-28T21:00:01Z').trimEnd(),
      line('spool-dir', '2026-10-28T21:00:01.123+01:00').trimEnd(),
      // code out of [a-z0-9_-]{1,64}
      line('Spool-Dir').trimEnd(),
      line('a'.repeat(65)).trimEnd(),
      line('C:\\\\Users').trimEnd(),
      // spaces, BOM
      ` ${valid.trimEnd()}`,
      `\uFEFF${valid.trimEnd()}`,
      // a half line (the hook killed in the middle of the write) glued to the next one
      `{"schema_version":1,"ts":"2026-10-28T21:00:01.123Z","hook":"obs${valid.trimEnd()}`,
    ];
    await put('observe.jsonl', `${invalid.join('\n')}\n`);
    expect(await readHookFailures({ diagDir: diagDir() })).toEqual([]);
    await put('observe.jsonl', `${invalid.join('\n')}\n${valid}${valid.replace('\n', '\r\n')}`);
    const [observe] = await readHookFailures({ diagDir: diagDir() });
    expect(observe?.count).toBe(2);
  });

  it('reads at most 256 KiB + 4 KiB of each file, from the end; the cut first line is dropped', async () => {
    const one = line('spool-dir', '2026-10-28T21:00:00.000Z');
    const total = Math.ceil((HOOK_DIAG_ROTATE_BYTES * 2) / one.length);
    const lines = Array.from({ length: total }, (_, i) =>
      line('spool-dir', new Date(Date.UTC(2026, 9, 28) + i * 1000).toISOString()),
    );
    await put('observe.jsonl', lines.join(''));
    const asked: number[] = [];
    const fs: HookDiagFs = {
      ...realHookDiagFs,
      readTail: (path, max) => {
        asked.push(max);
        return realHookDiagFs.readTail(path, max);
      },
    };
    const [observe] = await readHookFailures({ diagDir: diagDir(), fs });
    expect(asked).toEqual([HOOK_DIAG_READ_LIMIT]);
    const fit = Math.floor(HOOK_DIAG_READ_LIMIT / one.length);
    expect(observe?.count).toBeGreaterThanOrEqual(fit - 1);
    expect(observe?.count).toBeLessThanOrEqual(fit);
    expect(observe?.lastAt).toBe(
      new Date(Date.UTC(2026, 9, 28) + (total - 1) * 1000).toISOString(),
    );
  });

  it('a folder that is a junction is not read (SEC-016), nor a file that is a link', async () => {
    const outside = join(env().root, 'outside');
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'observe.jsonl'), line('spool-dir'));
    await mkdir(env().hooksDir, { recursive: true });
    await symlink(outside, diagDir(), 'junction');
    expect(await readHookFailures({ diagDir: diagDir() })).toEqual([]);
    // Without Windows links: the same answer through a fake lstat.
    await put('ctl.jsonl', line('rng', undefined, 'ctl'));
    const fakeLink = async (path: string) => {
      const real = await stat(path);
      return {
        isSymbolicLink: () => path.endsWith('ctl.jsonl'),
        isDirectory: () => real.isDirectory(),
        isFile: () => real.isFile(),
      };
    };
    expect(await readHookFailures({ diagDir: outside, lstat: fakeLink })).toMatchObject([
      { hook: 'observe' },
    ]);
  });

  it('never throws: an unreadable file or a failing lstat read as no failure', async () => {
    await put('observe.jsonl', line('spool-dir'));
    const broken: HookDiagFs = {
      ...realHookDiagFs,
      readTail: () => Promise.reject(new Error('EBUSY')),
    };
    expect(await readHookFailures({ diagDir: diagDir(), fs: broken })).toEqual([]);
    expect(
      await readHookFailures({
        diagDir: diagDir(),
        lstat: () => Promise.reject(Object.assign(new Error('EPERM'), { code: 'EPERM' })),
      }),
    ).toEqual([]);
  });
});

describe('archiveHookFailures (the "clear on success" of diag.rs)', () => {
  it('active -> resolved (replaced), rotated deleted; only rotated -> resolved; nothing -> nothing', async () => {
    await put('observe.jsonl', line('spool-dir'));
    await put('observe.1.jsonl', line('spool-open'));
    await put('observe.resolved.jsonl', line('old'));
    await put('ctl.1.jsonl', line('rng', undefined, 'ctl'));
    expect(await archiveHookFailures({ diagDir: diagDir() })).toEqual(['observe', 'ctl']);
    expect(await names()).toEqual(['ctl.resolved.jsonl', 'observe.resolved.jsonl']);
    expect(await readFile(join(diagDir(), 'observe.resolved.jsonl'), 'utf8')).toBe(
      line('spool-dir'),
    );
    expect(await readHookFailures({ diagDir: diagDir() })).toEqual([]);
    expect(await archiveHookFailures({ diagDir: diagDir() })).toEqual([]);
    expect(await names()).toEqual(['ctl.resolved.jsonl', 'observe.resolved.jsonl']);
    expect(await archiveHookFailures({ diagDir: join(env().root, 'nowhere') })).toEqual([]);
  });

  it('a junction folder is left alone; a failing rename does not throw', async () => {
    const outside = join(env().root, 'outside');
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, 'observe.jsonl'), line('spool-dir'));
    await mkdir(env().hooksDir, { recursive: true });
    await symlink(outside, diagDir(), 'junction');
    expect(await archiveHookFailures({ diagDir: diagDir() })).toEqual([]);
    expect(await readdir(outside)).toEqual(['observe.jsonl']);

    const real = join(env().root, 'real-diag');
    await mkdir(real);
    await writeFile(join(real, 'ctl.jsonl'), line('rng', undefined, 'ctl'));
    const failing: HookDiagFs = {
      ...realHookDiagFs,
      rename: () => Promise.reject(new Error('EBUSY')),
    };
    expect(await archiveHookFailures({ diagDir: real, fs: failing })).toEqual([]);
    expect(await readdir(real)).toEqual(['ctl.jsonl']);
  });

  it('file names', () => {
    expect(hookDiagFileNames('ctl')).toEqual({
      active: 'ctl.jsonl',
      rotated: 'ctl.1.jsonl',
      resolved: 'ctl.resolved.jsonl',
    });
  });
});
