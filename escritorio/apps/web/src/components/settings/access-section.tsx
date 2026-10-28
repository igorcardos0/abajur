'use client';

import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { t } from '@/lib/i18n';
import { useIpcQuery } from '@/lib/ipc';

import { ApiKeyForm } from './api-key-form';
import { SectionCard } from './section-card';

// "Acesso" (configuracoes.md section 5): the state of the API key (`getApiKeyStatus`, which never carries the key) and the
// form to save, replace or remove it, plus the fixed note about the two ways a hosted project can access Claude.
export function AccessSection() {
  const status = useIpcQuery('getApiKeyStatus', {});
  const slow = useDelayedFlag(status.status === 'loading');
  return (
    <SectionCard
      title={t('config.access.title')}
      loading={status.status === 'loading' && slow}
      onRetry={status.status === 'error' ? status.refetch : undefined}
    >
      {status.status === 'ready' ? (
        <div className="flex flex-col gap-stack-md">
          <ApiKeyForm configured={status.data.configured} onChanged={status.refetch} />
          <p className="text-small text-fg-secondary">{t('config.access.login-note')}</p>
        </div>
      ) : null}
    </SectionCard>
  );
}
