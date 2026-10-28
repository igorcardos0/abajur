'use client';

import * as React from 'react';
import { cn } from 'cn';
import { Switch as SwitchPrimitive } from 'radix-ui';

// Switch (control.track-*/thumb-* tokens). role="switch" + aria-checked come from Radix.
function Switch({
  className,
  size = 'default',
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: 'sm' | 'default';
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        'peer group/switch inline-flex shrink-0 items-center rounded-pill border border-control-track-off-border transition-colors duration-(--esc-motion-duration-fast) ease-ui disabled:cursor-not-allowed disabled:opacity-60 data-[size=default]:h-6 data-[size=default]:w-10 data-[size=sm]:h-5 data-[size=sm]:w-8 data-[state=checked]:border-transparent data-[state=checked]:bg-control-track-on-bg data-[state=unchecked]:bg-control-track-off-bg',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block rounded-pill transition-transform duration-(--esc-motion-duration-fast) ease-ui group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 data-[state=checked]:translate-x-[calc(100%+4px)] data-[state=checked]:bg-control-thumb-on data-[state=unchecked]:translate-x-1 data-[state=unchecked]:bg-control-thumb-off"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
