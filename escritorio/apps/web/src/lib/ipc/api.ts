// Which `EscritorioApi` the app talks to.
//   - the real preload (`window.escritorio`, O2) when it exists;
//   - otherwise the fixture adapter (O1, tests, `next dev` in a browser), loaded on demand with `import()` so it is a
//     separate chunk and never part of the initial bundle.
// `NEXT_PUBLIC_ESCRITORIO_ADAPTER=fixtures|preload` forces one of them. With `preload` the fixture branch below is dead code
// that the bundler drops (the comparison is written inline on purpose, so Next replaces it by a literal at build time):
// a production build can never fall back to fixtures. See apps/web/docs/dados.md.
// In development and tests both adapters run under the secret tripwire (./secret-tripwire.ts, SR-116); in production it is gone.
// First: zod must be jitless before any schema is parsed (CSP without 'unsafe-eval', pedido P-3 da O2-IN-05).
import '@/lib/zod-jitless';

import {
  IPC_METHOD_NAMES,
  problem,
  type EscritorioApi,
  type InvokeMethodName,
  type IpcMethodName,
  type Result,
  type Unsubscribe,
} from '@escritorio/contracts';

import { isInvokeMethod } from './no-input';
import { armSecretTripwire } from './secret-tripwire';

type Loader = () => Promise<EscritorioApi>;

const UNAVAILABLE = (): Result<never> => ({
  ok: false,
  error: problem('HOST_UNAVAILABLE', {
    detail: 'A API do app não está disponível neste ambiente.',
  }),
});

/** An API whose implementation arrives later (dynamic import): calls wait for it, subscriptions attach when it is there. */
export function createLazyApi(load: Loader): EscritorioApi {
  let loaded: Promise<EscritorioApi | null> | null = null;
  const get = (): Promise<EscritorioApi | null> => {
    loaded ??= load().then(
      (api) => api,
      (error: unknown) => {
        console.error('escritorio api could not be loaded', error);
        return null;
      },
    );
    return loaded;
  };
  const api: Record<string, unknown> = {};
  for (const name of IPC_METHOD_NAMES) {
    if (isInvokeMethod(name)) {
      api[name] = async (input?: unknown) => {
        const real = await get();
        if (real === null) return UNAVAILABLE();
        const call = real[name] as (input?: unknown) => Promise<Result<unknown>>;
        return input === undefined ? call() : call(input);
      };
    } else {
      api[name] = (listener: unknown): Unsubscribe => {
        let cancelled = false;
        let off: Unsubscribe | null = null;
        void get().then((real) => {
          if (real === null || cancelled) return;
          off = (real[name] as (l: unknown) => Unsubscribe)(listener);
        });
        return () => {
          cancelled = true;
          off?.();
        };
      };
    }
  }
  return api as unknown as EscritorioApi;
}

/** The APIs built by `createUnavailableApi`: `useIpcLink` reports them as `unavailable` at once, without a heartbeat. */
const unavailableApis = new WeakSet<EscritorioApi>();

/** True for the API of a `preload` build that has no preload (nothing will ever answer). */
export function isUnavailableApi(api: EscritorioApi): boolean {
  return unavailableApis.has(api);
}

/** An API that answers every call with HOST_UNAVAILABLE (a `preload` build without a preload, e.g. a plain browser). */
function createUnavailableApi(): EscritorioApi {
  const api: Record<string, unknown> = {};
  for (const name of IPC_METHOD_NAMES) {
    api[name] = isInvokeMethod(name)
      ? () => Promise.resolve(UNAVAILABLE())
      : (): Unsubscribe => () => undefined;
  }
  const frozen = Object.freeze(api) as unknown as EscritorioApi;
  unavailableApis.add(frozen);
  return frozen;
}

/** `window.escritorio` of the real preload (or of the simulated one in the tests), when there is one. */
export function preloadApi(): EscritorioApi | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as { escritorio?: EscritorioApi }).escritorio;
}

/** The real preload under the secret tripwire (SR-116): the preload itself in production, a frozen wrapper in dev and test. */
function armedPreload(real: EscritorioApi): EscritorioApi {
  const armed = armSecretTripwire(real);
  return armed === real ? real : Object.freeze(armed);
}

export function createDefaultApi(): EscritorioApi {
  if (process.env.NEXT_PUBLIC_ESCRITORIO_ADAPTER === 'preload') {
    const real = preloadApi();
    return real === undefined ? createUnavailableApi() : armedPreload(real);
  } else {
    if (process.env.NEXT_PUBLIC_ESCRITORIO_ADAPTER !== 'fixtures') {
      const real = preloadApi();
      if (real !== undefined) return armedPreload(real);
    }
    return createLazyApi(() => import('@/lib/fixtures').then((m) => m.createFixtureApi()));
  }
}

export type { InvokeMethodName, IpcMethodName };
