// SEC-053 (O3-SE-02-R1, backend part): `--inspect-brk-node` and `--inspect-wait` are refused by the JS check of the
// packaged app like the rest of the `--inspect*` family. Second line only: the effective fix is the fuse
// `EnableNodeCliInspectArguments` OFF (SR-134, lead-infra), because Node acts on these options before this code runs.
import { describe, expect, it } from 'vitest';

import { findForbiddenSwitches, refusedSwitches } from './debug-switches.ts';

describe('SEC-053: the whole --inspect* family', () => {
  it.each([
    ['--inspect-brk-node=9229', 'inspect-brk-node'],
    ['--inspect-wait=9229', 'inspect-wait'],
    ['/inspect-brk-node', 'inspect-brk-node'],
    ['-inspect-wait', 'inspect-wait'],
  ])('%s is refused in the packaged app', (arg, name) => {
    expect(findForbiddenSwitches(['Escritorio.exe', arg])).toEqual([name]);
    expect(refusedSwitches(['Escritorio.exe', arg], true)).toEqual([name]);
  });
});
