import { Pause, TriangleAlert } from 'lucide-react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { formatCountdown } from '@/components/agent-panel/countdown';
import { t } from '@/lib/i18n';

import type { PauseState } from './control-store';

// PauseCounter (docs/design/ux/componentes.md section 5, painel-agente.md section 5.2): how long the pause still holds.
// `role="timer"` with `aria-live="off"`: it does not announce every second; the one-off announcements (start, one minute
// left, release) are made by the panel in its live region. Below `pause-counter.warn-before` (1 min) it changes to the
// warning style and offers "Parar agente" (the native dialog C7, opened by the main process through `stopAgent`).
export const WARN_BEFORE_MS = 60_000;

export interface PauseCounterProps {
  readonly pause: PauseState;
  readonly nowMs: number;
  readonly onStop?: (() => void) | undefined;
  readonly stopLabel?: string;
  readonly stopDisabled?: boolean;
}

export function remainingMs(pause: PauseState, nowMs: number): number {
  return Math.max(0, pause.expiresAtMs - nowMs);
}

export function PauseCounter({ pause, nowMs, onStop, stopLabel, stopDisabled }: PauseCounterProps) {
  const left = remainingMs(pause, nowMs);
  const warn = left <= WARN_BEFORE_MS;
  const time = formatCountdown(left);
  const share =
    pause.maxPauseMs > 0 ? Math.min(100, Math.max(0, (left / pause.maxPauseMs) * 100)) : 0;
  return (
    <div className="flex flex-col gap-2">
      <div
        role="timer"
        aria-live="off"
        aria-label={t('painel.pause.counter', { tempo: time })}
        data-warn={warn ? '' : undefined}
        className={cn(
          'flex items-start gap-2 text-small',
          warn ? 'text-pause-counter-warn-text' : 'text-pause-counter-text',
        )}
      >
        {warn ? (
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-icon-sm shrink-0" />
        ) : (
          <Pause aria-hidden="true" className="mt-0.5 size-icon-sm shrink-0" />
        )}
        <span>
          {warn
            ? t('painel.pause.warn', { tempo: time })
            : t('painel.pause.counter', { tempo: time })}
        </span>
      </div>
      <div
        aria-hidden="true"
        className="h-pause-counter-bar-height w-full overflow-hidden rounded-pill bg-pause-counter-bar-track"
      >
        <div
          className={cn('h-full', warn ? 'bg-pause-counter-bar-warn' : 'bg-pause-counter-bar-fill')}
          style={{ width: `${String(Math.round(share))}%` }}
        />
      </div>
      {warn && onStop ? (
        <Button
          type="button"
          size="sm"
          variant="destructive"
          className="w-fit"
          aria-disabled={stopDisabled ? true : undefined}
          onClick={() => {
            if (!stopDisabled) onStop();
          }}
        >
          {stopLabel ?? t('painel.pause.stop')}
        </Button>
      ) : null}
    </div>
  );
}
