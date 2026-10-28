import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { Slot } from 'radix-ui';

// Button (docs/design/ux/componentes.md section 1). Variant names keep the shadcn vocabulary so other fronts can
// use them: default = primary (one per region), secondary/outline = secondary, ghost, destructive = danger
// (destructive action only), link. Sizes map to button.height.sm/md/lg. Only icon: aria-label + Tooltip.
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-button-gap rounded-control text-small font-medium whitespace-nowrap transition-colors duration-(--esc-motion-duration-fast) ease-ui disabled:pointer-events-none aria-disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-icon-sm",
  {
    variants: {
      variant: {
        default:
          'bg-button-primary-bg text-button-primary-text hover:bg-button-primary-bg-hover active:bg-button-primary-bg-pressed disabled:bg-button-disabled-bg disabled:text-button-disabled-text aria-disabled:bg-button-disabled-bg aria-disabled:text-button-disabled-text',
        secondary:
          'border border-button-secondary-border bg-button-secondary-bg text-button-secondary-text hover:border-button-secondary-border-hover hover:bg-button-secondary-bg-hover active:bg-button-secondary-bg-pressed disabled:border-button-disabled-border disabled:bg-button-disabled-bg disabled:text-button-disabled-text aria-disabled:border-button-disabled-border aria-disabled:text-button-disabled-text',
        outline:
          'border border-button-secondary-border bg-button-secondary-bg text-button-secondary-text hover:border-button-secondary-border-hover hover:bg-button-secondary-bg-hover active:bg-button-secondary-bg-pressed disabled:border-button-disabled-border disabled:bg-button-disabled-bg disabled:text-button-disabled-text aria-disabled:border-button-disabled-border aria-disabled:text-button-disabled-text',
        ghost:
          'bg-button-ghost-bg text-button-ghost-text hover:bg-button-ghost-bg-hover active:bg-button-ghost-bg-pressed disabled:text-button-disabled-text aria-disabled:text-button-disabled-text',
        destructive:
          'bg-button-danger-bg text-button-danger-text hover:bg-button-danger-bg-hover active:bg-button-danger-bg-pressed disabled:bg-button-disabled-bg disabled:text-button-disabled-text aria-disabled:bg-button-disabled-bg aria-disabled:text-button-disabled-text',
        link: 'text-fg-link underline-offset-4 hover:text-fg-link-hover hover:underline',
      },
      size: {
        default: 'h-button-height-md px-button-padding-x-md',
        xs: 'h-button-height-sm px-button-padding-x-sm text-caption',
        sm: 'h-button-height-sm px-button-padding-x-sm',
        lg: 'h-button-height-lg px-button-padding-x-lg',
        icon: 'size-button-height-md',
        'icon-xs': 'size-button-height-sm',
        'icon-sm': 'size-button-height-sm',
        'icon-lg': 'size-button-height-lg',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : 'button';

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
