// Providers (O2-FE-02): the simulated native dialog host is loaded on demand and only with the fixture adapter, and the
// order of the providers is kept (data layer > toasts > tooltips > the rest).
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useToast } from '@/components/feedback/toast';

import { Providers } from './providers';
import { ipcState, resetIpc } from './test-support';

vi.mock('@/lib/ipc', async () => (await import('./test-support')).ipcModuleMock);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const hostLoaded = vi.fn();
vi.mock('@/components/confirm/fixture-native-confirm-host', () => {
  hostLoaded();
  return { FixtureNativeConfirmHost: () => <div data-testid="fixture-host" /> };
});

beforeEach(() => {
  resetIpc();
  hostLoaded.mockClear();
});

function Probe() {
  const toast = useToast();
  return <p>{typeof toast.show}</p>;
}

describe('Providers', () => {
  it('mounts the simulated dialog host with the fixture adapter, loaded on demand', async () => {
    ipcState.fixtureAdapter = true;
    render(
      <Providers>
        <Probe />
      </Providers>,
    );
    expect(await screen.findByTestId('fixture-host')).toBeInTheDocument();
    expect(screen.getByText('function')).toBeInTheDocument();
  });

  it('never mounts it with the real preload', async () => {
    ipcState.fixtureAdapter = false;
    render(
      <Providers>
        <Probe />
      </Providers>,
    );
    expect(screen.getByText('function')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByTestId('fixture-host')).toBeNull();
    });
    expect(hostLoaded).not.toHaveBeenCalled();
  });
});
