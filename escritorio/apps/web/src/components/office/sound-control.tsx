'use client';

import type { IpcOutput } from '@escritorio/contracts';

import { ChevronDown, Volume2, VolumeX } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Slider } from '@/components/ui/slider';
import { t } from '@/lib/i18n';

// SoundControl (docs/design/ux/escritorio.md sections 3 and 15): the mute toggle and the master volume of the HUD. The
// sound engine is the scene's; this only edits `getSoundSettings` / `setSoundSettings`. Per-bus volumes live in
// Configurações > Sons (L-04: `buses`). `Ctrl+Shift+M` and `M` toggle the mute.
// The contract type (with the v1.2 `buses`): the HUD spreads the settings it read, so saving mute or volume keeps the
// buses edited in Configurações > Sons.
export type SoundSettings = IpcOutput<'getSoundSettings'>;

export interface SoundControlProps {
  /** `null` while `getSoundSettings` is loading or failed: the controls are disabled. */
  readonly settings: SoundSettings | null;
  readonly onChange: (next: SoundSettings) => void;
}

export function SoundControl({ settings, onChange }: SoundControlProps) {
  const muted = settings?.muted ?? false;
  const percent = Math.round((settings?.volume ?? 0) * 100);
  const toggleLabel = muted ? t('escritorio.hud.unmute') : t('escritorio.hud.mute');
  return (
    <div className="flex items-center">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-pressed={muted}
        aria-label={toggleLabel}
        title={toggleLabel}
        disabled={!settings}
        onClick={() => {
          if (settings) onChange({ ...settings, muted: !settings.muted });
        }}
      >
        {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
      </Button>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('escritorio.hud.sound')}
            title={t('escritorio.hud.sound')}
            disabled={!settings}
          >
            <ChevronDown aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="flex w-56 flex-col gap-3">
          <p className="text-small font-medium text-fg-strong">{t('escritorio.hud.sound')}</p>
          <div className="flex items-center gap-3">
            <Slider
              min={0}
              max={100}
              step={5}
              value={[percent]}
              thumbLabel={t('escritorio.hud.volume')}
              valueText={(v) => `${String(v)} %`}
              onValueChange={([next]) => {
                if (settings && next !== undefined) onChange({ ...settings, volume: next / 100 });
              }}
            />
            <span aria-hidden="true" className="w-10 text-right text-caption text-fg-secondary">
              {percent} %
            </span>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
