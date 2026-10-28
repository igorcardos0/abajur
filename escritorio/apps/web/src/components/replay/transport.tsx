'use client';

import { ListTree, Pause, Play, SkipBack, StepBack, StepForward } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { moveWithinToolbar } from '@/components/ui/toolbar-keys';
import { formatClock, formatClockSeconds, formatElapsed } from '@/lib/format';
import { tp } from '@/lib/format/pending-texts';
import { t } from '@/lib/i18n';
import type { MarkerKind, SceneClock, TimelineMarker } from '@/lib/scene/types';

import { MarkerGlyph } from './marker-glyph';
import { MARKER_KINDS, MARKER_LABEL, SPEEDS, type ReplayAction } from './marker-model';

// ReplayTransport (docs/design/ux/componentes.md section 9; replay.md section 3.1): the controls under the scene.
//  `toolbar` with: start, previous marker, play/pause (the accessible name flips), next marker, speed (0.5x-16x, a radio
//  menu), "00:40:04 / 02:13:20 · 09:52:04" and the "Marcadores" popover (legend with on/off per type + the list of
//  markers to jump to, for people who do not use the mouse).
export interface ReplayTransportProps {
  readonly clock: SceneClock;
  readonly enabledKinds: ReadonlySet<MarkerKind>;
  readonly onToggleKind: (kind: MarkerKind) => void;
  readonly onAction: (action: ReplayAction) => void;
  readonly onJump: (marker: TimelineMarker) => void;
  /** The events are still coming in ("Carregando o resto da execução…"). */
  readonly loadingRest: boolean;
}

export function ReplayTransport({
  clock,
  enabledKinds,
  onToggleKind,
  onAction,
  onJump,
  loadingRest,
}: ReplayTransportProps) {
  const toolbar = useRef<HTMLDivElement>(null);
  const playLabel = clock.playing ? t('replay.pause') : t('replay.play');
  const sorted = [...clock.markers].sort((a, b) => a.atMs - b.atMs);

  return (
    <div
      ref={toolbar}
      role="toolbar"
      aria-label={tp('replay.transport.label')}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        moveWithinToolbar(event, toolbar.current);
      }}
      className="flex flex-wrap items-center gap-2"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t('replay.start')}
        title={t('replay.start')}
        onClick={() => {
          onAction({ type: 'seek-to', positionMs: 0 });
        }}
      >
        <SkipBack aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t('replay.prev-marker')}
        title={t('replay.prev-marker')}
        onClick={() => {
          onAction({ type: 'marker', direction: -1 });
        }}
      >
        <StepBack aria-hidden="true" />
      </Button>
      <Button
        type="button"
        size="icon"
        aria-label={playLabel}
        title={playLabel}
        onClick={() => {
          onAction({ type: 'toggle' });
        }}
      >
        {clock.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t('replay.next-marker')}
        title={t('replay.next-marker')}
        onClick={() => {
          onAction({ type: 'marker', direction: 1 });
        }}
      >
        <StepForward aria-hidden="true" />
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label={`${t('replay.speed')}: ${t('replay.speed.value', { n: clock.speed })}`}
          >
            {t('replay.speed.value', { n: clock.speed })}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuRadioGroup
            value={String(clock.speed)}
            onValueChange={(value) => {
              clock.setSpeed(Number(value));
            }}
          >
            {SPEEDS.map((speed) => (
              <DropdownMenuRadioItem key={speed} value={String(speed)}>
                {t('replay.speed.value', { n: speed })}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <p className="text-small text-fg-secondary tabular-nums">
        <span>
          {t('replay.time', {
            decorrido: formatElapsed(clock.positionMs),
            total: formatElapsed(clock.durationMs),
          })}
        </span>
        {' · '}
        <span>
          {t('replay.clock', { hora: formatClockSeconds(clock.startedAtMs + clock.positionMs) })}
        </span>
      </p>

      {loadingRest ? (
        <p role="status" className="text-caption text-fg-tertiary">
          {t('replay.loading-rest')}
        </p>
      ) : null}

      <div className="ml-auto">
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="secondary" size="sm">
              <ListTree aria-hidden="true" />
              {t('replay.markers')}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="flex max-h-[70vh] w-80 flex-col gap-3">
            <section aria-label={tp('replay.timeline.legend')} className="flex flex-col gap-2">
              {MARKER_KINDS.map((kind) => {
                const id = `marker-kind-${kind}`;
                return (
                  <div key={kind} className="flex items-center justify-between gap-3">
                    <label htmlFor={id} className="flex items-center gap-2 text-small">
                      <MarkerGlyph kind={kind} />
                      {t(MARKER_LABEL[kind])}
                    </label>
                    <Switch
                      id={id}
                      size="sm"
                      checked={enabledKinds.has(kind)}
                      onCheckedChange={() => {
                        onToggleKind(kind);
                      }}
                    />
                  </div>
                );
              })}
            </section>
            <section
              aria-label={tp('replay.timeline.jump')}
              className="flex min-h-0 flex-col gap-1"
            >
              <h3 className="text-small font-medium text-fg-strong">
                {tp('replay.timeline.jump')}
              </h3>
              <ul className="max-h-56 overflow-y-auto">
                {sorted
                  .filter((marker) => enabledKinds.has(marker.kind))
                  .map((marker) => (
                    <li key={marker.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onJump(marker);
                        }}
                        className="flex min-h-target-default w-full items-center gap-2 rounded-control px-2 text-left text-small hover:bg-menu-item-hover"
                      >
                        <MarkerGlyph kind={marker.kind} />
                        <span className="min-w-0 truncate">
                          {formatClock(clock.startedAtMs + marker.atMs)} · {marker.label}
                        </span>
                      </button>
                    </li>
                  ))}
              </ul>
            </section>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
