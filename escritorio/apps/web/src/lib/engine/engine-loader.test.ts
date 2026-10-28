// The engine loader installs the fps hook of the QA lead only in a measurement build (NEXT_PUBLIC_ESCRITORIO_PERF=1).
import { afterEach, describe, expect, it, vi } from 'vitest';

const canvas = {} as HTMLCanvasElement;

async function load(perf: string | undefined) {
  vi.resetModules();
  if (perf === undefined) vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_PERF', '');
  else vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_PERF', perf);
  const office = { destroy: vi.fn() };
  const remove = vi.fn();
  const createOffice = vi.fn().mockResolvedValue(office);
  const exposePerfHook = vi.fn().mockReturnValue(remove);
  vi.doMock('@escritorio/office-engine', () => ({ createOffice, exposePerfHook }));
  const { loadOffice } = await import('./engine-loader');
  return { loadOffice, office, remove, createOffice, exposePerfHook };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock('@escritorio/office-engine');
  delete (window as { escritorioShell?: unknown }).escritorioShell;
});

describe('loadOffice', () => {
  it('does not install the perf hook by default', async () => {
    const { loadOffice, office, exposePerfHook, createOffice } = await load(undefined);
    const loaded = await loadOffice(canvas, {});
    expect(loaded.office).toBe(office);
    expect(createOffice).toHaveBeenCalledWith(canvas, {});
    expect(exposePerfHook).not.toHaveBeenCalled();
    expect(() => {
      loaded.release();
    }).not.toThrow();
  });

  it('installs the perf hook only with NEXT_PUBLIC_ESCRITORIO_PERF=1 and removes it on release', async () => {
    const { loadOffice, office, exposePerfHook, remove } = await load('1');
    const loaded = await loadOffice(canvas, {});
    expect(exposePerfHook).toHaveBeenCalledWith(office);
    loaded.release();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('ignores any other value of the variable', async () => {
    const { loadOffice, exposePerfHook } = await load('true');
    await loadOffice(canvas, {});
    expect(exposePerfHook).not.toHaveBeenCalled();
  });

  it('installs the perf hook when the preload says so (escritorioShell.perfHook === true), read at load time', async () => {
    const { loadOffice, exposePerfHook } = await load(undefined);
    // the flag arrives after the module was evaluated: it still counts
    (window as { escritorioShell?: unknown }).escritorioShell = Object.freeze({
      preload: 'escritorio',
      version: 1,
      perfHook: true,
    });
    await loadOffice(canvas, {});
    expect(exposePerfHook).toHaveBeenCalledTimes(1);
  });

  it('a shell without the flag, or with a value that is not exactly true, does not install it', async () => {
    const { loadOffice, exposePerfHook } = await load(undefined);
    for (const shell of [
      { preload: 'escritorio', version: 1 },
      { perfHook: 'true' },
      { perfHook: 1 },
      null,
      'perfHook',
    ]) {
      (window as { escritorioShell?: unknown }).escritorioShell = shell;
      await loadOffice(canvas, {});
    }
    // a getter that throws is read defensively too
    Object.defineProperty(window, 'escritorioShell', {
      configurable: true,
      get() {
        throw new Error('blocked');
      },
    });
    await loadOffice(canvas, {});
    expect(exposePerfHook).not.toHaveBeenCalled();
  });
});

// QA-220 / P-312: the deterministic scene mode and `window.__escritorioTest`.
describe('deterministic mode', () => {
  const hookOf = (): { advance: (ms: number) => void; settled: () => Promise<void> } | undefined =>
    (window as unknown as { __escritorioTest?: never }).__escritorioTest;

  async function loadDeterministic(flag: string | undefined, perf?: string) {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_PERF', perf ?? '');
    vi.stubEnv('NEXT_PUBLIC_ESCRITORIO_DETERMINISTIC', flag ?? '');
    const office = { destroy: vi.fn(), advance: vi.fn(), renderNow: vi.fn() };
    const removePerf = vi.fn();
    const createOffice = vi.fn().mockResolvedValue(office);
    const exposePerfHook = vi.fn().mockReturnValue(removePerf);
    vi.doMock('@escritorio/office-engine', () => ({ createOffice, exposePerfHook }));
    const mod = await import('./engine-loader');
    return { ...mod, office, removePerf, createOffice, exposePerfHook };
  }

  const setShell = (deterministic: unknown): void => {
    (window as { escritorioShell?: unknown }).escritorioShell = {
      preload: 'escritorio',
      version: 1,
      deterministic,
    };
  };

  afterEach(() => {
    Reflect.deleteProperty(window, '__escritorioTest');
  });

  it('is off by default: the options of today, no hook on window', async () => {
    const { loadOffice, deterministicMode, createOffice } = await loadDeterministic(undefined);
    expect(deterministicMode()).toBeNull();
    const loaded = await loadOffice(canvas, { zoom: 2 });
    expect(createOffice).toHaveBeenCalledWith(canvas, { zoom: 2 });
    expect('__escritorioTest' in window).toBe(false);
    loaded.release();
  });

  it('is off when the shell has no deterministic field, or the build flag is not exactly 1', async () => {
    const { loadOffice, deterministicMode } = await loadDeterministic('true');
    (window as { escritorioShell?: unknown }).escritorioShell = {
      preload: 'escritorio',
      version: 1,
    };
    expect(deterministicMode()).toBeNull();
    await loadOffice(canvas, {});
    expect('__escritorioTest' in window).toBe(false);
  });

  it('turns on with a valid { seed, minuteOfDay } from the preload and hands the frozen options to createOffice', async () => {
    const { loadOffice, createOffice, deterministicMode, office } =
      await loadDeterministic(undefined);
    setShell({ seed: 42, minuteOfDay: 1260 });
    expect(deterministicMode()).toEqual({ seed: 42, minuteOfDay: 1260 });
    await loadOffice(canvas, { zoom: 2 });
    expect(createOffice).toHaveBeenCalledTimes(1);
    const [calledCanvas, opts] = createOffice.mock.calls[0] as [
      HTMLCanvasElement,
      { zoom: number; deterministic: unknown; clock: { now: () => number } },
    ];
    expect(calledCanvas).toBe(canvas);
    expect(opts.zoom).toBe(2);
    expect(opts.deterministic).toEqual({ seed: 42, minuteOfDay: 1260, manualTicker: true });
    expect(opts.clock.now()).toBe(opts.clock.now());
    expect(Number.isFinite(opts.clock.now())).toBe(true);
    expect(hookOf()).toBeDefined();
    expect(office.advance).not.toHaveBeenCalled();
  });

  it('turns on with the build flag (seed 1, minute 600) without any shell', async () => {
    const { loadOffice, createOffice } = await loadDeterministic('1');
    await loadOffice(canvas, {});
    expect(createOffice.mock.calls[0]?.[1]).toMatchObject({
      deterministic: { seed: 1, minuteOfDay: 600, manualTicker: true },
    });
    expect(hookOf()).toBeDefined();
  });

  it('a valid shell value beats the build defaults; an invalid one falls back to them', async () => {
    const { deterministicMode } = await loadDeterministic('1');
    setShell({ seed: 7, minuteOfDay: 30 });
    expect(deterministicMode()).toEqual({ seed: 7, minuteOfDay: 30 });
    setShell({ seed: Number.NaN, minuteOfDay: 30 });
    expect(deterministicMode()).toEqual({ seed: 1, minuteOfDay: 600 });
  });

  it('invalid values from the preload mean off (NaN, out of range, strings, fractions, wrong shapes, throwing getter)', async () => {
    const { loadOffice, deterministicMode, createOffice } = await loadDeterministic(undefined);
    const invalid: unknown[] = [
      { seed: Number.NaN, minuteOfDay: 600 },
      { seed: Number.POSITIVE_INFINITY, minuteOfDay: 600 },
      { seed: 1.5, minuteOfDay: 600 },
      { seed: '1', minuteOfDay: 600 },
      { seed: 1, minuteOfDay: 2000 },
      { seed: 1, minuteOfDay: 1440 },
      { seed: 1, minuteOfDay: -1 },
      { seed: 1, minuteOfDay: 10.5 },
      { seed: 1, minuteOfDay: '600' },
      { seed: 1 },
      { minuteOfDay: 600 },
      true,
      1,
      'on',
      null,
      undefined,
    ];
    for (const value of invalid) {
      setShell(value);
      expect(deterministicMode()).toBeNull();
    }
    // the shell itself is not an object
    for (const shell of [null, 'deterministic', 5]) {
      (window as { escritorioShell?: unknown }).escritorioShell = shell;
      expect(deterministicMode()).toBeNull();
    }
    // a getter that throws, on the field and on the shell
    (window as { escritorioShell?: unknown }).escritorioShell = {
      get deterministic(): never {
        throw new Error('blocked');
      },
    };
    expect(deterministicMode()).toBeNull();
    Object.defineProperty(window, 'escritorioShell', {
      configurable: true,
      get() {
        throw new Error('blocked');
      },
    });
    expect(deterministicMode()).toBeNull();
    await loadOffice(canvas, {});
    expect(createOffice).toHaveBeenCalledWith(canvas, {});
    expect('__escritorioTest' in window).toBe(false);
  });

  it('the hook is frozen, read-only and not enumerable', async () => {
    const { loadOffice } = await loadDeterministic('1');
    await loadOffice(canvas, {});
    const hook = hookOf();
    expect(Object.isFrozen(hook)).toBe(true);
    expect(Object.keys(window)).not.toContain('__escritorioTest');
    const descriptor = Object.getOwnPropertyDescriptor(window, '__escritorioTest');
    expect(descriptor).toMatchObject({ writable: false, enumerable: false, configurable: true });
    expect(() => {
      (window as unknown as Record<string, unknown>).__escritorioTest = {};
    }).toThrow(TypeError);
    expect(hookOf()).toBe(hook);
  });

  it('advance(ms) advances the engine and draws; it refuses ms that is not finite or outside (0, 600000]', async () => {
    const { loadOffice, office } = await loadDeterministic('1');
    await loadOffice(canvas, {});
    const hook = hookOf();
    hook?.advance(1500);
    expect(office.advance).toHaveBeenCalledWith(1500);
    expect(office.renderNow).toHaveBeenCalledTimes(1);
    hook?.advance(600_000);
    expect(office.advance).toHaveBeenLastCalledWith(600_000);
    office.advance.mockClear();
    office.renderNow.mockClear();
    for (const ms of [
      0,
      -1,
      600_001,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '10',
      null,
      undefined,
    ]) {
      expect(() => hook?.advance(ms as number)).toThrow(RangeError);
    }
    expect(office.advance).not.toHaveBeenCalled();
    expect(office.renderNow).not.toHaveBeenCalled();
  });

  it('settled() draws once and resolves after the next paint', async () => {
    const { loadOffice, office } = await loadDeterministic('1');
    await loadOffice(canvas, {});
    const done = vi.fn();
    const pending = hookOf()?.settled().then(done);
    expect(office.renderNow).toHaveBeenCalledTimes(1);
    await pending;
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('release removes the hook (and the perf hook) and leaves a hook installed by someone else alone', async () => {
    const { loadOffice, removePerf } = await loadDeterministic('1', '1');
    const loaded = await loadOffice(canvas, {});
    expect(hookOf()).toBeDefined();
    loaded.release();
    expect('__escritorioTest' in window).toBe(false);
    expect(removePerf).toHaveBeenCalledTimes(1);

    const second = await loadOffice(canvas, {});
    const foreign = Object.freeze({});
    Object.defineProperty(window, '__escritorioTest', { value: foreign, configurable: true });
    second.release();
    expect((window as unknown as Record<string, unknown>).__escritorioTest).toBe(foreign);
  });

  it('with both hooks on, the perf hook is told the clock is a manual ticker with the seed', async () => {
    const { loadOffice, exposePerfHook, office } = await loadDeterministic(undefined, '1');
    setShell({ seed: 42, minuteOfDay: 600 });
    await loadOffice(canvas, {});
    expect(exposePerfHook).toHaveBeenCalledWith(office, {
      clock: { mode: 'manual-ticker', seed: 42 },
    });
  });

  it('with only the perf hook on, exposePerfHook keeps its old call', async () => {
    const { loadOffice, exposePerfHook, office } = await loadDeterministic(undefined, '1');
    await loadOffice(canvas, {});
    expect(exposePerfHook).toHaveBeenCalledWith(office);
  });
});
