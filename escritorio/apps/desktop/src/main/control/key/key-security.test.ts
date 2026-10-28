// The read-back verdict of the key file (pure) and the parse of the PowerShell output. The real Windows path is covered
// by ctl-key.test.ts and ctl-key.exe.test.ts.
import { describe, expect, it } from 'vitest';

import { parseApplyOutput, verifyKeySecurity } from './key-security.ts';

const USER = 'S-1-5-21-111-222-333-1001';
const GOOD = `D:PAI(A;;FA;;;${USER})S:AI(ML;;NWNR;;;ME)`;

describe('verifyKeySecurity', () => {
  it('accepts what the app writes (with and without the owner read)', () => {
    expect(verifyKeySecurity({ owner: USER, sddl: GOOD }, USER)).toBe('ok');
    expect(verifyKeySecurity({ owner: null, sddl: GOOD }, USER)).toBe('ok');
    // SYSTEM/Administrators and deny ACEs are tolerated, like the client does.
    expect(
      verifyKeySecurity(
        {
          owner: USER,
          sddl: `D:P(A;;FA;;;SY)(A;;FA;;;BA)(D;;FW;;;WD)(A;;FA;;;${USER})S:(ML;;0x3;;;S-1-16-8192)`,
        },
        USER,
      ),
    ).toBe('ok');
  });

  it.each([
    ['another owner', { owner: 'S-1-5-32-544', sddl: GOOD }, 'key_owner_mismatch'],
    [
      'inheritance kept',
      { owner: USER, sddl: `D:AI(A;;FA;;;${USER})S:(ML;;NWNR;;;ME)` },
      'key_acl_weak',
    ],
    [
      'Users can read',
      { owner: USER, sddl: `D:P(A;;FA;;;${USER})(A;;FR;;;BU)S:(ML;;NWNR;;;ME)` },
      'key_acl_weak',
    ],
    ['NULL DACL', { owner: USER, sddl: 'D:NO_ACCESS_CONTROLS:(ML;;NWNR;;;ME)' }, 'key_acl_weak'],
    ['object ACE', { owner: USER, sddl: `D:P(OA;;FA;;;${USER})S:(ML;;NWNR;;;ME)` }, 'key_acl_weak'],
    [
      'unknown alias',
      { owner: USER, sddl: `D:P(A;;FA;;;${USER})(A;;FA;;;LA)S:(ML;;NWNR;;;ME)` },
      'key_acl_weak',
    ],
    [
      'user only inherit-only',
      { owner: USER, sddl: `D:P(A;IO;FA;;;${USER})S:(ML;;NWNR;;;ME)` },
      'key_acl_weak',
    ],
    ['no label', { owner: USER, sddl: `D:P(A;;FA;;;${USER})` }, 'key_label_failed'],
    [
      'label without NR',
      { owner: USER, sddl: `D:P(A;;FA;;;${USER})S:(ML;;NW;;;ME)` },
      'key_label_failed',
    ],
    [
      'label Low',
      { owner: USER, sddl: `D:P(A;;FA;;;${USER})S:(ML;;NWNR;;;LW)` },
      'key_label_failed',
    ],
    [
      'label High (locks the Medium client out)',
      { owner: USER, sddl: `D:P(A;;FA;;;${USER})S:(ML;;NWNR;;;HI)` },
      'key_label_failed',
    ],
    [
      'two labels',
      { owner: USER, sddl: `D:P(A;;FA;;;${USER})S:(ML;;NWNR;;;ME)(ML;;NW;;;LW)` },
      'key_label_failed',
    ],
    ['garbage', { owner: USER, sddl: 'not sddl' }, 'key_label_failed'],
  ] as const)('%s → %s', (_name, security, verdict) => {
    expect(verifyKeySecurity(security, USER)).toBe(verdict);
  });
});

describe('parseApplyOutput', () => {
  it('ok line', () => {
    expect(parseApplyOutput(`ok|${USER}|${GOOD}\r\n`)).toEqual({ owner: USER, sddl: GOOD });
  });
  it.each([
    ['err:set_5', 'set_5'],
    ['err:ps_UnauthorizedAccessException', 'ps_UnauthorizedAccessException'],
    ['', 'output_invalid'],
    [`ok|not-a-sid|${GOOD}`, 'output_invalid'],
    [`ok|${USER}|garbage(`, 'output_invalid'],
    ['err:C:\\Users\\someone\\secret path', 'C'],
  ])('%j → error %s', (out, error) => {
    expect(parseApplyOutput(out)).toEqual({ error });
  });
});
