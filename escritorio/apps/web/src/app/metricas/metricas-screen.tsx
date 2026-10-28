'use client';

import { useRouter, useSearchParams } from 'next/navigation';

import { MetricsView } from '@/components/metrics/metrics-view';
import { usePageMeta } from '@/components/shell/page-meta';
import { projectMetricsHref } from '@/components/shell/routes';
import { t } from '@/lib/i18n';

// Metrics of a project (docs/design/ux/metricas.md): `/metricas/?projeto=<id>`; without the parameter the most recent
// project is shown, and the selector changes the parameter in place.
export function MetricasScreen() {
  const router = useRouter();
  const projectId = useSearchParams().get('projeto');
  usePageMeta({ crumbs: [{ label: t('metricas.title') }], titleName: t('metricas.title') });
  return (
    <div className="flex flex-col gap-stack-md p-inset-panel">
      <h1 tabIndex={-1} className="text-title-1 text-fg-strong">
        {t('metricas.title')}
      </h1>
      <MetricsView
        scope="project"
        projectId={projectId}
        onProjectChange={(id) => {
          router.replace(projectMetricsHref(id));
        }}
      />
    </div>
  );
}
