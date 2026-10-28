'use client';

import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from 'cn';

import { Input } from '@/components/ui/input';

export interface PasswordInputProps extends Omit<React.ComponentProps<'input'>, 'type'> {
  /** Accessible name of the show/hide toggle (microcopy of the screen that uses it). */
  readonly showLabel: string;
  readonly hideLabel: string;
}

// Secret field with a show/hide toggle (aria-pressed). Pasting is always allowed (WCAG 3.3.8).
function PasswordInput({ className, showLabel, hideLabel, ...props }: PasswordInputProps) {
  const [visible, setVisible] = React.useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <div className="relative">
      <Input
        {...props}
        type={visible ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        className={cn('pr-10', className)}
      />
      <button
        type="button"
        aria-pressed={visible}
        aria-label={visible ? hideLabel : showLabel}
        title={visible ? hideLabel : showLabel}
        onClick={() => {
          setVisible((v) => !v);
        }}
        className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-control text-fg-secondary hover:text-fg-strong"
      >
        <Icon aria-hidden="true" className="size-icon-sm" />
      </button>
    </div>
  );
}

export { PasswordInput };
