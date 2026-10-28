// SEAM: owner sub A (docs/design/ux/componentes.md "EmptyState"; props are kept stable). Subs B and C import it.
// Icon + title + one sentence with the next step + at most one primary and one secondary action. The title is the
// h2 of the region.
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from 'cn';

export interface EmptyStateProps {
  readonly icon?: LucideIcon;
  readonly title: string;
  /** One sentence with the next step. */
  readonly description?: string;
  /** At most one action (a Button). */
  readonly action?: ReactNode;
  /** Optional second action (a secondary Button). */
  readonly secondaryAction?: ReactNode;
  readonly className?: string;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  secondaryAction,
  className,
}: EmptyStateProps) {
  return (
    <div
      role="status"
      className={cn(
        'mx-auto flex w-full max-w-empty-state-max-width flex-col items-center gap-stack-sm px-gutter-page py-stack-xl text-center',
        className,
      )}
    >
      {Icon ? (
        <Icon aria-hidden="true" className="size-empty-state-icon-size text-empty-state-icon" />
      ) : null}
      <h2 className="text-title-3 text-empty-state-title">{title}</h2>
      {description ? <p className="text-small text-empty-state-text">{description}</p> : null}
      {action || secondaryAction ? (
        <div className="mt-stack-xs flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}
