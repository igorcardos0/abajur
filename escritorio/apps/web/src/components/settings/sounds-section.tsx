'use client';

import type { IpcOutput } from '@escritorio/contracts';
import { useId, useRef, useState } from 'react';

import { useLinkReadOnlyReason } from '@/components/agent-panel/link-readonly';
import { useToast } from '@/components/feedback/toast';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcQuery } from '@/lib/ipc';

import { ReadOnlyNote } from './readonly-note';
import { SectionCard } from './section-card';

// "Sons" (configuracoes.md section 6): the general mute and volume plus the three buses of the sound engine (`ui` the alerts,
// `cena` the scene and `ambiente` the night ambience), each with an on/off and its own volume (contract v1.2, L-04). All of it
// is saved by `setSoundSettings`, the same call the HUD of the scene makes for mute and volume. There is no "Ouvir": the
// preview needs the engine, which lives on the scene screen. Without contact with the app every control is disabled.
type SoundSettings = IpcOutput<'getSoundSettings'>;
type Buses = NonNullable<SoundSettings['buses']>;
type BusId = keyof Buses;

const BUS_IDS: readonly BusId[] = ['ui', 'cena', 'ambiente'];

/** What the engine does when the settings carry no `buses` (docs/design/sons.md): alerts and scene on, ambience off. */
export const DEFAULT_BUSES: Buses = {
  ui: { enabled: true, volume: 1 },
  cena: { enabled: true, volume: 1 },
  ambiente: { enabled: false, volume: 1 },
};

function busLabel(bus: BusId): string {
  switch (bus) {
    case 'ui':
      return t('config.sound.bus.ui');
    case 'cena':
      return t('config.sound.bus.scene');
    case 'ambiente':
      return t('config.sound.bus.ambient');
  }
}

function busHelp(bus: BusId): string {
  switch (bus) {
    case 'ui':
      return t('config.sound.bus.ui.help');
    case 'cena':
      return t('config.sound.bus.scene.help');
    case 'ambiente':
      return t('config.sound.bus.ambient.help');
  }
}

const percent = (volume: number): number => Math.round(volume * 100);

export function SoundsSection() {
  const status = useIpcQuery('getSoundSettings', {});
  const slow = useDelayedFlag(status.status === 'loading');
  return (
    <SectionCard
      title={t('config.section.sound')}
      loading={status.status === 'loading' && slow}
      onRetry={status.status === 'error' ? status.refetch : undefined}
    >
      {status.status === 'ready' ? <SoundControls initial={status.data} /> : null}
    </SectionCard>
  );
}

