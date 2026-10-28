import { SearchX } from 'lucide-react';
import Link from 'next/link';

import { EmptyState } from '@/components/feedback/empty-state';
import { buttonVariants } from '@/components/ui/button';
import { PROBLEM_CATALOG } from '@escritorio/contracts';
import { t } from '@/lib/i18n';

export default function NotFound() {
  return (
    <div className="p-gutter-page">
      <h1 className="sr-only">{PROBLEM_CATALOG.NOT_FOUND.title}</h1>
      <EmptyState
        icon={SearchX}
        title={PROBLEM_CATALOG.NOT_FOUND.title}
        description={t('errors.not-found')}
        action={
          <Link href="/" className={buttonVariants()}>
            {t('escritorio.not-found.action')}
          </Link>
        }
      />
    </div>
  );
}
