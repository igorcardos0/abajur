import * as React from 'react';
import { cn } from 'cn';

// Input (docs/design/ux/componentes.md section 1): input.* tokens. A <label> is always required by the caller;
// errors go through aria-invalid + aria-describedby.
const fieldClasses =
  'w-full min-w-0 rounded-control border border-input-border bg-input-bg px-input-padding-x text-small text-input-text transition-colors duration-(--esc-motion-duration-fast) ease-ui placeholder:text-input-placeholder hover:border-input-border-hover focus-visible:border-input-border-focus disabled:cursor-not-allowed disabled:border-input-disabled-border disabled:bg-input-disabled-bg disabled:text-input-disabled-text aria-invalid:border-input-border-error';

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn('h-input-height', fieldClasses, className)}
      {...props}
    />
  );
}

export { Input, fieldClasses };
