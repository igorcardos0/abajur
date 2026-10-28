// `window.escritorioShell.perfHook` (pedido O2-FE-02 P-1): on only with ESCRITORIO_PERF=1 in the main.
import { describe, expect, it } from 'vitest';

import {
  PERF_SWITCH,
  createShellInfo,
  deterministicAdditionalArguments,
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

describe('escritorioShell.deterministic (QA-220, P-312)', () => {
  it('only from a valid switch; frozen; absent otherwise', () => {
    const info = createShellInfo(['x', '--escritorio-deterministic=7:600']);
    expect(info.deterministic).toEqual({ seed: 7, minuteOfDay: 600 });
    expect(Object.isFrozen(info.deterministic)).toBe(true);
    expect(createShellInfo(['x']).deterministic).toBeUndefined();
    for (const bad of ['7:1440', 'a:1', '99999999999:1', '7', '-1:5']) {
      expect(
        createShellInfo(['x', `--escritorio-deterministic=${bad}`]).deterministic,
      ).toBeUndefined();
    }
  });

  it('the main side: 1 = defaults, <seed>:<minute>, ignored outside a hidden allowed window', () => {
    const on = { hidden: true, allowed: true };
    expect(deterministicAdditionalArguments({ ESCRITORIO_TEST_DETERMINISTIC: '1' }, on)).toEqual([
      '--escritorio-deterministic=1:720',
    ]);
    expect(deterministicAdditionalArguments({}, on)).toEqual([]);
    expect(deterministicAdditionalArguments({ ESCRITORIO_TEST_DETERMINISTIC: '0' }, on)).toEqual(
      [],
    );
    expect(
      deterministicAdditionalArguments(
        { ESCRITORIO_TEST_DETERMINISTIC: '1' },
        { hidden: false, allowed: true },
      ),
    ).toEqual([]);
    expect(
      deterministicAdditionalArguments(
        { ESCRITORIO_TEST_DETERMINISTIC: 'x' },
        { hidden: true, allowed: false },
      ),
    ).toEqual([]);
    expect(() =>
      deterministicAdditionalArguments({ ESCRITORIO_TEST_DETERMINISTIC: '1:2000' }, on),
    ).toThrow(/not allowed/);
  });
});
