'use client';

import { MetricTile } from '@/components/metrics/metric-tile';
import { formatDuration, formatNumber } from '@/lib/format';
import { t } from '@/lib/i18n';
import { useIpcQuery } from '@/lib/ipc';

import { SectionError, SectionLoading } from './section-parts';

// "Métricas" (painel-agente.md section 4): `getMetricsV1({ scope: 'agent' })` (contract v1.2, `getMetrics` is obsolete). A value
// the main could not compute is `null` and reads "indisponível", never 0 and never an estimate (premise P8). Fetched only
// while the section is open. The duration of an agent that is still working is PARTIAL (`open: true`, metricas.md v1.1 P-8):
// the time since it started up to `asOf`, shown with "em andamento" so nobody reads it as the final figure.
export interface MetricsSectionProps {
  readonly sessionId: string;
  readonly agentId: string | null;
  readonly open: boolean;
}

export function MetricsSection({ sessionId, agentId, open }: MetricsSectionProps) {
  const metrics = useIpcQuery(
    'getMetricsV1',
    open ? { scope: 'agent', sessionId, agentId } : null,
    { refetchOnSessionsChanged: [sessionId] },
  );
  if (metrics.status === 'loading') return <SectionLoading />;
  if (metrics.status === 'error') return <SectionError onRetry={metrics.refetch} />;
  // The query is asked with `scope: 'agent'`; any other shape is an answer the section cannot show.
  if (metrics.data.scope !== 'agent') return <SectionError onRetry={metrics.refetch} />;
  const { tokens, toolCalls, toolErrors: errors } = metrics.data;
  // `elapsedMs` equals the partial `durationMs` of an open agent; it only matters for a main that predates v1.1 (null duration).
  const durationMs = metrics.data.durationMs ?? (metrics.data.open ? metrics.data.elapsedMs : null);
  const unavailable = t('painel.metrics.unavailable');
  return (
    <div className="grid grid-cols-2 gap-2">
      <MetricTile
        label={t('painel.metrics.duration')}
        value={durationMs === null ? null : formatDuration(durationMs)}
        {...(durationMs !== null && metrics.data.open
          ? { details: [t('metricas.duration.in-progress')] }
          : {})}
        unavailableReason={unavailable}
      />
      <MetricTile label={t('painel.metrics.tools')} value={formatNumber(toolCalls)} />
      <MetricTile label={t('painel.metrics.errors')} value={formatNumber(errors)} />
      <MetricTile
        label={t('painel.metrics.tokens-in')}
        value={tokens === null ? null : formatNumber(tokens.input)}
        unavailableReason={unavailable}
      />
      <MetricTile
        label={t('painel.metrics.tokens-out')}
        value={tokens === null ? null : formatNumber(tokens.output)}
        unavailableReason={unavailable}
      />
      <MetricTile
        label={t('painel.metrics.tokens-cache')}
        value={tokens === null ? null : formatNumber(tokens.cacheCreation + tokens.cacheRead)}
        unavailableReason={unavailable}
      />
    </div>
  );
}
