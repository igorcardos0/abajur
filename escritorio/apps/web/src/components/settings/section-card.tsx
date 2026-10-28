import type { ReactNode } from 'react';
import { useId } from 'react';
import { cn } from 'cn';

import { InlineError } from '@/components/feedback/inline-error';
import { Skeleton } from '@/components/ui/skeleton';
import { t } from '@/lib/i18n';

// The card of one settings section (docs/design/ux/configuracoes.md): an `h2`, then the content. `loading` shows the
// skeleton of the card (the caller decides after 300 ms) and `error` the "Não deu para ler esta configuração" strip with
// "Tentar de novo"; the rest of the screen keeps working.
export interface SectionCardProps {
  readonly title: string;
  readonly children?: ReactNode;
  readonly loading?: boolean;
  readonly onRetry?: (() => void) | undefined;
  readonly className?: string;
}

export function SectionCard({
  title,
  children,
  loading = false,
  onRetry,
  className,
}: SectionCardProps) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      aria-busy={loading ? true : undefined}
      className={cn(
        'flex max-w-3xl flex-col gap-stack-md rounded-card border border-card-border bg-card-bg p-card-padding',
        className,
      )}
    >
      <h2 id={titleId} className="text-title-2 text-fg-strong">
        {title}
      </h2>
      {onRetry ? (
        <InlineError
          message={t('config.error.read')}
          retryLabel={t('config.error.retry')}
          onRetry={onRetry}
        />
      ) : loading ? (
        <div className="flex flex-col gap-2">
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-8 w-40" />
        </div>
      ) : (
        children
      )}
    </section>
  );
}
