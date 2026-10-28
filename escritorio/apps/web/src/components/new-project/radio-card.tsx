'use client';

import { TriangleAlert } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cn } from 'cn';

import { RadioGroupItem } from '@/components/ui/radio-group';

// RadioCardGroup item (docs/design/ux/componentes.md section 8): a radio with a title and a description tied by
// `aria-describedby`, drawn as a card. `warning` is the text shown right under the option once it is chosen (the permissive
// modes): it is read when the option is selected (`role="status"`) and uses the warning-banner tokens. `tag` is the small
// label next to the title ("confirmação no Windows").
export interface RadioCardProps {
  readonly value: string;
  readonly checked: boolean;
  readonly title: string;
  readonly help?: string;
  readonly tag?: string;
  readonly warning?: string;
  readonly disabled?: boolean;
  /** Extra content under the description (the "Chave não configurada" line of the access option). */
  readonly children?: ReactNode;
}

export function RadioCard({
  value,
  checked,
  title,
  help,
  tag,
  warning,
  disabled,
  children,
}: RadioCardProps) {
  const id = useId();
  const helpId = `${id}-help`;
  return (
    <div className="flex flex-col gap-2">
      <div
        className={cn(
          'flex items-start gap-3 rounded-card border p-3',
          checked ? 'border-line-strong bg-surface-selected' : 'border-card-border bg-card-bg',
        )}
      >
        <RadioGroupItem
          id={id}
          value={value}
          disabled={disabled}
          aria-describedby={help === undefined ? undefined : helpId}
          className="-mt-0.5"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <label
            htmlFor={id}
            className="flex flex-wrap items-center gap-2 text-small font-medium text-fg-strong"
          >
            {title}
            {tag ? (
              <span className="rounded-chip border border-banner-warning-border bg-banner-warning-bg px-chip-padding-x-md text-caption text-banner-warning-text">
                {tag}
              </span>
            ) : null}
          </label>
          {help === undefined ? null : (
            <p id={helpId} className="text-small text-fg-secondary">
              {help}
            </p>
          )}
          {children}
        </div>
      </div>
      {checked && warning ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-card border border-banner-warning-border bg-banner-warning-bg p-banner-padding text-small text-banner-warning-text"
        >
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-icon-md shrink-0" />
          {warning}
        </p>
      ) : null}
    </div>
  );
}
