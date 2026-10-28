'use client';

import { useId, type ReactNode } from 'react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { useIpcLink } from '@/lib/ipc';

// Read-only mode (docs/design/ux/README.md section 5, G8): while the window is not `connected` to the app, the screen
// that is open stays readable but every control that calls the main is disabled, and says why. Controls of the agent
// panel and of the console read the same `useIpcLink` (front C).
export interface ReadOnly {
  readonly readOnly: boolean;
  /** The sentence that says why a control is off, or `null` while connected. */
  readonly reason: string | null;
}

export function useReadOnly(): ReadOnly {
  const link = useIpcLink();
  // Same sentence as the agent panel and the console (`ipc.readonly.*`): one voice for the whole read-only mode.
  if (link === 'connected') return { readOnly: false, reason: null };
  return {
    readOnly: true,
    reason: t(link === 'reconnecting' ? 'ipc.readonly.reconnecting' : 'ipc.readonly.unavailable'),
  };
}

/**
 * A button that only exists to explain itself: focusable (`aria-disabled`, not `disabled`), it does nothing, and the reason
 * is its accessible description and its hover text.
 */
export function ReadOnlyButton({
  reason,
  children,
  variant,
  size,
  className,
}: {
  readonly reason: string;
  readonly children: ReactNode;
  readonly variant?: 'default' | 'secondary';
  readonly size?: 'default' | 'sm';
  readonly className?: string;
}) {
  const id = useId();
  return (
    <span title={reason} className={cn('inline-flex', className)}>
      <Button
        type="button"
        aria-disabled="true"
        aria-describedby={id}
        {...(variant ? { variant } : {})}
        {...(size ? { size } : {})}
      >
        {children}
      </Button>
      <span id={id} className="sr-only">
        {reason}
      </span>
    </span>
  );
}
