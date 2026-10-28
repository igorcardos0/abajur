'use client';

import Link from 'next/link';
import { useState } from 'react';

import { InlineError } from '@/components/feedback/inline-error';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { replayHref, sessionHref } from '@/components/shell/routes';
import type { SessionItem } from '@/components/shell/use-overview';
import { Button } from '@/components/ui/button';
import { formatClock } from '@/lib/format';
import { t } from '@/lib/i18n';
import { useConnectionState } from '@/lib/ipc';
import { useSceneController } from '@/lib/scene';

import { isActive } from '@/components/building/building-model';
import { SceneWorkspace, useSceneWorkspace } from './scene-workspace';

// OfficeView: the "Escritório" tab (docs/design/ux/escritorio.md). The scene controller follows the session live;
// the workspace draws the HUD, list and panel around it. Retrying remounts the controller (new attempt key).
// States: loading (backdrop + text after 300 ms, list skeleton), ready, empty (hint), error (retry / open the list),
// ended/stopped (seal + "Rever" / "Métricas"), stopping (HUD chip), reading stopped (veil + HUD text; strip G1).
export interface OfficeViewProps {
  readonly session: SessionItem;
  readonly projectName: string;
  readonly projectDir: string | null;
  readonly sessionLabel: string;
}

function SceneError({ onRetry }: { readonly onRetry: () => void }) {
  const { openList } = useSceneWorkspace();
  return (
    <div className="absolute inset-x-4 top-4">
      <InlineError
        message={`${t('escritorio.error.title')}. ${t('escritorio.error.body')}`}
        retryLabel={t('escritorio.error.retry')}
        onRetry={onRetry}
      >
        <Button type="button" variant="secondary" size="sm" onClick={openList}>
          {t('escritorio.error.open-list')}
        </Button>
      </InlineError>
    </div>
  );
}

function OfficeViewAttempt({
  session,
  projectName,
  projectDir,
  sessionLabel,
  onRetry,
}: OfficeViewProps & { readonly onRetry: () => void }) {
  const controller = useSceneController({ sessionId: session.sessionId, mode: 'live' });
  const connection = useConnectionState();
  const loading = controller.status === 'loading';
  const showLoading = useDelayedFlag(loading);
  const ended = !isActive(session);
  const stopping = session.status === 'stopping';
  const stopped = connection?.ingest === 'stopped' && !ended;
  const mainIsVisitor = controller.agents.find((a) => a.key === 'main')?.isVisitor === true;

  const seal = ended ? (
    <span
      role="status"
      className="rounded-chip border border-chip-neutral-border bg-chip-neutral-bg px-2 py-0.5 text-small text-chip-neutral-text"
    >
      {t('escritorio.ended.seal', { hora: formatClock(Date.parse(session.lastEventAt)) })}
    </span>
  ) : undefined;

  const trailing = ended ? (
    <div className="flex items-center gap-2">
      <Button asChild size="sm">
        <Link href={replayHref(session.sessionId)}>{t('escritorio.replay')}</Link>
      </Button>
      <Button asChild size="sm" variant="secondary">
        <Link href={sessionHref(session.sessionId, 'metricas')}>
          {t('escritorio.menu.metrics')}
        </Link>
      </Button>
    </div>
  ) : undefined;

  return (
    <SceneWorkspace
      mode="live"
      sessionId={session.sessionId}
      controller={controller}
      projectName={projectName}
      projectDir={projectDir}
      sessionLabel={sessionLabel}
      stopping={stopping}
      dimmed={stopped}
      listLoading={loading}
      {...(seal ? { seal } : {})}
      {...(trailing ? { hudTrailing: trailing } : {})}
      overlay={
        <>
          {loading && showLoading ? (
            <div
              role="status"
              aria-busy="true"
              className="absolute inset-0 flex items-center justify-center bg-scene-backdrop text-body text-fg-secondary"
            >
              {t('escritorio.loading')}
            </div>
          ) : null}
          {controller.status === 'error' ? <SceneError onRetry={onRetry} /> : null}
          {controller.status === 'empty' || (controller.status === 'ready' && mainIsVisitor) ? (
            <p
              role="status"
              className="absolute bottom-4 left-1/2 max-w-md -translate-x-1/2 rounded-card border border-hud-border bg-hud-bg px-3 py-2 text-center text-small text-hud-text"
            >
              {controller.status === 'empty'
                ? t('escritorio.empty.hint')
                : t('escritorio.empty.no-techlead')}
            </p>
          ) : null}
        </>
      }
    />
  );
}

export function OfficeView(props: OfficeViewProps) {
  const [attempt, setAttempt] = useState(0);
  return (
    <OfficeViewAttempt
      key={attempt}
      {...props}
      onRetry={() => {
        setAttempt((n) => n + 1);
      }}
    />
  );
}
