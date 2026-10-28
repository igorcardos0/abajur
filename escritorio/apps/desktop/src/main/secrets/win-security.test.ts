// SDDL parser and the icacls reader (O2-BE-03d.2). Real icacls on temporary folders; no window.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import { isSafeTarget, labelPolicy, parseSddl, readSddlByIcacls } from './win-security.ts';

const ICACLS = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe');

function icacls(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(ICACLS, args, { windowsHide: true, timeout: 20_000 }, (error) => {
      if (error) reject(new Error('icacls failed'));
      else resolve();
    });
  });
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escritorio-sddl-'));
  dirs.push(dir);
  return dir;
}

describe('parseSddl', () => {
  it('reads owner, DACL with flags and the mandatory label, resolving aliases', () => {
    const parsed = parseSddl(
      'O:S-1-5-21-1-2-3-1001D:PAI(A;OICI;FA;;;S-1-5-21-1-2-3-1001)(A;ID;FA;;;SY)(D;;FW;;;BU)S:AI(ML;;NWNR;;;ME)',
    );
    expect(parsed).toEqual({
      owner: 'S-1-5-21-1-2-3-1001',
      dacl: {
        flags: 'PAI',
        aces: [
          { type: 'A', flags: 'OICI', rights: 'FA', sid: 'S-1-5-21-1-2-3-1001' },
          { type: 'A', flags: 'ID', rights: 'FA', sid: 'S-1-5-18' },
          { type: 'D', flags: '', rights: 'FW', sid: 'S-1-5-32-545' },
        ],
      },
      sacl: { flags: 'AI', aces: [{ type: 'ML', flags: '', rights: 'NWNR', sid: 'S-1-16-8192' }] },
    });
  });

  it('maps the four SR-012 broad aliases and keeps an unknown alias as null', () => {
    const parsed = parseSddl('D:(A;;FR;;;WD)(A;;FR;;;BU)(A;;FR;;;AU)(A;;FR;;;BG)(A;;FR;;;LA)');
    const dacl = parsed?.dacl;
    expect(dacl !== undefined && dacl !== 'null' ? dacl.aces.map((a) => a.sid) : null).toEqual([
      'S-1-1-0',
      'S-1-5-32-545',
      'S-1-5-11',
      'S-1-5-32-546',
      null,
    ]);
  });

  it('D:NO_ACCESS_CONTROL is a NULL DACL', () => {
    expect(parseSddl('D:NO_ACCESS_CONTROL')).toEqual({ dacl: 'null' });
  });

  it('accepts hex rights and conditional ACEs', () => {
    const parsed = parseSddl('D:(A;;0x1200a9;;;SY)(XA;;FA;;;WD;(Member_of {SID(BA)}))');
    const dacl = parsed?.dacl;
    expect(
      dacl !== undefined && dacl !== 'null' ? dacl.aces.map((a) => [a.type, a.sid]) : null,
    ).toEqual([
      ['A', 'S-1-5-18'],
      ['XA', 'S-1-1-0'],
    ]);
  });

  it.each([
    '',
    'garbage',
    'D:(A;;FA;;;S-1-5-18',
    'D:(A;;FA;;)',
    'D:(A;;FA;;;s-1-5-18)',
    'D:(A;;FA;;;S-1-5-18)D:(A;;FA;;;SY)',
    'D:XX(A;;FA;;;SY)',
    'D:(A;;FA;;;SY) ',
    'X:(A;;FA;;;SY)',
    'D:(A;;FA;;;SY))',
    'O:not-a-sid',
  ])('rejects %j', (text) => {
    expect(parseSddl(text)).toBeNull();
  });

  it('property: any rendered DACL parses back to the same ACEs', () => {
    const sid = fc.oneof(
      fc.constantFrom('SY', 'BA', 'BU', 'WD', 'AU', 'BG', 'ME'),
      fc
        .array(fc.integer({ min: 0, max: 4_294_967_295 }), { minLength: 1, maxLength: 6 })
        .map((subs) => `S-1-5-${subs.join('-')}`),
    );
    const ace = fc.record({
      type: fc.constantFrom('A', 'D', 'OA', 'ML'),
      flags: fc.subarray(['OI', 'CI', 'IO', 'ID', 'NP']).map((f) => f.join('')),
      rights: fc.constantFrom('FA', 'FR', 'FW', 'NWNR', '0x1200a9'),
      sid,
    });
    fc.assert(
      fc.property(
        fc.constantFrom('', 'P', 'PAI', 'AI'),
        fc.array(ace, { maxLength: 8 }),
        (flags, aces) => {
          const text = `D:${flags}${aces.map((a) => `(${a.type};${a.flags};${a.rights};;;${a.sid})`).join('')}`;
          const parsed = parseSddl(text);
          const dacl = parsed?.dacl;
          expect(dacl).not.toBe('null');
          if (dacl === undefined || dacl === 'null') return;
          expect(dacl.flags).toBe(flags);
          expect(dacl.aces.map((a) => [a.type, a.flags, a.rights])).toEqual(
            aces.map((a) => [a.type, a.flags, a.rights]),
          );
          for (const parsedAce of dacl.aces) expect(parsedAce.sid).toMatch(/^S-1-/);
        },
      ),
    );
  });

  it('property: never throws on arbitrary text', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (text) => {
        parseSddl(text);
      }),
    );
  });
});

describe('labelPolicy', () => {
  it.each([
    ['NW', { noWriteUp: true, noReadUp: false, noExecuteUp: false }],
    ['NWNR', { noWriteUp: true, noReadUp: true, noExecuteUp: false }],
    ['NRNWNX', { noWriteUp: true, noReadUp: true, noExecuteUp: true }],
    ['0x3', { noWriteUp: true, noReadUp: true, noExecuteUp: false }],
  ])('%s', (rights, expected) => {
    expect(labelPolicy(rights)).toEqual(expected);
  });

  it.each(['FA', '0x8', 'NWXX', ''])('rejects %s', (rights) => {
    expect(labelPolicy(rights)).toBeNull();
  });
});

describe('isSafeTarget', () => {
  it.each(['C:\\x\\y', 'D:\\Escritorio\\spool'])('accepts %s', (p) => {
    expect(isSafeTarget(p)).toBe(true);
  });
  it.each([
    'relative\\x',
    '\\\\server\\share\\x',
    'C:\\a\\..\\b',
    'C:\\a\nb',
    'C:\\a"b',
    'C:\\*',
    '/grant',
  ])('rejects %j', (p) => {
    expect(isSafeTarget(p)).toBe(false);
  });
});

describe('readSddlByIcacls (real icacls)', () => {
  it('reads the DACL of a folder and of a file, with the label once one is set', async () => {
    const dir = tempDir();
    const file = path.join(dir, 'f.bin');
    fs.writeFileSync(file, 'x');
    const dirSddl = await readSddlByIcacls(dir);
    expect(dirSddl).toMatch(/^D:/);
    await icacls([file, '/setintegritylevel', 'M']);
    const fileSddl = await readSddlByIcacls(file);
    expect(fileSddl).toMatch(/S:[A-Z]*\(ML;;NW;;;ME\)$/);
  });

  it('null for a missing target, a relative path or a bad SystemRoot', async () => {
    const dir = tempDir();
    expect(await readSddlByIcacls(path.join(dir, 'missing'))).toBeNull();
    expect(await readSddlByIcacls(dir, { systemRoot: 'relative' })).toBeNull();
    expect(await readSddlByIcacls(dir, { systemRoot: path.join(dir, 'nowhere') })).toBeNull();
  });
});
