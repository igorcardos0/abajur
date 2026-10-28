'use client';

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { Tabs as TabsPrimitive } from 'radix-ui';

// Tabs (docs/design/ux/componentes.md section 1): tabs.* tokens. `line` is the session tab bar (indicator under
// the active tab); `default` is the same with a filled strip.
function Tabs({
  className,
  orientation = 'horizontal',
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      orientation={orientation}
      className={cn('group/tabs flex gap-2 data-[orientation=horizontal]:flex-col', className)}
      {...props}
    />
  );
}

const tabsListVariants = cva(
  'group/tabs-list inline-flex w-fit items-center justify-center text-tabs-text group-data-[orientation=horizontal]/tabs:h-tabs-height group-data-[orientation=vertical]/tabs:h-fit group-data-[orientation=vertical]/tabs:flex-col',
  {
    variants: {
      variant: {
        default: 'gap-1 rounded-control bg-surface-raised p-1',
        line: 'gap-1 bg-transparent',
      },
    },
    defaultVariants: {
      variant: 'line',
    },
  },
);

function TabsList({
  className,
  variant = 'line',
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    />
  );
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        'relative inline-flex h-full items-center justify-center gap-1.5 rounded-control px-3 text-small font-medium whitespace-nowrap text-tabs-text transition-colors duration-(--esc-motion-duration-fast) ease-ui hover:text-tabs-text-hover disabled:pointer-events-none disabled:text-fg-disabled data-[state=active]:text-tabs-text-active [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-icon-sm',
        'after:absolute after:inset-x-2 after:bottom-0 after:h-(--esc-tabs-indicator-width) after:bg-tabs-indicator after:opacity-0 data-[state=active]:after:opacity-100',
        'group-data-[variant=default]/tabs-list:data-[state=active]:bg-surface-pressed',
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn('flex-1', className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants };
