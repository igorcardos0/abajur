'use client';

import { useId } from 'react';
import { cn } from 'cn';

import { NativeOption, NativeSelect } from '@/components/ui/native-select';

// A native select with its visible label above it (docs/design/ux/acessibilidade.md section 11: every field has a
// visible label). The <label htmlFor> names the combobox.
export interface LabeledSelectOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

export interface LabeledSelectProps<T extends string> {
  readonly label: string;
  readonly value: T;
  readonly onValueChange: (value: T) => void;
  readonly options: readonly LabeledSelectOption<T>[];
  readonly className?: string;
  readonly triggerClassName?: string;
}

function LabeledSelect<T extends string>({
  label,
  value,
  onValueChange,
  options,
  className,
  triggerClassName,
}: LabeledSelectProps<T>) {
  const id = useId();
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label htmlFor={id} className="text-caption text-fg-secondary">
        {label}
      </label>
      <NativeSelect
        id={id}
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value as T);
        }}
        className={cn('min-w-36', triggerClassName)}
      >
        {options.map((option) => (
          <NativeOption key={option.value} value={option.value}>
            {option.label}
          </NativeOption>
        ))}
      </NativeSelect>
    </div>
  );
}

export { LabeledSelect };
