'use client';

import { MarkdownView } from '@/components/untrusted/markdown-view';
import { openExternal } from '@/components/untrusted/open-external';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { UntrustedContent } from '@/components/untrusted/untrusted-content';
import { t } from '@/lib/i18n';
import { useIpcQuery } from '@/lib/ipc';

import { SectionEmpty, SectionError, SectionLoading } from './section-parts';

// "Relatório" (RF-12): `getAgentReport` gives the report file of the agent or, when there is none, the
// `last_assistant_message` of its stop. Either way it is agent-written Markdown: `UntrustedContent` + `MarkdownView`,
// 64 KB and "Mostrar mais". Fetched only while the section is open.
export interface ReportSectionProps {
  readonly sessionId: string;
  readonly agentId: string | null;
  readonly agentLabel: string;
  readonly open: boolean;
  /** The agent already ended: an empty report means "terminou sem relatório", otherwise "aparece quando terminar". */
  readonly ended: boolean;
}

export function ReportSection({ sessionId, agentId, agentLabel, open, ended }: ReportSectionProps) {
  const report = useIpcQuery('getAgentReport', open ? { sessionId, agentId } : null);
  if (report.status === 'loading') return <SectionLoading />;
  if (report.status === 'error') return <SectionError onRetry={report.refetch} />;
  if (report.data.outcome === 'unavailable') {
    return <SectionEmpty text={ended ? t('painel.report.none') : t('painel.report.empty')} />;
  }
  const { markdown, relativePath } = report.data;
  return (
    <UntrustedContent origin={{ kind: 'report', agent: toSafeLabel(agentLabel, 40) }}>
      {relativePath === null ? null : (
        <p className="font-mono text-caption break-all text-untrusted-meta-text">
          {toSafeLabel(relativePath, 200)}
        </p>
      )}
      <MarkdownView source={markdown} onOpenExternal={openExternal} />
    </UntrustedContent>
  );
}
