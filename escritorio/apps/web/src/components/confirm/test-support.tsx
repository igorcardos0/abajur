// Test support for the screens of sub C (never imported by production code): the REAL fixture adapter over the three
// fixtures on disk, mounted the way `Providers` mounts the app (EscritorioProvider > ToastProvider > TooltipProvider, with
// the simulated Windows dialog next to the screen). The adapter runs on the system clock, so the 700 ms approval guard and
// the pauses are the real ones; tests wait with `waitFor`.
import type { EscritorioApi, Unsubscribe } from '@escritorio/contracts';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactNode } from 'react';

import { ToastProvider } from '@/components/feedback/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createFixtureApi } from '@/lib/fixtures';
import { createDiskFixtureSource } from '@/lib/fixtures/testing';
import type { FixtureApi, FixtureApiOptions } from '@/lib/fixtures';
import { EscritorioProvider } from '@/lib/ipc';

import { FixtureNativeConfirmHost } from './fixture-native-confirm-host';

/** The fixture adapter on the real clock; `speed: 'instant'` shows every event of the demo world at once. */
export function createRealtimeApi(options: FixtureApiOptions = {}): FixtureApi {
  return createFixtureApi({
    source: createDiskFixtureSource(),
    speed: 'instant',
    hostedStepDelayMs: 20,
    ...options,
  });
}

export function Tree({ api, children }: { api: EscritorioApi; children: ReactNode }): ReactNode {
  return (
    <EscritorioProvider api={api}>
      <ToastProvider>
        <TooltipProvider>
          {children}
          <FixtureNativeConfirmHost />
        </TooltipProvider>
      </ToastProvider>
    </EscritorioProvider>
  );
}

export interface Mounted extends RenderResult {
  readonly api: FixtureApi;
}

/** Renders `ui` inside the full tree over an adapter that is already ready. */
export function renderTree(api: FixtureApi, ui: ReactNode): Mounted {
  const result = render(<Tree api={api}>{ui}</Tree>);
  return Object.assign(result, { api });
}

/**
 * Renders `ui` inside the full tree over the fixture adapter and waits for the adapter to be ready. `overrides` replace some
 * methods of the API the screen sees (see `overrideApi`); `Mounted.api` is always the real adapter, to spy on and to dispose.
 */
export async function mountWithFixtures(
  ui: ReactNode,
  options: FixtureApiOptions = {},
  overrides?: Partial<EscritorioApi>,
): Promise<Mounted> {
  const real = createRealtimeApi(options);
  await real.fixture.ready();
  const shown = overrides === undefined ? real : overrideApi(real, overrides);
  const result = render(<Tree api={shown}>{ui}</Tree>);
  return Object.assign(result, { api: real });
}

/** The first value of a list, or a test failure. */
export function first<T>(items: readonly T[]): T {
  const value = items[0];
  if (value === undefined) throw new Error('expected at least one item');
  return value;
}

/**
 * `api` with some of its members replaced: the way a test makes the main answer what the fixtures never do (a refusal with
 * a given code, a push of a channel). Everything else, including `fixture`, goes through to the real adapter.
 */
export function overrideApi<A extends EscritorioApi>(api: A, overrides: Partial<EscritorioApi>): A {
  return new Proxy(api, {
    get(target, property, receiver) {
      if (typeof property === 'string' && Object.hasOwn(overrides, property)) {
        return Reflect.get(overrides, property) as unknown;
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** A push channel under the test's control: `subscribe` goes in the API, `emit` is the main talking. */
export function pushChannel<T>(): {
  readonly subscribe: (listener: (payload: T) => void) => Unsubscribe;
  readonly emit: (payload: T) => void;
  readonly count: () => number;
} {
  const listeners = new Set<(payload: T) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(payload) {
      for (const listener of [...listeners]) listener(payload);
    },
    count: () => listeners.size,
  };
}
