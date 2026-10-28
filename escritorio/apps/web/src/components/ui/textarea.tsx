import * as React from 'react';
import { cn } from 'cn';

import { fieldClasses } from '@/components/ui/input';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'flex field-sizing-content min-h-input-textarea-min-height py-2',
        fieldClasses,
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
