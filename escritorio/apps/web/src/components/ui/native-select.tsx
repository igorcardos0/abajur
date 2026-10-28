import * as React from 'react';
import { cn } from 'cn';
import { ChevronDownIcon } from 'lucide-react';

import { fieldClasses } from '@/components/ui/input';

// Native <select> styled with the input.* tokens. It replaces the Radix Select: the Radix popper writes inline `style`
// attributes (Viewport, react-remove-scroll) that the app CSP (`style-src` without 'unsafe-inline') blocks. The browser
// gives the combobox role, the name from <label>/aria-*, the keyboard (arrows, type-ahead, Home/End, Enter/Esc) and
// the list for free. The caller always supplies a visible <label> (docs/design/ux/acessibilidade.md section 11) or an
// aria-label.
function NativeSelect({
  className,
  wrapperClassName,
  size = 'default',
  children,
  ...props
}: Omit<React.ComponentProps<'select'>, 'size'> & {
  size?: 'sm' | 'default';
  wrapperClassName?: string;
}) {
  return (
    <div className={cn('relative inline-flex w-fit', wrapperClassName)}>
      <select
        data-slot="native-select"
        data-size={size}
        className={cn(
          'appearance-none truncate py-0 pr-8 data-[size=default]:h-input-height data-[size=sm]:h-button-height-sm',
          fieldClasses,
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDownIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2 size-icon-sm -translate-y-1/2 text-fg-secondary"
      />
    </div>
  );
}

function NativeOption({ className, ...props }: React.ComponentProps<'option'>) {
  return <option className={cn('bg-menu-bg text-menu-item-text', className)} {...props} />;
}

export { NativeOption, NativeSelect };
