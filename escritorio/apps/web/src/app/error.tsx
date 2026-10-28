'use client';

import { InlineError } from '@/components/feedback/inline-error';
import { PROBLEM_CATALOG } from '@escritorio/contracts';
import { t } from '@/lib/i18n';

// Error boundary of the route tree (inside the shell): the user sees the PT-BR catalog title and the next step, never
// the error message or stack (they may carry paths or content; docs/design/ux/README.md section 4).
export default function RouteError({
  reset,
}: {
  readonly error: Error;
  readonly reset: () => void;
}) {
  return (
    <div className="flex flex-col gap-stack-md p-gutter-page">
      <h1 className="text-title-2 text-fg-strong">{PROBLEM_CATALOG.INTERNAL_ERROR.title}</h1>
      <InlineError message={t('errors.internal-error')} onRetry={reset} />
    </div>
  );
}