function SoundControls({ initial }: { readonly initial: SoundSettings }) {
  const api = useEscritorio();
  const toast = useToast();
  const muteId = useId();
  const reasonId = useId();
  const linkReason = useLinkReadOnlyReason();
  const readOnly = linkReason !== null;
  const [saved, setSaved] = useState(initial);
  const latest = useRef(initial);
  const [volume, setVolume] = useState(percent(initial.volume));
  const [busVolumes, setBusVolumes] = useState<Record<BusId, number>>(() => {
    const buses = initial.buses ?? DEFAULT_BUSES;
    return {
      ui: percent(buses.ui.volume),
      cena: percent(buses.cena.volume),
      ambiente: percent(buses.ambiente.volume),
    };
  });
  const buses = saved.buses ?? DEFAULT_BUSES;

  const showFrom = (settings: SoundSettings): void => {
    const shown = settings.buses ?? DEFAULT_BUSES;
    setVolume(percent(settings.volume));
    setBusVolumes({
      ui: percent(shown.ui.volume),
      cena: percent(shown.cena.volume),
      ambiente: percent(shown.ambiente.volume),
    });
  };

  const commit = async (next: SoundSettings): Promise<void> => {
    if (readOnly) return;
    const previous = latest.current;
    latest.current = next;
    setSaved(next);
    const result = await api.setSoundSettings(next);
    if (!result.ok) {
      const text = problemText(result.error);
      toast.show({
        kind: 'error',
        title: text.title,
        ...(text.nextStep === undefined ? {} : { description: text.nextStep }),
      });
      latest.current = previous;
      setSaved(previous);
      showFrom(previous);
      return;
    }
    latest.current = result.data;
    setSaved(result.data);
    showFrom(result.data);
  };

  /** The buses go out only when the user touches one, or when the main already keeps them: mute and volume change nothing else. */
  const withBuses = (next: Buses | undefined): { readonly buses?: Buses } =>
    next === undefined ? {} : { buses: next };

  const changeBus = (bus: BusId, change: Partial<Buses[BusId]>): void => {
    const current = latest.current.buses ?? DEFAULT_BUSES;
    void commit({
      muted: latest.current.muted,
      volume: latest.current.volume,
      buses: { ...current, [bus]: { ...current[bus], ...change } },
    });
  };

  return (
    <div className="flex flex-col gap-stack-md">
      <ReadOnlyNote id={reasonId} reason={linkReason} />
      <div className="flex items-center gap-3">
        <Switch
          id={muteId}
          checked={saved.muted}
          disabled={readOnly}
          aria-describedby={readOnly ? reasonId : undefined}
          onCheckedChange={(muted) => {
            void commit({
              muted,
              volume: latest.current.volume,
              ...withBuses(latest.current.buses),
            });
          }}
        />
        <label htmlFor={muteId} className="text-small font-medium text-fg-strong">
          {t('config.sound.mute')}
        </label>
      </div>
      <div className="flex max-w-md flex-col gap-2">
        <span className="text-small font-medium text-fg-strong">{t('config.sound.volume')}</span>
        <Slider
          min={0}
          max={100}
          step={1}
          value={[volume]}
          disabled={readOnly}
          aria-describedby={readOnly ? reasonId : undefined}
          thumbLabel={t('config.sound.volume')}
          valueText={(n) => t('config.sound.volume.value', { n })}
          onValueChange={(next) => {
            setVolume(next[0] ?? 0);
          }}
          onValueCommit={(next) => {
            void commit({
              muted: latest.current.muted,
              volume: (next[0] ?? 0) / 100,
              ...withBuses(latest.current.buses),
            });
          }}
        />
        <span aria-hidden="true" className="text-caption text-fg-secondary tabular-nums">
          {t('config.sound.volume.value', { n: volume })}
        </span>
      </div>
      {saved.muted ? (
        <p role="status" className="text-small text-fg-secondary">
          {t('config.sound.muted-note')}
        </p>
      ) : null}

      <ul className="flex max-w-md flex-col gap-stack-md">
        {BUS_IDS.map((bus) => (
          <BusRow
            key={bus}
            label={busLabel(bus)}
            help={busHelp(bus)}
            enabled={buses[bus].enabled}
            volume={busVolumes[bus]}
            disabled={readOnly}
            describedBy={readOnly ? reasonId : undefined}
            onEnabledChange={(enabled) => {
              changeBus(bus, { enabled });
            }}
            onVolumeChange={(next) => {
              setBusVolumes((current) => ({ ...current, [bus]: next }));
            }}
            onVolumeCommit={(next) => {
              changeBus(bus, { volume: next / 100 });
            }}
          />
        ))}
      </ul>

      <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-fg-secondary">
        <li>{t('config.sound.note.focus')}</li>
        <li>{t('config.sound.note.windows')}</li>
        <li>{t('config.sound.note.replay')}</li>
      </ul>
    </div>
  );
}

interface BusRowProps {
  readonly label: string;
  readonly help: string;
  readonly enabled: boolean;
  /** 0 to 100. */
  readonly volume: number;
  readonly disabled: boolean;
  readonly describedBy: string | undefined;
  readonly onEnabledChange: (enabled: boolean) => void;
  readonly onVolumeChange: (volume: number) => void;
  readonly onVolumeCommit: (volume: number) => void;
}

function BusRow({
  label,
  help,
  enabled,
  volume,
  disabled,
  describedBy,
  onEnabledChange,
  onVolumeChange,
  onVolumeCommit,
}: BusRowProps) {
  const switchId = useId();
  const helpId = useId();
  const volumeLabel = t('config.sound.bus.volume', { barramento: label });
  return (
    <li className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <Switch
          id={switchId}
          checked={enabled}
          disabled={disabled}
          aria-describedby={describedBy === undefined ? helpId : `${helpId} ${describedBy}`}
          onCheckedChange={onEnabledChange}
        />
        <label htmlFor={switchId} className="text-small font-medium text-fg-strong">
          {label}
        </label>
      </div>
      <p id={helpId} className="text-caption text-fg-secondary">
        {help}
      </p>
      <Slider
        min={0}
        max={100}
        step={1}
        value={[volume]}
        disabled={disabled || !enabled}
        thumbLabel={volumeLabel}
        valueText={(n) => t('config.sound.volume.value', { n })}
        onValueChange={(next) => {
          onVolumeChange(next[0] ?? 0);
        }}
        onValueCommit={(next) => {
          onVolumeCommit(next[0] ?? 0);
        }}
      />
    </li>
  );
}
