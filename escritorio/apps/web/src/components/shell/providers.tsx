'use client';

import type { ReactNode } from 'react';

import { FixtureNativeConfirmHost } from '@/components/confirm/fixture-native-confirm-host';
import { NotificationBridge } from '@/components/feedback/notification-bridge';
import { ToastProvider } from '@/components/feedback/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { EscritorioProvider } from '@/lib/ipc';

// Client providers mounted by the root layout (a Server Component), in the order the briefing fixes:
// EscritorioProvider (data layer, sub B) > ToastProvider > TooltipProvider > FixtureNativeConfirmHost (sub C).
// The notification bridge sits inside the toast provider because it shows toasts and opens sessions.
export function Providers({ children }: { readonly children: ReactNode }) {
  return (
    <EscritorioProvider>
      <ToastProvider>
        <TooltipProvider>
          {children}
          <NotificationBridge />
          <FixtureNativeConfirmHost />
        </TooltipProvider>
      </ToastProvider>
    </EscritorioProvider>
  );
}
