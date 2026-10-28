import { describe, expect, it, vi } from 'vitest';

import type { QueryFn } from './sdk-adapter.ts';

import type { HostPort } from '../manager.ts';
import type { AttachMessage } from '../protocol.ts';
import type { SessionHostWorker } from './host.ts';
import {
  adaptWorkerPort,
  attachWorker,
  installCrashGuards,
  selectQueryFn,
  type ParentPortLike,
  type ProcessLike,
  type WorkerMessagePort,
} from './entry.ts';

function fakeParentPort() {
  const listeners: ((event: { data: unknown; ports: readonly unknown[] }) => void)[] = [];
  const parentPort: ParentPortLike = {
    on: (_event, listener) => listeners.push(listener),
  };
  const emit = (data: unknown, ports: readonly unknown[]): void => {
    for (const l of listeners) l({ data, ports });
  };
  return { parentPort, emit };
}

function fakeMainPort() {
  const calls: string[] = [];
  const posted: unknown[] = [];
  const listeners: ((event: { data: unknown }) => void)[] = [];
  const port: WorkerMessagePort = {
    postMessage: (m) => {
      calls.push('post');
      posted.push(m);
    },
    on: (_event, listener) => {
      calls.push('on');
      listeners.push(listener);
    },
    start: () => {
      calls.push('start');
    },
    close: () => {
      calls.push('close');
    },
  };
  const deliver = (data: unknown): void => {
    for (const l of listeners) l({ data });
  };
  return { port, calls, posted, deliver };
}

const stubWorker = (): SessionHostWorker => ({
  state: 'idle',
  finished: new Promise(() => undefined),
  crash: vi.fn(),
});

describe('attachWorker', () => {
  it('ignores anything but a valid attach with exactly one port, then installs the host once', async () => {
    const { parentPort, emit } = fakeParentPort();
    const main = fakeMainPort();
    const created: HostPort[] = [];
    const attached = attachWorker({
      parentPort,
      createWorker: (port) => {
        created.push(port);
        // The core installs its listener before the port is started.
        port.on('message', () => undefined);
        return stubWorker();
      },
    });
    emit({ v: 1, type: 'start' }, [main.port]);
    emit({ v: 1, type: 'attach', extra: true }, [main.port]);
    emit({ v: 1, type: 'attach' }, []);
    emit({ v: 1, type: 'attach' }, [main.port, main.port]);
    emit({ v: 1, type: 'attach' }, [{ postMessage: 1 }]);
    expect(created).toHaveLength(0);

    emit({ v: 1, type: 'attach' }, [main.port]);
    await attached;
    expect(created).toHaveLength(1);
    expect(main.calls).toEqual(['on', 'start', 'post']);
    expect(main.posted).toEqual([{ v: 1, type: 'ready' }]);

    emit({ v: 1, type: 'attach' }, [fakeMainPort().port]);
    expect(created).toHaveLength(1);
  });
});

describe('SDK choice (QA-211)', () => {
  const SCRIPT = 'C:/Temp/e2e/f4-roteiro.json';

  it('hands the validated attach to createWorker, with the main-approved script', async () => {
    const { parentPort, emit } = fakeParentPort();
    const seen: AttachMessage[] = [];
    const attached = attachWorker({
      parentPort,
      createWorker: (_port, attach) => {
        seen.push(attach);
        return stubWorker();
      },
    });
    emit({ v: 1, type: 'attach', testSdk: { scriptPath: 'relativo.json' } }, [fakeMainPort().port]);
    expect(seen).toHaveLength(0);
    emit({ v: 1, type: 'attach', testSdk: { scriptPath: SCRIPT } }, [fakeMainPort().port]);
    await attached;
    expect(seen).toEqual([{ v: 1, type: 'attach', testSdk: { scriptPath: SCRIPT } }]);
  });

  it('the real SDK without the main mark; the scripted one only with it', () => {
    const real = vi.fn() as unknown as QueryFn;
    const scriptedFn = vi.fn() as unknown as QueryFn;
    const scripted = vi.fn((_path: string) => scriptedFn);
    expect(selectQueryFn({ v: 1, type: 'attach' }, real, scripted)).toBe(real);
    expect(scripted).not.toHaveBeenCalled();
    expect(
      selectQueryFn({ v: 1, type: 'attach', testSdk: { scriptPath: SCRIPT } }, real, scripted),
    ).toBe(scriptedFn);
    expect(scripted).toHaveBeenCalledWith(SCRIPT);
  });

  it('the default scripted loader reads the file only at query() time (a bad file fails the start)', () => {
    const queryFn = selectQueryFn(
      { v: 1, type: 'attach', testSdk: { scriptPath: 'C:/nao/existe/roteiro.json' } },
      vi.fn(),
    );
    expect(() =>
      queryFn({
        prompt: { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined) }) },
        options: {},
      }),
    ).toThrow('Roteiro de teste do SDK inválido.');
  });
});

describe('adaptWorkerPort', () => {
  it('unwraps MessagePortMain events and forwards posts and close', () => {
    const main = fakeMainPort();
    const port = adaptWorkerPort(main.port);
    const got: unknown[] = [];
    port.on('message', (data) => got.push(data));
    main.deliver({ v: 1, type: 'stop' });
    port.postMessage({ v: 1, type: 'ready' });
    port.close();
    expect(got).toEqual([{ v: 1, type: 'stop' }]);
    expect(main.posted).toEqual([{ v: 1, type: 'ready' }]);
    expect(main.calls.at(-1)).toBe('close');
  });
});

describe('installCrashGuards', () => {
  it('crashes the worker on uncaught errors, or exits 1 before there is one', () => {
    const handlers = new Map<string, () => void>();
    const proc: ProcessLike = {
      on: (event, listener) => handlers.set(event, listener),
    };
    const ref: { worker?: SessionHostWorker } = {};
    const exit = vi.fn();
    installCrashGuards(proc, () => ref.worker, exit);
    handlers.get('uncaughtException')?.();
    expect(exit).toHaveBeenCalledWith(1);
    const crash = vi.fn();
    ref.worker = { ...stubWorker(), crash };
    handlers.get('unhandledRejection')?.();
    expect(crash).toHaveBeenCalledTimes(1);
  });
});

describe('module side effects', () => {
  it('does nothing outside a utilityProcess (no parentPort under Vitest)', () => {
    expect((process as unknown as { parentPort?: unknown }).parentPort).toBeUndefined();
  });
});
