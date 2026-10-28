import { cn } from 'cn';

// Kbd (kbd.* tokens). `spoken` is the text screen readers get ("Control mais Shift mais L"); the visible keys are
// aria-hidden so they are not read twice.
export interface KbdProps extends Omit<React.ComponentProps<'kbd'>, 'children'> {
  /** Visible key caps, in order: ['Ctrl', 'Shift', 'L']. */
  readonly keys: readonly string[];
  /** Full spoken form. When omitted the keys are read as they appear. */
  readonly spoken?: string;
}

function Kbd({ keys, spoken, className, ...props }: KbdProps) {
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      {spoken ? <span className="sr-only">{spoken}</span> : null}
      {keys.map((key, index) => (
        <kbd
          key={`${key}-${String(index)}`}
          aria-hidden={spoken ? true : undefined}
          className="inline-flex h-kbd-height min-w-kbd-height items-center justify-center rounded-chip border border-kbd-border bg-kbd-bg px-1.5 font-mono text-caption text-kbd-text"
          {...props}
        >
          {key}
        </kbd>
      ))}
    </span>
  );
}

export { Kbd };
