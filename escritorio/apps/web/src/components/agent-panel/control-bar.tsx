'use client';

import { LoaderCircle, Mail, Pause, Play, Square } from 'lucide-react';
import { useId, type Ref } from 'react';

import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { tpc } from '@/components/confirm/pending-texts';
import { t } from '@/lib/i18n';

import { formatCountdown } from './countdown';
import type { Busy } from './use-agent-controls';

// ControlBar (docs/design/ux/componentes.md section 5): "Mandar mensagem", "Pausar" / "Retomar" and "Parar". A control that
// cannot be used keeps `aria-disabled` (it stays reachable by keyboard) and the reason is written under the bar and tied
// to the buttons. Each button is named with the agent ("Parar UI"). "Parar" has no dialog of its own: the main process
// opens the native one (confirmacoes.md C7) while the button reads "Confirmando no Windows…".
export interface ControlBarProps {
  readonly agentLabel: string;
  /** Why none of the controls can be used now, or `null`. */
  readonly blockedReason: string | null;
  readonly paused: boolean;
  readonly busy: Busy;
  readonly composerOpen: boolean;
  /** The agent was stopped or is stopping: it receives nothing more. */
  readonly halted: boolean;
  readonly stoppingText: string | null;
  readonly lastMaxPauseMs: number | null;
  readonly onMessage: () => void;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onStop: () => void;
  readonly messageRef?: Ref<HTMLButtonElement>;
  readonly stopRef?: Ref<HTMLButtonElement>;
}

export function ControlBar({
  agentLabel,
  blockedReason,
  paused,
  busy,
  composerOpen,
  halted,
  stoppingText,
  lastMaxPauseMs,
  onMessage,
  onPause,
  onResume,
  onStop,
  messageRef,
  stopRef,
}: ControlBarProps) {
  const reasonId = useId();
  const label = toSafeLabel(agentLabel, 40);
  const blocked = blockedReason !== null;
  const reason = blockedReason ?? stoppingText;
  const disabledBy = (extra: boolean) => (blocked || extra ? true : undefined);
  const describedBy = reason === null ? undefined : reasonId;
  const pauseTip =
    lastMaxPauseMs === null
      ? t('painel.pause.semantics')
      : t('painel.action.pause.tooltip', { max: formatCountdown(lastMaxPauseMs) });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {halted ? null : (
          <Button
            ref={messageRef}
            type="button"
            size="sm"
            variant="secondary"
            aria-disabled={disabledBy(composerOpen)}
            aria-describedby={describedBy}
            aria-label={tpc('painel.action.message.label', { rotulo: label })}
            onClick={() => {
              if (!blocked && !composerOpen) onMessage();
            }}
          >
            <Mail aria-hidden="true" />
            {t('painel.action.message')}
          </Button>
        )}
        {halted ? null : (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-disabled={disabledBy(busy !== null)}
                aria-describedby={describedBy}
                aria-label={
                  paused
                    ? tpc('painel.action.resume.label', { rotulo: label })
                    : tpc('painel.action.pause.label', { rotulo: label })
                }
                onClick={() => {
                  if (blocked || busy !== null) return;
                  if (paused) onResume();
                  else onPause();
                }}
              >
                {busy === 'pause' || busy === 'resume' ? (
                  <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
                ) : paused ? (
                  <Play aria-hidden="true" />
                ) : (
                  <Pause aria-hidden="true" />
                )}
                {paused ? t('painel.action.resume') : t('painel.action.pause')}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{paused ? t('painel.pause.semantics') : pauseTip}</TooltipContent>
          </Tooltip>
        )}
        {halted ? null : (
          <Button
            ref={stopRef}
            type="button"
            size="sm"
            variant="destructive"
            aria-disabled={disabledBy(busy === 'stop')}
            aria-describedby={describedBy}
            aria-label={tpc('painel.action.stop.label', { rotulo: label })}
            onClick={() => {
              if (!blocked && busy !== 'stop') onStop();
            }}
          >
            {busy === 'stop' ? (
              <LoaderCircle aria-hidden="true" className="motion-safe-anim animate-spin" />
            ) : (
              <Square aria-hidden="true" />
            )}
            {busy === 'stop' ? t('painel.action.stop.confirming') : t('painel.action.stop')}
          </Button>
        )}
      </div>
      {reason !== null ? (
        <p id={reasonId} className="text-small text-fg-secondary">
          {reason}
        </p>
      ) : null}
    </div>
  );
}
