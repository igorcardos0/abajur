import { InlineError } from '@/components/feedback/inline-error';
import { Skeleton } from '@/components/ui/skeleton';
import { t } from '@/lib/i18n';

// Pieces shared by the sections of the agent panel (docs/design/ux/painel-agente.md section 6): the loading shape, the
// "nothing here" line and the error of ONE section (the other sections go on, `painel.error.section`).
export function SectionLoading() {
  return (
    <div aria-busy="true" className="flex flex-col gap-2">
      <span className="sr-only">{t('common.loading')}</span>
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
    </div>
  );
}

export function SectionEmpty({ text }: { readonly text: string }) {
  return <p className="text-small text-fg-secondary">{text}</p>;
}

export function SectionError({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <InlineError
      message={t('painel.error.section')}
      retryLabel={t('painel.error.retry')}
      onRetry={onRetry}
    />
  );
}
