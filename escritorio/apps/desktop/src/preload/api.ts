// The `window.escritorio` API (SR-073), built from IPC_CONTRACT: exactly the keys of IPC_METHOD_NAMES, one function
// per method, nothing generic. `invoke` methods call `ipcRenderer.invoke(ipcChannel(name), input)` and validate the
// answer with `resultSchema(spec.output)` (an invalid answer becomes an INTERNAL_ERROR problem: the renderer never
// sees data that does not match the contract). Methods without parameters take no argument. Subscriptions hand the
// listener ONLY the validated payload (one argument, never the IPC event) and return the unsubscribe function.
//
// Pure module (the Electron object is injected) so it is unit-tested without Electron; index.ts wires the real one.
import {
  EmptyInputSchema,
  IPC_CONTRACT,
  IPC_METHOD_NAMES,
  ipcChannel,
  problem,
  resultSchema,
  type EscritorioApi,
  type InvokeSpec,
  type IpcMethodName,
  type Result,
  type SubscribeSpec,
} from '@escritorio/contracts';

/** The slice of `ipcRenderer` the preload uses (never exposed to the page). */
export interface IpcRendererLike {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown;
  removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown;
}

const internalError = (): Result<never> => ({ ok: false, error: problem('INTERNAL_ERROR') });
const hostUnavailable = (): Result<never> => ({
  ok: false,
  error: problem('HOST_UNAVAILABLE', { detail: 'O app ainda está iniciando; tente de novo.' }),
});

/**
 * Startup race: the main registers the handlers after the runtime is up (database, worker, session host), and the page
 * may call before that. Electron then rejects with "No handler registered". The call never reached a handler, so it
 * is retried with backoff for a bounded time; past it the answer is HOST_UNAVAILABLE. Any other rejection (the main
 * handlers never throw) stays INTERNAL_ERROR and is not retried.
 */
export const HANDLER_WAIT_DELAYS_MS: readonly number[] = [
  50, 100, 200, 400, 800, 1000, 1500, 2000, 2000, 2000,
];

function isNoHandler(error: unknown): boolean {
  return error instanceof Error && error.message.includes('No handler registered');
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function invokeWhenReady(
  ipc: IpcRendererLike,
  channel: string,
  args: readonly unknown[],
  sleep: (ms: number) => Promise<void>,
): Promise<{ ok: true; value: unknown } | { ok: false; noHandler: boolean }> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return { ok: true, value: await ipc.invoke(channel, ...args) };
    } catch (error) {
      const wait = HANDLER_WAIT_DELAYS_MS[attempt];
      if (!isNoHandler(error)) return { ok: false, noHandler: false };
      if (wait === undefined) return { ok: false, noHandler: true };
      await sleep(wait);
    }
  }
}

function invoker(
  ipc: IpcRendererLike,
  name: IpcMethodName,
  spec: InvokeSpec,
  sleep: (ms: number) => Promise<void>,
) {
  const channel = ipcChannel(name);
  const result = resultSchema(spec.output);
  const validate = (raw: unknown): Result<unknown> => {
    try {
      const parsed = result.safeParse(raw);
      return parsed.success ? parsed.data : internalError();
    } catch {
      return internalError();
    }
  };
  const call = async (args: readonly unknown[]): Promise<Result<unknown>> => {
    const outcome = await invokeWhenReady(ipc, channel, args, sleep);
    if (outcome.ok) return validate(outcome.value);
    return outcome.noHandler ? hostUnavailable() : internalError();
  };
  if (spec.input === EmptyInputSchema) return (): Promise<Result<unknown>> => call([]);
  return (input: unknown): Promise<Result<unknown>> => call([input]);
}

function subscriber(ipc: IpcRendererLike, name: IpcMethodName, spec: SubscribeSpec) {
  const channel = ipcChannel(name);
  return (listener: unknown): (() => void) => {
    if (typeof listener !== 'function') return () => undefined;
    const wrapped = (_event: unknown, payload: unknown): void => {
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

export function createEscritorioApi(
  ipc: IpcRendererLike,
  options: { readonly sleep?: (ms: number) => Promise<void> } = {},
): EscritorioApi {
  const sleep = options.sleep ?? delay;
  const api: Record<string, unknown> = {};
  for (const name of IPC_METHOD_NAMES) {
    const spec: InvokeSpec | SubscribeSpec = IPC_CONTRACT[name];
    api[name] =
      spec.kind === 'invoke' ? invoker(ipc, name, spec, sleep) : subscriber(ipc, name, spec);
  }
  return Object.freeze(api) as unknown as EscritorioApi;
}
