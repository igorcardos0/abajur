import { describe, expect, it } from 'vitest';

import { getCurrentUserSid, isValidSid, parseWhoamiSid, USER_SID_PATTERN } from './user-sid.ts';

describe('SID format', () => {
  it.each([
    'S-1-5-21-1004336348-1177238915-682003330-1001',
    'S-1-5-21-0-0-0-500',
    'S-1-5-18',
    'S-1-5-32-544',
    'S-1-12-1-1-2-3-4',
  ])('accepts %s', (sid) => {
    expect(isValidSid(sid)).toBe(true);
  });

  it.each([
    '',
    'S-1',
    'S-1-',
    's-1-5-18',
    'S-2-5-18',
    'S-1-5-21-1-2-3-1001\n',
    ' S-1-5-18',
    'S-1-5-21-1-2-3-1001-',
    'S-1-5-21-1-2-3-abc',
    'S-1-5-21-1-2-3-1001"',
    'S-1-5-21-1-2-3-1001;D:(A;;FA;;;WD)',
    'S-1-5' + '-1'.repeat(16),
    'S-1-5-12345678901',
  ])('rejects %j', (sid) => {
    expect(isValidSid(sid)).toBe(false);
  });

  it('distinguishes user account SIDs', () => {
    expect(USER_SID_PATTERN.test('S-1-5-21-1-2-3-1001')).toBe(true);
    expect(USER_SID_PATTERN.test('S-1-5-18')).toBe(false);
    expect(USER_SID_PATTERN.test('S-1-5-21-1-2-1001')).toBe(false);
  });
});

describe('parseWhoamiSid', () => {
  it('reads the SID from the CSV line in any locale', () => {
    expect(parseWhoamiSid('"desktop-x\\igor","S-1-5-21-1-2-3-1001"\r\n')).toBe(
      'S-1-5-21-1-2-3-1001',
    );
    expect(parseWhoamiSid('"DOMÍNIO\\usuário ç","S-1-5-21-9-8-7-1105"')).toBe(
      'S-1-5-21-9-8-7-1105',
    );
  });

  it.each([
    '',
    'ERRO: Argumento inválido',
    '"x\\y","S-1-5-21-1-2-3-1001","extra"',
    '"x\\y","S-1-5-21-1-2-3-"',
    'S-1-5-21-1-2-3-1001',
    '"x\\y","S-1-5-21-1-2-3-1001"\n"a\\b","S-1-5-21-1-2-3-1002"',
  ])('rejects %j', (out) => {
    expect(parseWhoamiSid(out)).toBeNull();
  });
});

describe('getCurrentUserSid', () => {
  it('returns the SID of this process user, cached', async () => {
    const sid = await getCurrentUserSid();
    expect(isValidSid(sid)).toBe(true);
    expect(sid.startsWith('S-1-5-')).toBe(true);
    const again = getCurrentUserSid();
    expect(await again).toBe(sid);
    expect(getCurrentUserSid()).toBe(again);
  });
});
