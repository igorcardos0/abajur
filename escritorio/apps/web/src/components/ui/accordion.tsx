'use client';

import * as React from 'react';
import { cn } from 'cn';
import { ChevronRightIcon } from 'lucide-react';
import { Accordion as AccordionPrimitive } from 'radix-ui';

// Accordion = panel sections (docs/design/ux/componentes.md): headers are buttons with aria-expanded.
function Accordion({ ...props }: React.ComponentProps<typeof AccordionPrimitive.Root>) {
  return <AccordionPrimitive.Root data-slot="accordion" {...props} />;
}

function AccordionItem({
  className,
  ...props
}: React.ComponentProps<typeof AccordionPrimitive.Item>) {
  return (
    <AccordionPrimitive.Item
      data-slot="accordion-item"
      className={cn('border-b border-line-subtle last:border-b-0', className)}
      {...props}
    />
  );
}

function AccordionTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof AccordionPrimitive.Trigger>) {
  return (
    <AccordionPrimitive.Header className="flex">
      <AccordionPrimitive.Trigger
        data-slot="accordion-trigger"
        className={cn(
          'flex min-h-target-default flex-1 items-center gap-2 rounded-control py-2 text-left text-body-strong text-panel-section-title transition-colors duration-(--esc-motion-duration-fast) disabled:pointer-events-none disabled:text-fg-disabled [&[data-state=open]>svg]:rotate-90',
          className,
        )}
        {...props}
      >
        <ChevronRightIcon
          aria-hidden="true"
          className="pointer-events-none size-icon-sm shrink-0 text-fg-secondary transition-transform duration-(--esc-motion-duration-fast)"
        />
        {children}
      </AccordionPrimitive.Trigger>
    </AccordionPrimitive.Header>
  );
}

function AccordionContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof AccordionPrimitive.Content>) {
  return (
    <AccordionPrimitive.Content
      data-slot="accordion-content"
      className="overflow-hidden text-small"
      {...props}
    >
      <div className={cn('pt-0 pb-4', className)}>{children}</div>
    </AccordionPrimitive.Content>
  );
}

export { Accordion, AccordionItem, AccordionTrigger, AccordionContent };
