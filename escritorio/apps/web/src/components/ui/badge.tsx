import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { Slot } from 'radix-ui';

// Neutral/accent labels. State and area chips have their own components (components/agent/).
const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center gap-chip-gap overflow-hidden rounded-chip border border-transparent px-chip-padding-x-md h-chip-height-md text-caption font-medium whitespace-nowrap [&>svg]:pointer-events-none [&>svg]:size-icon-xs',
  {
    variants: {
      variant: {
        default: 'border-accent-soft-border bg-accent-soft-bg text-accent-soft-text',
        secondary: 'border-chip-neutral-border bg-chip-neutral-bg text-chip-neutral-text',
        destructive:
          'border-feedback-danger-soft-border bg-feedback-danger-soft-bg text-feedback-danger-soft-text',
        outline: 'border-line-component text-fg-primary',
        ghost: 'text-fg-secondary',
        link: 'text-fg-link underline-offset-4 [a&]:hover:underline',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function Badge({
  className,
  variant = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'span';

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
