'use client';

import {
  Ellipsis,
  LayoutList,
  Minus,
  Plus,
  SunMoon,
  Users,
  CircleDot,
  LoaderCircle,
  Unplug,
} from 'lucide-react';
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from 'cn';

import { StateCountChip } from '@/components/agent/state-count-chip';
import { STATUS_ORDER } from '@/components/agent/status-meta';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { moveWithinToolbar } from '@/components/ui/toolbar-keys';
import { toSafeLabel } from '@/components/untrusted/sanitize';
import { formatClock } from '@/lib/format';
import { t } from '@/lib/i18n';
import type { UiPrefs } from '@/lib/prefs';
import type { AgentUiStatus, AgentView } from '@/lib/scene/types';

import type { Wave } from './board-model';
import { SoundControl, type SoundSettings } from './sound-control';

// Hud (docs/design/ux/componentes.md section 4; escritorio.md section 3): the bar over the top of the scene.
//  `toolbar` with arrow-key movement between its controls. Order: project and session · wave (when known) · counts by
//  state (only non-zero, clickable filters) · connection · day/night · sound · zoom · list · more (⋯).
//  Compact band: the counts fold into "11 agentes ▾" and day/night, sound and zoom move into the ⋯ menu.
//  Replay: the connection becomes the Replay seal (`seal` prop) and agent controls are not offered.
export interface HudConnection {
  readonly ingest: 'live' | 'catching_up' | 'stopped' | null;
  readonly lastEventAt: string | null;
}

export interface HudProps {
  readonly mode: 'live' | 'replay';
  readonly compact: boolean;
  readonly projectLabel: string;
  /** Folder shown as the tooltip of the project label (user data, plain text). */
  readonly projectDir: string | null;
  readonly wave: Wave | null;
  /** Board trigger (popover) placed next to the wave. */
  readonly board?: ReactNode;
  readonly agents: readonly AgentView[];
  readonly stateFilter: AgentUiStatus | null;
  readonly onStateFilter: (status: AgentUiStatus) => void;
  readonly connection: HudConnection;
  /** Replay seal or session-ended seal shown instead of the connection. */
  readonly seal?: ReactNode;
  readonly stopping: boolean;
  readonly dayNight: UiPrefs['dayNight'];
  readonly onDayNight: (value: UiPrefs['dayNight']) => void;
  readonly sound: SoundSettings | null;
  readonly onSound: (next: SoundSettings) => void;
  readonly zoom: number;
  readonly onZoom: (change: 'in' | 'out' | 'reset') => void;
  readonly listOpen: boolean;
  readonly onToggleList: () => void;
  readonly frozen: boolean;
  readonly onToggleFrozen: () => void;
  readonly onShowAll: () => void;
  readonly onShortcuts: () => void;
  readonly trailing?: ReactNode;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;

const CONNECTION_VIEW = {
  live: { icon: CircleDot, tone: 'text-connection-live-text' },
  catching_up: { icon: LoaderCircle, tone: 'text-connection-catching-up-text' },
  stopped: { icon: Unplug, tone: 'text-connection-stopped-text' },
} as const;

/** Counts of the agents in the office now, by state. */
export function countByStatus(agents: readonly AgentView[]): Map<AgentUiStatus, number> {
  const counts = new Map<AgentUiStatus, number>();
  for (const agent of agents) {
    if (!agent.present) continue;
    counts.set(agent.status, (counts.get(agent.status) ?? 0) + 1);
  }
  return counts;
}

function ConnectionText({ connection }: { readonly connection: HudConnection }) {
  if (connection.ingest === null) return null;
  const view = CONNECTION_VIEW[connection.ingest];
  const Icon = view.icon;
  const text =
    connection.ingest === 'live'
      ? t('escritorio.connection.live')
      : connection.ingest === 'catching_up'
        ? t('escritorio.connection.catching-up')
        : t('escritorio.connection.stopped', {
            hora: connection.lastEventAt
              ? formatClock(Date.parse(connection.lastEventAt))
              : t('common.unavailable'),
          });
  return (
    <span
      role="status"
      className={cn('inline-flex items-center gap-1 text-small whitespace-nowrap', view.tone)}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          'size-icon-sm',
          connection.ingest === 'catching_up' && 'motion-safe-anim animate-spin',
        )}
      />
      {text}
    </span>
  );
}

