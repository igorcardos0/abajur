// SR-012 against the REAL Windows DACL (icacls on temporary folders, no window): protected folder → `ok`; the
// threat-model scenario `icacls <dir> /grant *S-1-5-32-545:R` → `broad`; the guard policy and its findings.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  BROAD_SIDS,
  checkDataDirAcl,
  createDataAclGuard,
  getDataAclFindings,
  inspectDataDir,
  protectDataDir,
  resetDataAclFindings,
} from './data-acl.ts';
import { parseSddl, readSddlByIcacls, type SddlAcl } from './win-security.ts';

const SYSTEM32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');

function run(exe: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      exe,
      args,
      { windowsHide: true, timeout: 20_000, encoding: 'utf8' },
      (error, stdout) => {
        if (error) reject(new Error('exec failed'));
        else resolve(stdout);
      },
    );
  });
}

const icacls = (args: string[]) => run(path.join(SYSTEM32, 'icacls.exe'), args);

let userSid = '';
beforeAll(async () => {
  const out = await run(path.join(SYSTEM32, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh']);
  userSid = /"(S-1-[\d-]+)"$/.exec(out.trim())?.[1] ?? '';
  expect(userSid).toMatch(/^S-1-5-21-/);
});

const dirs: string[] = [];
let dir = '';
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-dacl-'));
  dirs.push(dir);
  resetDataAclFindings();
});
afterEach(() => {
  for (const d of dirs.splice(0))
    fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

async function daclOf(target: string): Promise<SddlAcl> {
  const sddl = await readSddlByIcacls(target);
  const dacl = sddl === null ? undefined : parseSddl(sddl)?.dacl;
  if (dacl === undefined || dacl === 'null') throw new Error('no DACL');
  return dacl;
}

/** Exactly user, SYSTEM and Administrators, explicit (no ID), (OI)(CI) full control, protected. */
async function expectProtected(target: string): Promise<void> {
  const dacl = await daclOf(target);
  expect(dacl.flags).toContain('P');
  expect(dacl.aces.map((a) => a.sid).sort()).toEqual([userSid, 'S-1-5-18', 'S-1-5-32-544'].sort());
  for (const ace of dacl.aces) {
    expect(ace).toMatchObject({ type: 'A', rights: 'FA' });
    expect(ace.flags).toBe('OICI');
  }
  for (const broad of BROAD_SIDS) expect(dacl.aces.some((a) => a.sid === broad)).toBe(false);
}

describe('SR-012: protectDataDir + checkDataDirAcl (real icacls)', { timeout: 60_000 }, () => {
  it('a folder protected by the app is ok and icacls shows none of the four broad ACEs', async () => {
    expect(await protectDataDir(dir, userSid)).toEqual({ applied: true });
    expect(await checkDataDirAcl(dir)).toEqual({ status: 'ok' });
    await expectProtected(dir);
    // Localized icacls text, too: none of the four broad SIDs is listed by SID or by name.
    const text = await icacls([dir]);
    expect(text).not.toMatch(/S-1-1-0|S-1-5-32-545|S-1-5-11|S-1-5-32-546/);
  });

  it('SR-012 scenario: `icacls <dir> /grant *S-1-5-32-545:R` → broad with that SID', async () => {
    await protectDataDir(dir, userSid);
    await icacls([dir, '/grant', '*S-1-5-32-545:R']);
    expect(await checkDataDirAcl(dir)).toEqual({ status: 'broad', sids: ['S-1-5-32-545'] });
  });

  it.each(BROAD_SIDS)(
    'each broad SID is caught: %s (also as an inherit-only grant)',
    async (sid) => {
      await protectDataDir(dir, userSid);
      await icacls([dir, '/grant', `*${sid}:(OI)(CI)(IO)R`]);
      expect(await checkDataDirAcl(dir)).toEqual({ status: 'broad', sids: [sid] });
    },
  );

  it('protectDataDir fixes a broad folder (the future "fix it" action) and children inherit the DACL', async () => {
    const child = path.join(dir, 'spool');
    fs.mkdirSync(child);
    await icacls([dir, '/grant', '*S-1-1-0:(OI)(CI)R', '*S-1-5-32-546:R']);
    expect(await checkDataDirAcl(child)).toEqual({ status: 'broad', sids: ['S-1-1-0'] });
    expect(await protectDataDir(dir, userSid)).toEqual({ applied: true });
    expect(await checkDataDirAcl(dir)).toEqual({ status: 'ok' });
    expect(await checkDataDirAcl(child)).toEqual({ status: 'ok' });
    // A file created afterwards gets only the three inherited ACEs.
    const file = path.join(child, 'later.jsonl');
    fs.writeFileSync(file, '{}\n');
    const dacl = await daclOf(file);
    expect(dacl.aces.map((a) => a.sid).sort()).toEqual(
      [userSid, 'S-1-5-18', 'S-1-5-32-544'].sort(),
    );
  });

  it('removes any other explicit trustee too (the DACL ends with only the three)', async () => {
    await icacls([dir, '/grant', '*S-1-5-4:R']); // INTERACTIVE: not one of the four, still not allowed
    expect(await protectDataDir(dir, userSid)).toEqual({ applied: true });
    await expectProtected(dir);
  });

  it('the protected folder stays writable, readable and removable by the user (same token as the hook)', async () => {
    await protectDataDir(dir, userSid);
    const day = path.join(dir, '2026-10-28');
    fs.mkdirSync(day);
    fs.appendFileSync(path.join(day, 's.jsonl'), 'a\n');
    fs.appendFileSync(path.join(day, 's.jsonl'), 'b\n');
    expect(fs.readFileSync(path.join(day, 's.jsonl'), 'utf8')).toBe('a\nb\n');
    fs.rmSync(day, { recursive: true });
  });

  it('unknown: a missing folder; protect refuses an invalid SID or path without running icacls', async () => {
    expect(await checkDataDirAcl(path.join(dir, 'missing'))).toEqual({ status: 'unknown' });
    expect(await protectDataDir(dir, 'S-1-5-21-1 /grant Everyone:F')).toEqual({
      applied: false,
      code: 'sid_invalid',
    });
    expect(await protectDataDir('relative\\dir', userSid)).toEqual({
      applied: false,
      code: 'path_invalid',
    });
    expect(await protectDataDir(path.join(dir, 'missing'), userSid)).toEqual({
      applied: false,
      code: 'read_failed',
    });
    expect(await protectDataDir(dir, userSid, { systemRoot: 'nope' })).toEqual({
      applied: false,
      code: 'system_root_missing',
    });
    // The folder itself was never touched.
    expect((await inspectDataDir(dir)).protected).toBe(false);
  });
});

describe('SR-012: the guard policy', { timeout: 60_000 }, () => {
  it('protects an unprotected ok folder, then leaves it alone; findings carry the role only', async () => {
    const warnings: string[] = [];
    let sidCalls = 0;
    const guard = createDataAclGuard({
      getUserSid: () => {
        sidCalls += 1;
        return Promise.resolve(userSid);
      },
      now: () => 42,
    });
    const spool = path.join(dir, 'spool');
    fs.mkdirSync(spool);
    const first = await guard.secure(
      [
        { role: 'root', path: dir },
        { role: 'spool', path: spool },
      ],
      (c) => warnings.push(c),
    );
    expect(first).toEqual([
      { role: 'root', status: 'ok', protected: true, checkedAt: 42 },
      { role: 'spool', status: 'ok', protected: true, checkedAt: 42 },
    ]);
    expect(warnings).toEqual([]);
    await expectProtected(dir);
    await expectProtected(spool);
    expect(sidCalls).toBe(2);
    // Second opening: already protected, nothing to change, no SID lookup.
    await guard.secure([{ role: 'root', path: dir }]);
    expect(sidCalls).toBe(2);
    expect(getDataAclFindings()).toEqual(first);
    expect(JSON.stringify(getDataAclFindings())).not.toContain(dir);
  });

  it('a broad folder is reported (data_acl_broad) and NOT changed behind the user', async () => {
    const warnings: string[] = [];
    await icacls([dir, '/grant', '*S-1-5-32-545:R']);
    const before = await readSddlByIcacls(dir);
    const guard = createDataAclGuard({ getUserSid: () => Promise.resolve(userSid) });
    const [finding] = await guard.secure([{ role: 'secrets', path: dir }], (c) => warnings.push(c));
    expect(finding).toMatchObject({
      role: 'secrets',
      status: 'broad',
      sids: ['S-1-5-32-545'],
      protected: false,
    });
    expect(warnings).toEqual(['data_acl_broad']);
    expect(await readSddlByIcacls(dir)).toBe(before);
    expect(getDataAclFindings()).toEqual([finding]);
  });

  it('unknown folder and a failing SID lookup are codes, never exceptions', async () => {
    const warnings: string[] = [];
    const guard = createDataAclGuard({
      getUserSid: () => Promise.reject(new Error('whoami failed')),
    });
    const out = await guard.secure(
      [
        { role: 'root', path: dir },
        { role: 'spool', path: path.join(dir, 'missing') },
      ],
      (c) => warnings.push(c),
    );
    expect(out.map((f) => [f.role, f.status, f.protected])).toEqual([
      ['root', 'ok', false],
      ['spool', 'unknown', false],
    ]);
    expect(warnings).toEqual(['data_acl_protect_failed', 'data_acl_unknown']);
  });
});
