'use client';

import * as React from 'react';
import { cn } from 'cn';

// SegmentedControl (docs/design/ux/componentes.md): 2-3 options, a radiogroup with roving tabindex and arrow keys.
export interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

export interface SegmentedControlProps<T extends string> {
  readonly value: T;
  readonly onValueChange: (value: T) => void;
  readonly options: readonly SegmentedOption<T>[];
  /** Accessible name of the group. */
  readonly 'aria-label': string;
  readonly className?: string;
}

function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  className,
  ...rest
}: SegmentedControlProps<T>) {
  const refs = React.useRef(new Map<T, HTMLButtonElement>());

  const move = (from: number, delta: number) => {
    const next = options[(from + delta + options.length) % options.length];
    if (!next) return;
    onValueChange(next.value);
    refs.current.get(next.value)?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={rest['aria-label']}
      className={cn(
        'inline-flex gap-0.5 rounded-control border border-chip-neutral-border bg-chip-neutral-bg p-0.5',
        className,
      )}
    >
      {options.map((option, index) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              if (node) refs.current.set(option.value, node);
              else refs.current.delete(option.value);
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => {
              onValueChange(option.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault();
                move(index, 1);
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault();
                move(index, -1);
              }
            }}
            className={cn(
              'h-button-height-sm min-w-target-default rounded-chip px-3 text-small font-medium transition-colors duration-(--esc-motion-duration-fast)',
              checked
                ? 'bg-surface-selected text-fg-strong'
                : 'text-chip-neutral-text hover:bg-surface-hover',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export { SegmentedControl };
