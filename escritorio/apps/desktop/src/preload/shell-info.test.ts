// `window.escritorioShell.perfHook` (pedido O2-FE-02 P-1): on only with ESCRITORIO_PERF=1 in the main.
import { describe, expect, it } from 'vitest';

import {
  PERF_SWITCH,
  createShellInfo,
  perfAdditionalArguments,
  perfEnabled,
} from './shell-info.ts';

describe('escritorioShell marker', () => {
  it('without the switch: perfHook false, same frozen data-only shape', () => {
    const info = createShellInfo(['electron.exe', '--type=renderer']);
    expect(info).toEqual({ preload: 'escritorio', version: 1, perfHook: false });
    expect(Object.isFrozen(info)).toBe(true);
    expect(Object.values(info).every((v) => typeof v !== 'function')).toBe(true);
  });

  it('with the exact switch: perfHook true; look-alikes do not count', () => {
    expect(createShellInfo(['x', PERF_SWITCH]).perfHook).toBe(true);
    for (const arg of [
      '--escritorio-perf',
      '--escritorio-perf=0',
      '--escritorio-perf=1 ',
      'escritorio-perf=1',
    ]) {
      expect(createShellInfo(['x', arg]).perfHook).toBe(false);
    }
  });

  it('the main passes the switch only when ESCRITORIO_PERF is exactly 1', () => {
    expect(perfAdditionalArguments({ ESCRITORIO_PERF: '1' })).toEqual([PERF_SWITCH]);
    for (const value of [undefined, '', '0', 'true', ' 1']) {
      expect(perfEnabled({ ESCRITORIO_PERF: value })).toBe(false);
      expect(perfAdditionalArguments({ ESCRITORIO_PERF: value })).toEqual([]);
    }
  });

  it('end to end: main arguments → preload argv → marker', () => {
    const argv = [
      'electron.exe',
      '--type=renderer',
      ...perfAdditionalArguments({ ESCRITORIO_PERF: '1' }),
    ];
    expect(createShellInfo(argv).perfHook).toBe(true);
    expect(createShellInfo(['electron.exe', ...perfAdditionalArguments({})]).perfHook).toBe(false);
  });
});
