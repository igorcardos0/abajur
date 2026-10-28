'use client';

import * as React from 'react';
import { cn } from 'cn';
import { Progress as ProgressPrimitive } from 'radix-ui';

// Progress (progress.* tokens). `value` undefined/null = indeterminate (role="progressbar" without a value).
function Progress({
  className,
  value,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  const indeterminate = value === undefined || value === null;
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={indeterminate ? null : value}
      className={cn(
        'relative h-progress-height w-full overflow-hidden rounded-pill bg-progress-track',
        className,
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className={cn(
          'h-full bg-progress-fill transition-transform duration-(--esc-motion-duration-ui) ease-ui',
          indeterminate ? 'motion-safe-anim w-1/3 animate-pulse' : 'w-full',
        )}
        {...(indeterminate ? {} : { style: { transform: `translateX(-${String(100 - value)}%)` } })}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
