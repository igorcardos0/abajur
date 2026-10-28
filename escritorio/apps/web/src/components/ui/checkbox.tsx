'use client';

import * as React from 'react';
import { cn } from 'cn';
import { CheckIcon } from 'lucide-react';
import { Checkbox as CheckboxPrimitive } from 'radix-ui';

// Checkbox (control.* tokens); the visual box is control.size, the hit area is padded by the caller's <label>.
function Checkbox({ className, ...props }: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        'peer size-control-size shrink-0 rounded-chip border border-control-border bg-input-bg transition-colors duration-(--esc-motion-duration-fast) disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-input-border-error data-[state=checked]:border-transparent data-[state=checked]:bg-control-checked-bg data-[state=checked]:text-control-checked-fg',
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current transition-none"
      >
        <CheckIcon aria-hidden="true" className="size-icon-sm" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
