'use client';

import dynamic from 'next/dynamic';
import type { ReactNode } from 'react';

import { NotificationBridge } from '@/components/feedback/notification-bridge';
import { ToastProvider } from '@/components/feedback/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ExternalLinkProvider } from '@/components/untrusted/external-link-provider';
import { EscritorioProvider, isFixtureAdapter } from '@/lib/ipc';

// The simulated native dialog only exists with the fixture adapter (the real app opens the Windows dialogs from the main
// process). It is loaded on demand so it is not part of the initial bundle of the preload build.
const FixtureNativeConfirmHost = dynamic(
  () =>
    import('@/components/confirm/fixture-native-confirm-host').then(
      (module) => module.FixtureNativeConfirmHost,
    ),
  { ssr: false },
);

// Client providers mounted by the root layout (a Server Component), in the order the briefing fixes:
// EscritorioProvider (data layer, sub B) > ToastProvider > TooltipProvider > FixtureNativeConfirmHost (sub C).
// The notification bridge and the external-link provider sit inside the toast provider because they show toasts.
export function Providers({ children }: { readonly children: ReactNode }) {
  return (
    <EscritorioProvider>
      <ToastProvider>
        <TooltipProvider>
          <ExternalLinkProvider>
            {children}
            <NotificationBridge />
          </ExternalLinkProvider>
          {isFixtureAdapter() ? <FixtureNativeConfirmHost /> : null}
        </TooltipProvider>
      </ToastProvider>
    </EscritorioProvider>
  );
}
