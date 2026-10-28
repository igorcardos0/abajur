// A simulated `window.escritorio` for the integration tests of the data layer (O2-FE-02). It reproduces, without importing
// it, the semantics of the real preload (apps/desktop/src/preload/api.ts): read that file before changing this one.
//
//   - exactly the keys of IPC_METHOD_NAMES, frozen;
//   - an invoke without parameters (input `EmptyInputSchema`) goes to the main without an argument;
//   - every answer is validated with `resultSchema(spec.output)`; one that does not match, or a rejected `invoke`, becomes
//     an INTERNAL_ERROR problem (the renderer never sees data outside the contract);
//   - every push is validated with `spec.payload` (an invalid payload never arrives), the listener gets ONLY the payload,
//     and a listener that throws never breaks the channel; `unsubscribe` is idempotent.
//
// Behind it, a fake "main": it validates the input with `spec.input` (strict: VALIDATION_FAILED) and answers with the
// fixture adapter. So a test over this simulation proves both that the preload path of src/lib/ipc works and that the
// fixtures honor the contract in both directions. Test-only: never imported by the app.
import {
  EmptyInputSchema,
  IPC_CONTRACT,
  IPC_METHOD_NAMES,
  problem,
  resultSchema,
  type EscritorioApi,
  type InvokeMethodName,
  type IpcMethodName,
  type Result,
  type SubscribeMethodName,
} from '@escritorio/contracts';
import type { z } from 'zod';

import { validationProblem } from '@/lib/fixtures/problems';

type Raw = (event: unknown, ...args: unknown[]) => void;

/** The slice of `ipcRenderer` the preload uses (same as `IpcRendererLike` of the preload). */
interface IpcRendererLike {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  on(channel: string, listener: Raw): unknown;
  removeListener(channel: string, listener: Raw): unknown;
}

const channelOf = (name: IpcMethodName): string => `escritorio:${name}`;
const internalError = (): Result<never> => ({ ok: false, error: problem('INTERNAL_ERROR') });

// ------------------------------------------------------------------------------------------- the preload

function invoker(ipc: IpcRendererLike, name: IpcMethodName) {
  const spec = IPC_CONTRACT[name];
  if (spec.kind !== 'invoke') throw new Error(`${name} is not an invoke method`);
  const channel = channelOf(name);
  const result = resultSchema(spec.output);
  const validate = (raw: unknown): Result<unknown> => {
    try {
      const parsed = result.safeParse(raw);
      return parsed.success ? parsed.data : internalError();
    } catch {
      return internalError();
    }
  };
  if (spec.input === EmptyInputSchema) {
    return async (): Promise<Result<unknown>> => {
      try {
        return validate(await ipc.invoke(channel));
      } catch {
        return internalError();
      }
    };
  }
  return async (input: unknown): Promise<Result<unknown>> => {
    try {
      return validate(await ipc.invoke(channel, input));
    } catch {
      return internalError();
    }
  };
}

function subscriber(ipc: IpcRendererLike, name: IpcMethodName) {
  const spec = IPC_CONTRACT[name];
  if (spec.kind !== 'subscribe') throw new Error(`${name} is not a subscribe method`);
  const channel = channelOf(name);
  return (listener: unknown): (() => void) => {
    if (typeof listener !== 'function') return () => undefined;
    const wrapped: Raw = (_event, payload) => {
      let parsed: { success: true; data: unknown } | { success: false };
      try {
        parsed = spec.payload.safeParse(payload);
      } catch {
        return;
      }
      if (!parsed.success) return;
      try {
        (listener as (payload: unknown) => void)(parsed.data);
      } catch {
        // A throwing page listener never breaks the channel.
      }
    };
    ipc.on(channel, wrapped);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      ipc.removeListener(channel, wrapped);
    };
  };
}

