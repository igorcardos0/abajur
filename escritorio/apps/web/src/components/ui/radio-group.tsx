'use client';

import * as React from 'react';
import { cn } from 'cn';
import { CircleIcon } from 'lucide-react';
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui';

function RadioGroup({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
  return (
    <RadioGroupPrimitive.Root
      data-slot="radio-group"
      className={cn('grid gap-3', className)}
      {...props}
    />
  );
}

// The circle is `control-size` (16 px), but the button around it is 24 x 24 px (WCAG 2.5.8 target size, QA-219): the extra
// 4 px on each side are transparent and taken back with a negative margin, so the layout is the same as a 16 px control.
function RadioGroupItem({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-item"
      className={cn(
        'group/radio -m-1 inline-flex size-6 shrink-0 items-center justify-center rounded-pill disabled:cursor-not-allowed disabled:opacity-60',
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className="relative aspect-square size-control-size shrink-0 rounded-pill border border-control-border bg-input-bg text-control-checked-bg transition-colors duration-(--esc-motion-duration-fast) group-aria-invalid/radio:border-input-border-error group-data-[state=checked]/radio:border-control-checked-bg"
      >
        <RadioGroupPrimitive.Indicator
          data-slot="radio-group-indicator"
          className="absolute inset-0 flex items-center justify-center"
        >
          <CircleIcon aria-hidden="true" className="size-2 fill-current" />
        </RadioGroupPrimitive.Indicator>
      </span>
    </RadioGroupPrimitive.Item>
  );
}

export { RadioGroup, RadioGroupItem };
