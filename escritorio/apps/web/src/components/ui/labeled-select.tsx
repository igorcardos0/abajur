'use client';

import { useId } from 'react';
import { cn } from 'cn';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// A Select with its visible label above it (docs/design/ux/acessibilidade.md section 11: every field has a visible
// label). The label names the combobox through aria-labelledby.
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
      <span id={id} className="text-caption text-fg-secondary">
        {label}
      </span>
      <Select
        value={value}
        onValueChange={(next) => {
          onValueChange(next as T);
        }}
      >
        <SelectTrigger aria-labelledby={id} className={cn('min-w-36', triggerClassName)}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export { LabeledSelect };
