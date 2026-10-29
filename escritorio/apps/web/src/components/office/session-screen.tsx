'use client';

import { SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';

import { useToast } from '@/components/feedback/toast';
import { EmptyState } from '@/components/feedback/empty-state';
import { InlineError } from '@/components/feedback/inline-error';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { MetricsView } from '@/components/metrics/metrics-view';
import { SessionConsole } from '@/components/console/session-console';
import { useShellActions } from '@/components/shell/app-shell';
import { usePageMeta } from '@/components/shell/page-meta';
import { useReadOnly } from '@/components/shell/read-only';
import { ROUTES, parseSessionTab, sessionHref, type SessionTab } from '@/components/shell/routes';
import { useOverview } from '@/components/shell/use-overview';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { isActive } from '@/components/building/building-model';
import { formatClock, sessionTitle } from '@/lib/format';
import { problemText } from '@/lib/format/problem';
import { useNow } from '@/lib/format/use-now';
import { t } from '@/lib/i18n';
import { useConnectionState, useEscritorio } from '@/lib/ipc';

import { OfficeView } from './office-view';
import { SessionHeader } from './session-header';
import { SessionStoppedBanner } from './session-stopped-banner';
import { useSessionSummary } from './use-session-summary';

// SessionScreen (`/sessao/?id=&aba=`; docs/design/ux/escritorio.md): header with tabs, then the tab body.
//  - Escritório: <OfficeView/> (scene, HUD, list, panel). Console: <SessionConsole/> (sub C), only `origin: "hosted"`.
//    Métricas: <MetricsView scope="session"/> (sub B). `aba` defaults to Escritório; `console` on an external session
//    falls back to Escritório.
//  - States: no id or session gone ("Esta sessão não existe mais" + "Voltar ao prédio"), loading, list error.
export function SessionScreen() {
  const params = useSearchParams();
  const id = params.get('id');
  const tab = parseSessionTab(params.get('aba'));
  if (!id) return <SessionNotFound />;
  return (
    <SessionBody sessionId={id} requestedTab={tab} focusPending={params.get('foco') === 'pedido'} />
  );
}

function SessionNotFound() {
  usePageMeta({ crumbs: [], titleName: null });
  return (
    <div className="p-gutter-page">
      <h1 tabIndex={-1} className="sr-only">
        {t('escritorio.not-found.title')}
      </h1>
      <EmptyState
        icon={SearchX}
        title={t('escritorio.not-found.title')}
        description={t('escritorio.not-found.body')}
        action={
          <Button asChild>
            <Link href={ROUTES.building}>{t('escritorio.not-found.action')}</Link>
          </Button>
        }
      />
    </div>
  );
}

function SessionBody({
  sessionId,
  requestedTab,
  focusPending,
}: {
  readonly sessionId: string;
  readonly requestedTab: SessionTab;
  readonly focusPending: boolean;
}) {
  const router = useRouter();
  const api = useEscritorio();
  const toast = useToast();
  const { openShortcuts } = useShellActions();
  const overview = useOverview();
  const connection = useConnectionState();
  const { reason: readOnlyReason } = useReadOnly();
  const lookup = useSessionSummary(sessionId, overview);
  const now = useNow();
  const showSkeleton = useDelayedFlag(lookup.status === 'loading');

  const session = lookup.status === 'found' ? lookup.session : null;
  const project =
    overview.projects.status === 'ready'
      ? overview.projects.data.items.find((p) => p.projectId === session?.projectId)
      : undefined;
  const projectName = project?.name ?? '';
  const label = session
    ? toSafeLabel(sessionTitle(session.title, Date.parse(session.startedAt), now), 120)
    : '';
  const shownProject = toSafeLabel(projectName || sessionId, 80);

  usePageMeta({
    crumbs: session ? [{ label: shownProject, href: ROUTES.building }, { label }] : [],
    titleName: session ? shownProject : null,
  });

  const stop = useCallback(async () => {
    const result = await api.stopSession({ sessionId });
    if (!result.ok) {
      const text = problemText(result.error);
      toast.show({
        kind: 'error',
        title: text.title,
        ...(text.nextStep ? { description: text.nextStep } : {}),
      });
    }
  }, [api, sessionId, toast]);

  if (lookup.status === 'not-found') return <SessionNotFound />;
  if (lookup.status === 'error') {
    return (
      <div className="flex flex-col gap-stack-md p-gutter-page">
        <h1 tabIndex={-1} className="text-title-1 text-fg-strong">
          {t('escritorio.error.title')}
        </h1>
        <InlineError
          message={t('escritorio.error.body')}
          retryLabel={t('escritorio.error.retry')}
          onRetry={lookup.refetch}
        />
      </div>
    );
  }
  if (lookup.status === 'loading' || !session) {
    return (
      <div aria-busy="true" className="flex flex-col gap-stack-md p-gutter-page">
        <h1 tabIndex={-1} className="sr-only">
          {t('common.loading')}
        </h1>
        {showSkeleton ? <Skeleton className="h-tabs-height" /> : null}
      </div>
    );
  }

  const hosted = session.origin === 'hosted';
  const tab: SessionTab = requestedTab === 'console' && !hosted ? 'escritorio' : requestedTab;
  const active = isActive(session);
  const stopBlockedReason =
    readOnlyReason ??
    (session.status === 'stopping'
      ? t('painel.control.unavailable.stopping')
      : !hosted && connection?.hooks === 'broken'
        ? t('painel.control.unavailable.hooks-broken')
        : !hosted && connection?.controlServer === 'down'
          ? t('painel.control.unavailable.control-down')
          : null);

  return (
    <Tabs
      value={tab}
      onValueChange={(next) => {
        router.replace(sessionHref(sessionId, parseSessionTab(next)));
      }}
      className="h-full min-h-0 gap-0"
    >
      <h1 tabIndex={-1} className="sr-only">
        {`${shownProject} · ${label}`}
      </h1>
      <SessionHeader
        sessionId={sessionId}
        hosted={hosted}
        canStop={active}
        stopBlockedReason={stopBlockedReason}
        stopLabel={t('escritorio.menu.stop-session.which', {
          projeto: shownProject,
          origem: hosted ? t('escritorio.origin.hosted') : t('escritorio.origin.external'),
          hora: formatClock(Date.parse(session.startedAt)),
        })}
        ended={!active}
        onStop={() => void stop()}
        onShortcuts={openShortcuts}
      />
      {hosted ? null : (
        <SessionStoppedBanner sessionId={sessionId} readOnly={readOnlyReason !== null} />
      )}
      <TabsContent value="escritorio" className="min-h-0 flex-1">
        <OfficeView
          session={session}
          projectName={shownProject}
          projectDir={project?.dir ?? null}
          sessionLabel={label}
        />
      </TabsContent>
      {hosted ? (
        <TabsContent value="console" className="min-h-0 flex-1 overflow-auto">
          <SessionConsole sessionId={sessionId} focusPending={focusPending} />
        </TabsContent>
      ) : null}
      <TabsContent value="metricas" className="min-h-0 flex-1 overflow-auto">
        <MetricsView scope="session" sessionId={sessionId} />
      </TabsContent>
    </Tabs>
  );
}
