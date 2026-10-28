// Test support for the screens of sub C (never imported by production code): the REAL fixture adapter over the three
// fixtures on disk, mounted the way `Providers` mounts the app (EscritorioProvider > ToastProvider > TooltipProvider, with
// the simulated Windows dialog next to the screen). The adapter runs on the system clock, so the 700 ms approval guard and
// the pauses are the real ones; tests wait with `waitFor`.
import type { EscritorioApi } from '@escritorio/contracts';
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

/** Renders `ui` inside the full tree over the fixture adapter and waits for the adapter to be ready. */
export async function mountWithFixtures(
  ui: ReactNode,
  options: FixtureApiOptions = {},
): Promise<Mounted> {
  const api = createRealtimeApi(options);
  await api.fixture.ready();
  const result = render(<Tree api={api}>{ui}</Tree>);
  return Object.assign(result, { api });
}

/** The first value of a list, or a test failure. */
export function first<T>(items: readonly T[]): T {
  const value = items[0];
  if (value === undefined) throw new Error('expected at least one item');
  return value;
}