/** The preload API over an `ipcRenderer`-like object, as apps/desktop/src/preload/api.ts builds it. */
export function createPreloadApi(ipc: IpcRendererLike): EscritorioApi {
  const api: Record<string, unknown> = {};
  for (const name of IPC_METHOD_NAMES) {
    api[name] = IPC_CONTRACT[name].kind === 'invoke' ? invoker(ipc, name) : subscriber(ipc, name);
  }
  return Object.freeze(api) as unknown as EscritorioApi;
}

// ------------------------------------------------------------------------------------------- the fake main

export interface PreloadSim {
  /** What goes into `window.escritorio`. */
  readonly api: EscritorioApi;
  /** Every `invoke` the main received: channel and argument count (the "no argument" rule is checked on this). */
  readonly calls: { readonly method: InvokeMethodName; readonly args: number }[];
  /** The main stops answering (`invoke` rejects, as with no handler registered) or comes back. */
  setMainUp(up: boolean): void;
  /** Replaces the raw answer of one method (to test the output validation of the preload). `null` restores it. */
  tamper(method: InvokeMethodName, raw: ((input: unknown) => unknown) | null): void;
  /** Sends a raw push on a channel, as `webContents.send` would (it is validated by the preload). */
  push(channel: SubscribeMethodName, payload: unknown): void;
  /** Listeners attached by the preload right now, per channel. */
  listenerCount(channel: SubscribeMethodName): number;
  /** Detaches the main from the fixture adapter's pushes. */
  dispose(): void;
}

/**
 * The simulated preload over a fake main whose implementation is `backend` (normally a fixture API). The main validates the
 * input strictly before calling `backend`, and forwards every push of `backend` to the renderer as raw IPC messages.
 */
export function createPreloadSim(backend: EscritorioApi): PreloadSim {
  const listeners = new Map<string, Set<Raw>>();
  const calls: { method: InvokeMethodName; args: number }[] = [];
  const tampered = new Map<InvokeMethodName, (input: unknown) => unknown>();
  let up = true;
  const fakeEvent = Object.freeze({ sender: 'main' });

  const send = (channel: string, payload: unknown): void => {
    for (const listener of [...(listeners.get(channel) ?? [])]) listener(fakeEvent, payload);
  };

  const ipc: IpcRendererLike = {
    async invoke(channel, ...args) {
      const method = channel.slice('escritorio:'.length) as InvokeMethodName;
      calls.push({ method, args: args.length });
      if (!up) throw new Error(`No handler registered for '${channel}'`);
      const spec = IPC_CONTRACT[method];
      const input: unknown = args.length === 0 ? {} : args[0];
      const parsed = (spec.input as z.ZodType).safeParse(input);
      if (!parsed.success) return { ok: false, error: validationProblem(parsed.error) };
      const raw = tampered.get(method);
      if (raw !== undefined) return raw(parsed.data);
      const call = backend[method] as (input?: unknown) => Promise<Result<unknown>>;
      return spec.input === EmptyInputSchema ? call() : call(parsed.data);
    },
    on(channel, listener) {
      const set = listeners.get(channel) ?? new Set<Raw>();
      set.add(listener);
      listeners.set(channel, set);
    },
    removeListener(channel, listener) {
      listeners.get(channel)?.delete(listener);
    },
  };

  const offs: (() => void)[] = [];
  for (const name of IPC_METHOD_NAMES) {
    if (IPC_CONTRACT[name].kind !== 'subscribe') continue;
    const channel = channelOf(name);
    const subscribe = backend[name] as (listener: (payload: unknown) => void) => () => void;
    offs.push(
      subscribe((payload) => {
        send(channel, payload);
      }),
    );
  }

  return {
    api: createPreloadApi(ipc),
    calls,
    setMainUp(next) {
      up = next;
    },
    tamper(method, raw) {
      if (raw === null) tampered.delete(method);
      else tampered.set(method, raw);
    },
    push(channel, payload) {
      send(channelOf(channel), payload);
    },
    listenerCount: (channel) => listeners.get(channelOf(channel))?.size ?? 0,
    dispose() {
      for (const off of offs.splice(0)) off();
    },
  };
}
