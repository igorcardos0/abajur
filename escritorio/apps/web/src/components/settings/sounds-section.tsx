'use client';

import type { IpcOutput } from '@escritorio/contracts';
import { useId, useState } from 'react';

import { tpc } from '@/components/confirm/pending-texts';
import { useToast } from '@/components/feedback/toast';
import { useDelayedFlag } from '@/components/feedback/use-delayed-flag';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { problemText } from '@/lib/format/problem';
import { t } from '@/lib/i18n';
import { useEscritorio, useIpcQuery } from '@/lib/ipc';

import { SectionCard } from './section-card';

// "Sons" (configuracoes.md section 6): the general mute and the general volume (`get/setSoundSettings`), the same two
// controls the HUD of the scene edits. The per-bus controls (alerts, scene, ambient) and "Ouvir" are gap L-04: the contract
// only has `muted` and `volume`, and the preview needs the engine, which lives on the scene screen. They are not drawn
// until the contract has them, so no control here does nothing.
type SoundSettings = IpcOutput<'getSoundSettings'>;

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
  const [saved, setSaved] = useState(initial);
  const [volume, setVolume] = useState(Math.round(initial.volume * 100));

  const save = async (next: SoundSettings): Promise<void> => {
    const result = await api.setSoundSettings(next);
    if (!result.ok) {
      const text = problemText(result.error);
      toast.show({
        kind: 'error',
        title: text.title,
        ...(text.nextStep === undefined ? {} : { description: text.nextStep }),
      });
      setVolume(Math.round(saved.volume * 100));
      return;
    }
    setSaved(result.data);
    setVolume(Math.round(result.data.volume * 100));
  };

  return (
    <div className="flex flex-col gap-stack-md">
      <div className="flex items-center gap-3">
        <Switch
          id={muteId}
          checked={saved.muted}
          onCheckedChange={(muted) => {
            setSaved({ ...saved, muted });
            void save({ muted, volume: saved.volume });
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
          thumbLabel={t('config.sound.volume')}
          valueText={(n) => tpc('config.sound.volume.value', { n })}
          onValueChange={(next) => {
            setVolume(next[0] ?? 0);
          }}
          onValueCommit={(next) => {
            void save({ muted: saved.muted, volume: (next[0] ?? 0) / 100 });
          }}
        />
        <span aria-hidden="true" className="text-caption text-fg-secondary tabular-nums">
          {tpc('config.sound.volume.value', { n: volume })}
        </span>
      </div>
      {saved.muted ? (
        <p role="status" className="text-small text-fg-secondary">
          {t('config.sound.muted-note')}
        </p>
      ) : null}
      <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-fg-secondary">
        <li>{t('config.sound.note.focus')}</li>
        <li>{t('config.sound.note.windows')}</li>
        <li>{t('config.sound.note.replay')}</li>
      </ul>
    </div>
  );
}
