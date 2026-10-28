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