export function Hud(props: HudProps) {
  const {
    mode,
    compact,
    agents,
    stateFilter,
    onStateFilter,
    zoom,
    onZoom,
    dayNight,
    onDayNight,
    sound,
    onSound,
  } = props;
  const toolbar = useRef<HTMLDivElement>(null);
  const counts = countByStatus(agents);
  const total = Array.from(counts.values()).reduce((a, b) => a + b, 0);
  const needsYou = counts.get('needs-you') ?? 0;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    moveWithinToolbar(event, toolbar.current);
  };

  const chips = STATUS_ORDER.map((status) => {
    const count = counts.get(status) ?? 0;
    if (count === 0) return null;
    return (
      <StateCountChip
        key={status}
        status={status}
        count={count}
        pressed={stateFilter === status}
        onClick={() => {
          onStateFilter(status);
        }}
      />
    );
  });

  const dayNightItems = (
    <DropdownMenuRadioGroup
      value={dayNight}
      onValueChange={(value) => {
        onDayNight(value as UiPrefs['dayNight']);
      }}
    >
      <DropdownMenuRadioItem value="auto">
        {t('escritorio.hud.daynight.auto')}
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="night">
        {t('escritorio.hud.daynight.night')}
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="day">{t('escritorio.hud.daynight.day')}</DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  );

  return (
    <div
      ref={toolbar}
      role="toolbar"
      aria-label={t('escritorio.hud.label')}
      onKeyDown={onKeyDown}
      className="flex min-h-hud-height flex-wrap items-center gap-hud-gap rounded-(--esc-hud-radius) border border-hud-border bg-hud-bg p-hud-padding text-small text-hud-text"
    >
      <span
        className="min-w-0 max-w-72 truncate font-medium text-fg-strong"
        title={props.projectDir ? toSafeLabel(props.projectDir, 200) : undefined}
      >
        {props.projectLabel}
      </span>

      {props.wave ? (
        <span className="whitespace-nowrap text-hud-meta-text">
          {t('escritorio.hud.wave', { atual: props.wave.current, total: props.wave.total })}
        </span>
      ) : null}
      {props.board}

      {compact ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="sm">
              <Users aria-hidden="true" />
              {t('escritorio.hud.agents-total', { n: total })}
              {needsYou > 0 ? (
                <span className="text-status-needs-you-text">
                  · {t('escritorio.hud.needs-you', { n: needsYou })}
                </span>
              ) : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="flex w-auto flex-wrap gap-2">
            {chips}
          </PopoverContent>
        </Popover>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">{chips}</div>
      )}

      <div className="ml-auto flex flex-wrap items-center gap-hud-gap">
        {props.seal ?? (mode === 'live' ? <ConnectionText connection={props.connection} /> : null)}
        {props.stopping ? <span role="status">{t('escritorio.stopping')}</span> : null}

        {!compact ? (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('escritorio.hud.daynight')}
                  title={t('escritorio.hud.daynight')}
                >
                  <SunMoon aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">{dayNightItems}</DropdownMenuContent>
            </DropdownMenu>
            <SoundControl settings={sound} onChange={onSound} />
            <div
              role="group"
              aria-label={t('escritorio.hud.zoom-level', { n: zoom })}
              className="flex items-center"
            >
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('escritorio.hud.zoom-out')}
                title={t('escritorio.hud.zoom-out')}
                disabled={zoom <= MIN_ZOOM}
                onClick={() => {
                  onZoom('out');
                }}
              >
                <Minus aria-hidden="true" />
              </Button>
              <span className="min-w-8 text-center text-small" aria-hidden="true">
                {t('config.appearance.zoom.value', { n: zoom })}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('escritorio.hud.zoom-in')}
                title={t('escritorio.hud.zoom-in')}
                disabled={zoom >= MAX_ZOOM}
                onClick={() => {
                  onZoom('in');
                }}
              >
                <Plus aria-hidden="true" />
              </Button>
            </div>
          </>
        ) : null}

        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-pressed={props.listOpen}
          aria-label={t('escritorio.hud.list')}
          title={t('escritorio.hud.list')}
          onClick={props.onToggleList}
        >
          <LayoutList aria-hidden="true" />
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('escritorio.hud.more')}
              title={t('escritorio.hud.more')}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            {compact ? (
              <>
                <DropdownMenuLabel>{t('escritorio.hud.daynight')}</DropdownMenuLabel>
                {dayNightItems}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={!sound}
                  onSelect={() => {
                    if (sound) onSound({ ...sound, muted: !sound.muted });
                  }}
                >
                  {sound?.muted ? t('escritorio.hud.unmute') : t('escritorio.hud.mute')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={zoom >= MAX_ZOOM}
                  onSelect={() => {
                    onZoom('in');
                  }}
                >
                  {t('escritorio.hud.zoom-in')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={zoom <= MIN_ZOOM}
                  onSelect={() => {
                    onZoom('out');
                  }}
                >
                  {t('escritorio.hud.zoom-out')} ({t('escritorio.hud.zoom-level', { n: zoom })})
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            ) : null}
            <DropdownMenuItem onSelect={props.onShowAll}>
              {t('escritorio.menu.show-all')}
            </DropdownMenuItem>
            <DropdownMenuCheckboxItem checked={props.frozen} onCheckedChange={props.onToggleFrozen}>
              {props.frozen ? t('escritorio.menu.unfreeze') : t('escritorio.menu.freeze')}
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem onSelect={props.onShortcuts}>
              {t('escritorio.menu.shortcuts')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {props.trailing}
      </div>
    </div>
  );
}
